import hashlib
import json
import os
import shutil
import sys
import uuid
from pathlib import Path

from backend import config, db, ocr, embedder, graph, storage

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".tif", ".webp"}
TEXT_EXTENSIONS = {".csv", ".docx"}
SUPPORTED_EXTENSIONS = IMAGE_EXTENSIONS | {".pdf"} | TEXT_EXTENSIONS


def doc_type_for(ext: str) -> str:
    ext = ext.lower()
    if ext == ".pdf":
        return "pdf"
    if ext == ".csv":
        return "csv"
    if ext == ".docx":
        return "docx"
    return "image"


def _sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _find_duplicate(content_hash: str, user_id: str | None = None) -> dict | None:
    con = db.get_con()
    try:
        row = con.execute(
            "SELECT id, filename, file_url, length(ocr_text), page_count FROM documents "
            "WHERE content_hash = ? AND user_id IS NOT DISTINCT FROM ? LIMIT 1",
            [content_hash, user_id],
        ).fetchone()
        if not row:
            return None
        ent_count = con.execute("SELECT count(*) FROM entities WHERE doc_id = ?", [row[0]]).fetchone()[0]
        return {
            "doc_id": row[0],
            "filename": row[1],
            "file_url": row[2],
            "ocr_text_length": row[3] or 0,
            "entity_count": ent_count,
            "edge_count": 0,
            "page_count": row[4] or 1,
            "duplicate": True,
        }
    except Exception:
        return None
    finally:
        con.close()


def backfill_hashes() -> int:
    """
    Older databases have no content_hash. Fill it in for files that still exist so
    re-uploading an already-indexed file is detected as a duplicate.
    """
    con = db.get_con()
    updated = 0
    try:
        rows = con.execute(
            "SELECT id, filepath FROM documents WHERE content_hash IS NULL OR content_hash = ''"
        ).fetchall()
        for doc_id, filepath in rows:
            p = storage.resolve_local_path(filepath)
            if p is None:
                continue
            con.execute("UPDATE documents SET content_hash = ? WHERE id = ?", [_sha256(str(p)), doc_id])
            updated += 1
    except Exception as e:
        print(f"[ingest] Warning: hash backfill skipped: {e}")
    finally:
        con.close()
    return updated


def ingest_file(source_path: str, file_url: str = "", user_id: str | None = None) -> dict:
    """
    End-to-end ingestion pipeline for a single file.
    """
    # a. Validate file
    source_path = os.path.abspath(source_path)
    if not os.path.exists(source_path):
        raise FileNotFoundError(f"Source file not found: {source_path}")

    filename = os.path.basename(source_path)
    ext = os.path.splitext(filename)[1].lower()
    if ext not in SUPPORTED_EXTENSIONS:
        raise ValueError(f"Unsupported extension: {ext}")

    print(f"[ingest] 1/7 — Processing: {filename}")

    # Skip exact duplicates (same bytes already indexed)
    content_hash = _sha256(source_path)
    dup = _find_duplicate(content_hash, user_id)
    if dup:
        print(f"[ingest] Duplicate of existing document {dup['doc_id']} — skipping.")
        return dup

    doc_id = str(uuid.uuid4())

    # b. Storage logic: make sure the file lives in the upload dir (CLI ingest copies it in)
    stored_path = source_path
    if config.STORAGE_BACKEND == 'local':
        # Each user's files live in their own folder
        upload_dir = (config.LOCAL_UPLOAD_DIR / user_id).resolve() if user_id else config.LOCAL_UPLOAD_DIR.resolve()
        upload_dir.mkdir(parents=True, exist_ok=True)
        if Path(source_path).resolve().parent != upload_dir:
            print("[ingest] 2/7 — Copying to local storage...")
            dest = storage._unique_path(upload_dir, storage.safe_filename(filename))
            shutil.copy2(source_path, dest)
            stored_path = str(dest)
        filename = os.path.basename(stored_path)
        file_url = storage.get_file_url(filename)
    else:
        print(f"[ingest] 2/7 — Using remote storage URL: {file_url}")

    # c. Extract text
    print("[ingest] 3/7 — Extracting text (OCR/PDF)...")
    ocr_text, page_count = ocr.extract_text(stored_path)
    ocr_text = (ocr_text or "").replace("\x00", "")

    # d. Generate embedding
    print("[ingest] 4/7 — Generating Jina-CLIP-v2 embedding...")
    doc_type = doc_type_for(ext)
    if ext in TEXT_EXTENSIONS:
        # No visual content: embed the text (fall back to the file name if empty)
        stem = os.path.splitext(filename)[0].replace("_", " ")
        embedding = embedder.embed_long_text(ocr_text or stem)
    else:
        embedding = embedder.embed_multimodal(stored_path, ocr_text)

    # f. Extract entities before touching the DB (keeps the write transaction short)
    print("[ingest] 5/7 — Extracting entities...")
    entities = graph.extract_entities(ocr_text)

    # g. Insert document + entities + edges atomically
    print("[ingest] 6/7 — Saving document and updating graph...")
    con = db.get_con()
    try:
        con.execute("BEGIN TRANSACTION")
        con.execute(
            f"""
            INSERT INTO documents (id, user_id, filename, filepath, file_url, ocr_text, doc_type,
                                   embedding, page_count, content_hash)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?::FLOAT[{config.EMBEDDING_DIM}], ?, ?)
            """,
            [doc_id, user_id, filename, stored_path, file_url, ocr_text, doc_type,
             embedding, max(int(page_count or 1), 1), content_hash],
        )
        edge_count = graph.store_entities(con, doc_id, entities)
        con.execute("COMMIT")
    except Exception:
        try:
            con.execute("ROLLBACK")
        except Exception:
            pass
        raise
    finally:
        con.close()

    print(f"[ingest] 7/7 — Done. Created {len(entities)} entities and {edge_count} edges.")
    return {
        "doc_id": doc_id,
        "filename": filename,
        "file_url": file_url,
        "ocr_text_length": len(ocr_text),
        "entity_count": len(entities),
        "edge_count": edge_count,
        "page_count": page_count,
        "duplicate": False,
    }


def ingest_directory(dir_path: str) -> list[dict]:
    """
    Process all supported files in a directory.
    """
    results = []
    path = Path(dir_path)

    # Case-insensitive match without double counting on Windows
    files = sorted(
        {f.resolve() for f in path.iterdir() if f.is_file() and f.suffix.lower() in SUPPORTED_EXTENSIONS}
    )
    print(f"[ingest] Found {len(files)} files in {dir_path}")

    for f in files:
        try:
            results.append(ingest_file(str(f)))
        except Exception as e:
            print(f"[ingest] Error processing {f.name}: {e}")
            continue

    return results


if __name__ == "__main__":
    import traceback
    try:
        db.init_db()

        if len(sys.argv) < 2:
            print("Usage: python -m backend.ingest <file-or-folder>")
            sys.exit(1)
        target = sys.argv[1]

        if os.path.isdir(target):
            print(f"Ingesting directory: {target}")
            all_res = ingest_directory(target)
            print(f"Ingested {len(all_res)} files.")
        else:
            print(f"Ingesting file: {target}")
            res = ingest_file(target)
            print("\n--- Ingestion Result ---")
            print(json.dumps(res, indent=2))
    except Exception:
        print("\n[ingest] CRITICAL ERROR:")
        traceback.print_exc()
        sys.exit(1)
