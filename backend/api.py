import os
# Fix for potential OpenMP/MKL hangs on Windows (must be set before torch loads)
os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")

print("[api] Starting NetVisSearch...")

import threading
import traceback
from contextlib import asynccontextmanager

import uvicorn
from fastapi import FastAPI, UploadFile, File, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel

from backend import config, db, storage, search, ingest, auth, gphotos

def _warmup():
    """Load the heavy ML models in the background so the first upload/search is fast."""
    try:
        from backend import embedder, graph
        embedder._load()
        graph.get_nlp()
        print("[api] Models warmed up.")
    except Exception as e:
        print(f"[api] Warning: model warm-up failed (will retry on first request): {e}")


@asynccontextmanager
async def lifespan(_app):
    # Runs only in the process that actually serves requests (not the reloader)
    if os.environ.get("NETVIS_SKIP_WARMUP", "").lower() not in {"1", "true", "yes"}:
        threading.Thread(target=_warmup, daemon=True).start()
    yield


app = FastAPI(
    title="NetVisSearch API",
    description="Semantic Search and 3D Entity Network Graph for Documents and Images",
    version="1.1.0",
    lifespan=lifespan,
)

# 1. CORS Configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.ALLOWED_ORIGINS,
    # Any localhost / 127.0.0.1 port is fine for a local-first app
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 2. Static Files (local storage only)
# (Files are no longer public: GET /document/{id}/file checks the user's token.)

# 3. Initialize Database (+ migrate old databases)
db.init_db()
_n = ingest.backfill_hashes()
if _n:
    print(f"[api] Backfilled content hashes for {_n} existing documents.")
print(f"[api] Database initialized. ENV={config.APP_ENV}")


# 4. Endpoints
# NOTE: endpoints are plain `def` (not `async def`) on purpose. OCR / embedding are
# CPU-bound and blocking; FastAPI runs `def` endpoints in a thread pool, so a long
# upload no longer freezes /stats, /graph and /search for everyone else.

@app.get("/")
def root():
    return {"name": "NetVisSearch API", "docs": "/docs", "health": "/health"}


@app.get("/health")
def health():
    return {"status": "ok", "env": config.APP_ENV}


# ── Accounts / security tokens ──────────────────────────────────────────────
class Credentials(BaseModel):
    email: str
    password: str


@app.post("/auth/signup")
def auth_signup(body: Credentials):
    return auth.signup(body.email, body.password)


@app.post("/auth/login")
def auth_login(body: Credentials, request: Request):
    return auth.login(body.email, body.password, request.client.host if request.client else "?")


@app.get("/auth/me")
def auth_me(user=auth.CurrentUser):
    return {"user": user}


@app.get("/stats")
def health_check(user=auth.CurrentUser):
    """
    Returns API health and database statistics (for the signed-in user).
    """
    try:
        db_info = db.get_db_info(user["id"])
        return {
            "status": "ok",
            "env": config.APP_ENV,
            "storage": config.STORAGE_BACKEND,
            **db_info,
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Database error: {e}")


@app.post("/upload")
def upload_document(file: UploadFile = File(...), user=auth.CurrentUser):
    """
    Upload a file, save it to storage, and run the ingestion pipeline.
    """
    filename = file.filename or ""
    ext = os.path.splitext(filename)[1].lower()

    if ext == ".doc":
        raise HTTPException(
            status_code=400,
            detail="Old Word '.doc' files aren't supported — open it in Word and Save As .docx.",
        )
    if ext not in ingest.SUPPORTED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{ext or filename}'. Allowed: {', '.join(sorted(ingest.SUPPORTED_EXTENSIONS))}",
        )

    contents = file.file.read()
    return _store_and_ingest(contents, filename, user["id"])


def _store_and_ingest(contents: bytes, filename: str, user_id: str):
    if not contents:
        raise HTTPException(status_code=400, detail="The uploaded file is empty.")
    if len(contents) > config.MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(status_code=413, detail=f"File is larger than {config.MAX_UPLOAD_MB} MB.")

    local_path = None
    try:
        # Save to storage (Local or S3) under a unique, safe name
        local_path, file_url = storage.save_file(contents, filename, user_id)

        # Run ingestion pipeline (OCR, Embed, Graph)
        ingest_result = ingest.ingest_file(local_path, file_url=file_url, user_id=user_id)

        # Exact duplicate → drop the copy we just saved
        if ingest_result.get("duplicate") and os.path.exists(local_path):
            os.remove(local_path)

        return {"success": True, **ingest_result}
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        status = 400 if isinstance(e, ValueError) else 500
        if local_path and os.path.exists(local_path):
            try:
                os.remove(local_path)
            except OSError:
                pass
        raise HTTPException(status_code=status, detail=f"Ingestion failed: {e}")
    finally:
        # S3 mode writes a temp copy for processing
        if config.STORAGE_BACKEND != 'local' and local_path and os.path.exists(local_path):
            try:
                os.remove(local_path)
            except OSError:
                pass


@app.get("/search")
def semantic_search(
    q: str = Query(..., min_length=1),
    top_k: int = Query(config.DEFAULT_TOP_K, ge=1, le=50),
    types: str = Query("", description="Comma-separated filter: image,pdf,docx,csv"),
    user=auth.CurrentUser,
):
    """
    Semantic search with associated entity graph subgraph.
    """
    try:
        return search.search(q, top_k=top_k, types=types, user_id=user["id"])
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Search failed: {e}")


@app.get("/graph")
def full_graph(user=auth.CurrentUser):
    """
    Returns the entire entity relationship graph for global visualization.
    """
    try:
        return search.get_full_graph(user["id"])
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/documents")
def list_all_documents(user=auth.CurrentUser):
    """
    Every indexed document, newest first (for the Library view).
    """
    try:
        return {"documents": search.list_documents(user["id"])}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


class BulkDelete(BaseModel):
    ids: list[str]


@app.post("/documents/delete")
def delete_many(body: BulkDelete, user=auth.CurrentUser):
    """
    Delete several documents at once.
    """
    deleted, missing = [], []
    for doc_id in dict.fromkeys(body.ids):
        (deleted if search.delete_document(doc_id, user["id"]) else missing).append(doc_id)
    return {"success": True, "deleted": deleted, "not_found": missing}


@app.get("/document/{doc_id}")
def get_doc_details(doc_id: str, user=auth.CurrentUser):
    """
    Fetch full details for a specific document.
    """
    doc = search.get_document(doc_id, user["id"])
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    return doc


@app.delete("/document/{doc_id}")
def delete_doc(doc_id: str, user=auth.CurrentUser):
    """
    Remove a document (and its entities, edges, stored file and thumbnail).
    """
    if not search.delete_document(doc_id, user["id"]):
        raise HTTPException(status_code=404, detail="Document not found")
    return {"success": True, "doc_id": doc_id}


@app.get("/thumbnail/{doc_id}")
def thumbnail(doc_id: str, user=auth.CurrentUser):
    """
    JPEG preview for a document. Works for PDFs too (first page is rendered),
    which <img> tags cannot display directly.
    """
    info = search.get_document_paths(doc_id, user["id"])
    if not info:
        raise HTTPException(status_code=404, detail="Document not found")
    _, filepath, doc_type = info
    if doc_type not in search.VISUAL_TYPES:
        raise HTTPException(status_code=415, detail="No image preview for this document type")

    thumb_path = config.THUMB_DIR / f"{doc_id}.jpg"
    if not thumb_path.exists():
        src = storage.resolve_local_path(filepath)
        if src is None:
            raise HTTPException(status_code=404, detail="Original file is missing on disk")
        try:
            from backend.embedder import load_image
            img = load_image(str(src))
            img.thumbnail((900, 900))
            img.save(thumb_path, format="JPEG", quality=85)
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Could not render preview: {e}")

    return FileResponse(str(thumb_path), media_type="image/jpeg",
                        headers={"Cache-Control": "private, max-age=86400"})


@app.get("/document/{doc_id}/file")
def document_file(doc_id: str, user=auth.CurrentUser):
    """
    The original file — only for its owner (token in header or ?token=).
    """
    info = search.get_document_paths(doc_id, user["id"])
    if not info:
        raise HTTPException(status_code=404, detail="Document not found")
    src = storage.resolve_local_path(info[1])
    if src is None:
        raise HTTPException(status_code=404, detail="Original file is missing on disk")
    return FileResponse(str(src), filename=info[0], content_disposition_type="inline")


# ── Dynamic data input: import a document straight from a web link ──────────
class UrlImport(BaseModel):
    url: str


_CT_EXT = {"application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
           "image/bmp": ".bmp", "image/tiff": ".tiff", "text/csv": ".csv",
           "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx"}


@app.post("/import-url")
def import_from_url(body: UrlImport, user=auth.CurrentUser):
    import urllib.request
    from urllib.parse import urlparse, unquote

    url = body.url.strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise HTTPException(status_code=400, detail="Enter a full http(s):// link.")
    limit = config.MAX_UPLOAD_MB * 1024 * 1024
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "NetVisSearch/1.0"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            ctype = (resp.headers.get_content_type() or "").lower()
            data = resp.read(limit + 1)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Could not download that link: {e}")
    if len(data) > limit:
        raise HTTPException(status_code=413, detail=f"File is larger than {config.MAX_UPLOAD_MB} MB.")

    name = os.path.basename(unquote(parsed.path)) or "download"
    ext = os.path.splitext(name)[1].lower()
    if ext not in ingest.SUPPORTED_EXTENSIONS:
        ext = _CT_EXT.get(ctype, "")
        if not ext:
            raise HTTPException(status_code=400, detail=f"That link is not a supported file ({ctype or 'unknown type'}).")
        name = os.path.splitext(name)[0] + ext
    return _store_and_ingest(data, name, user["id"])


# ── Google Photos import (Picker API) — see gphotos.py ──────────────────────
class GoogleSession(BaseModel):
    access_token: str
    session_id: str = ""


@app.get("/google-photos/config")
def google_config():
    return {"client_id": config.GOOGLE_CLIENT_ID, "scope": "https://www.googleapis.com/auth/photospicker.mediaitems.readonly"}


@app.post("/google-photos/session")
def google_session(body: GoogleSession, user=auth.CurrentUser):
    return gphotos.create_session(body.access_token)


@app.post("/google-photos/poll")
def google_poll(body: GoogleSession, user=auth.CurrentUser):
    return {"ready": gphotos.is_ready(body.access_token, body.session_id)}


@app.post("/google-photos/import")
def google_import(body: GoogleSession, user=auth.CurrentUser):
    photos, videos = gphotos.picked_photos(body.access_token, body.session_id)
    imported, failed = [], []
    for item in photos[:gphotos.MAX_ITEMS]:
        try:
            data, name = gphotos.download(body.access_token, item)
            res = _store_and_ingest(data, name, user["id"])
            imported.append({"filename": res.get("filename", name), "duplicate": bool(res.get("duplicate"))})
        except HTTPException as e:
            failed.append({"id": item.get("id"), "error": e.detail})
    gphotos.close_session(body.access_token, body.session_id)
    return {"imported": imported, "failed": failed, "skipped_videos": videos,
            "over_limit": max(0, len(photos) - gphotos.MAX_ITEMS)}


# 5. CLI Execution:  python -m backend.api
if __name__ == "__main__":
    uvicorn.run(
        # Pass the app object directly when not reloading, so this module (and the
        # database init) isn't imported a second time as 'backend.api'.
        "backend.api:app" if config.APP_RELOAD else app,
        host=config.APP_HOST,
        port=config.APP_PORT,
        reload=config.APP_RELOAD,
        # If reload is enabled, only watch our own code — NOT venv/ or model_cache/
        # (Hugging Face writes .py files into model_cache/modules while loading the
        # model, which used to restart the server in the middle of an upload).
        reload_dirs=[str(config.PROJECT_ROOT / "backend")] if config.APP_RELOAD else None,
    )
