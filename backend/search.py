import math
import sys

from backend import config, db, embedder, graph, storage


def _public_url_legacy(filename: str, filepath: str, file_url: str) -> str:
    """
    Older rows stored unencoded URLs like '/files/F1 🏁🏎️ _bg.jpg'. For local
    storage, rebuild a properly encoded URL from the stored file's real name.
    """
    if config.STORAGE_BACKEND == 'local':
        p = storage.resolve_local_path(filepath)
        name = p.name if p is not None else filename
        return storage.get_file_url(name)
    return file_url or ""


def _file_link(doc_id: str) -> str:
    # Served by GET /document/{id}/file, which checks the user's token
    return f"/document/{doc_id}/file"


VISUAL_TYPES = {"image", "pdf"}
ALL_TYPES = {"image", "pdf", "docx", "csv"}


def _thumb_url(doc_id: str, doc_type: str = "image") -> str | None:
    # CSV / Word have no visual preview; the frontend renders their text instead
    return f"/thumbnail/{doc_id}" if doc_type in VISUAL_TYPES else None


def _file_size(filepath: str) -> int | None:
    p = storage.resolve_local_path(filepath)
    try:
        return p.stat().st_size if p is not None else None
    except OSError:
        return None


def _parse_types(types) -> list[str]:
    if not types:
        return []
    if isinstance(types, str):
        types = types.split(",")
    return sorted({t.strip().lower() for t in types if t and t.strip().lower() in ALL_TYPES})


def search(query: str, top_k: int = config.DEFAULT_TOP_K, types=None, user_id: str | None = None) -> dict:
    """
    Perform semantic vector search and return enriched results plus a subgraph.
    """
    # Step 1 — Validate
    if not query or not query.strip():
        return {"results": [], "graph": {"nodes": [], "links": []}}
    query = query.strip()
    type_list = _parse_types(types)
    type_sql = f" AND doc_type IN ({','.join('?' * len(type_list))})" if type_list else ""

    con = db.get_con()
    try:
        # Nothing indexed yet → don't load the 1.7 GB model just to return nothing
        if con.execute("SELECT count(*) FROM documents WHERE embedding IS NOT NULL AND user_id IS NOT DISTINCT FROM ?", [user_id]).fetchone()[0] == 0:
            return {"results": [], "graph": {"nodes": [], "links": []}}
    finally:
        con.close()

    # Step 2 — Embed the query
    query_emb = embedder.embed_text(query)
    print(f"[search] query='{query}' top_k={top_k}")

    con = db.get_con()
    try:
        # Step 3 — cosine similarity (1.0 = identical, -1.0 = opposite)
        rows = con.execute(f"""
            SELECT id, filename, filepath, file_url, ocr_text, doc_type,
                   array_cosine_similarity(embedding, ?::FLOAT[{config.EMBEDDING_DIM}]) AS score
            FROM documents
            WHERE embedding IS NOT NULL AND user_id IS NOT DISTINCT FROM ?{type_sql}
            ORDER BY score DESC NULLS LAST
            LIMIT ?
        """, [query_emb, user_id, *type_list, top_k]).fetchall()

        results = []
        result_ids = set()

        # Step 4 — Enrich each result
        for row in rows:
            doc_id, filename, filepath, file_url, ocr_text, doc_type, score = row
            if score is None or (isinstance(score, float) and math.isnan(score)):
                continue
            score_val = round(float(score), 4)
            if score_val < config.MIN_SCORE:
                continue

            entities = con.execute(
                "SELECT ent_text, ent_label FROM entities WHERE doc_id = ?",
                [doc_id]
            ).fetchall()

            neighbors = con.execute("""
                SELECT DISTINCT
                    CASE WHEN source_id = ? THEN target_id ELSE source_id END AS neighbor_id,
                    shared_entity
                FROM doc_edges
                WHERE source_id = ? OR target_id = ?
            """, [doc_id, doc_id, doc_id]).fetchall()

            result_ids.add(doc_id)
            results.append({
                "id": doc_id,
                "filename": filename,
                "filepath": filepath,
                "file_url": _file_link(doc_id),
                "thumb_url": _thumb_url(doc_id, doc_type),
                "ocr_preview": (ocr_text or "")[:300],
                "doc_type": doc_type,
                "score": score_val,
                "entities": [{"text": e[0], "label": e[1]} for e in entities],
                "neighbors": [{"id": n[0], "via": n[1]} for n in neighbors],
            })

        # Step 5 — Build subgraph of results + their immediate neighbours
        all_ids = set(result_ids)
        for res in results:
            for n in res["neighbors"]:
                all_ids.add(n["id"])

        full_G = graph.build_networkx_graph(con, user_id)
        sub_G = full_G.subgraph([i for i in all_ids if i in full_G])
        graph_data = graph.graph_to_json(sub_G)

        return {"results": results, "graph": graph_data}
    finally:
        con.close()


def get_full_graph(user_id: str | None = None) -> dict:
    """
    Fetch the entire knowledge graph for the full visualisation view.
    """
    con = db.get_con()
    try:
        G = graph.build_networkx_graph(con, user_id)
        return graph.graph_to_json(G)
    finally:
        con.close()


def get_document(doc_id: str, user_id: str | None = None) -> dict | None:
    """
    Fetch a single document and its entities.
    """
    con = db.get_con()
    try:
        row = con.execute("""
            SELECT id, filename, filepath, file_url, ocr_text, doc_type, created_at, page_count
            FROM documents WHERE id = ? AND user_id IS NOT DISTINCT FROM ?
        """, [doc_id, user_id]).fetchone()

        if not row:
            return None

        doc = {
            "id": row[0],
            "filename": row[1],
            "filepath": row[2],
            "file_url": _file_link(row[0]),
            "thumb_url": _thumb_url(row[0], row[5]),
            "ocr_text": row[4] or "",
            "size_bytes": _file_size(row[2]),
            "doc_type": row[5],
            "created_at": row[6].isoformat() if row[6] is not None else None,
            "page_count": row[7],
        }

        entities = con.execute(
            "SELECT ent_text, ent_label FROM entities WHERE doc_id = ?",
            [doc_id]
        ).fetchall()

        doc["entities"] = [{"text": e[0], "label": e[1]} for e in entities]

        # Documents linked through shared entities
        linked = con.execute("""
            SELECT d.id, d.filename, d.doc_type, string_agg(DISTINCT e.shared_entity, ', ') AS via
            FROM doc_edges e
            JOIN documents d
              ON d.id = CASE WHEN e.source_id = ? THEN e.target_id ELSE e.source_id END
            WHERE e.source_id = ? OR e.target_id = ?
            GROUP BY d.id, d.filename, d.doc_type
            ORDER BY d.filename
        """, [doc_id, doc_id, doc_id]).fetchall()
        doc["neighbors"] = [{"id": r[0], "filename": r[1], "doc_type": r[2], "via": r[3]} for r in linked]

        # Spreadsheet preview for CSV files
        if doc["doc_type"] == "csv":
            src = storage.resolve_local_path(doc["filepath"])
            if src is not None:
                try:
                    from backend.textdocs import read_csv
                    cols, rows, total = read_csv(str(src), max_rows=200)
                    doc["table"] = {"columns": cols, "rows": rows, "total_rows": total}
                except Exception as e:
                    doc["table_error"] = str(e)
        return doc
    finally:
        con.close()


def list_documents(user_id: str | None = None) -> list[dict]:
    """Every indexed document (newest first) for the Library view."""
    con = db.get_con()
    try:
        rows = con.execute("""
            SELECT d.id, d.filename, d.filepath, d.file_url, d.doc_type, d.created_at,
                   d.page_count, left(coalesce(d.ocr_text, ''), 220) AS preview,
                   length(coalesce(d.ocr_text, '')) AS text_len,
                   (SELECT count(*) FROM entities e WHERE e.doc_id = d.id) AS ent_count,
                   (SELECT count(*) FROM doc_edges g WHERE g.source_id = d.id OR g.target_id = d.id) AS link_count
            FROM documents d
            WHERE d.user_id IS NOT DISTINCT FROM ?
            ORDER BY d.created_at DESC
        """, [user_id]).fetchall()
    finally:
        con.close()

    docs = []
    for r in rows:
        doc_id, filename, filepath, file_url, doc_type, created_at, pages, preview, text_len, ents, links = r
        docs.append({
            "id": doc_id,
            "filename": filename,
            "doc_type": doc_type,
            "file_url": _file_link(doc_id),
            "thumb_url": _thumb_url(doc_id, doc_type),
            "created_at": created_at.isoformat() if created_at is not None else None,
            "page_count": pages,
            "preview": preview,
            "text_length": text_len,
            "entity_count": ents,
            "link_count": links,
            "size_bytes": _file_size(filepath),
            "missing": storage.resolve_local_path(filepath) is None,
        })
    return docs


def get_document_paths(doc_id: str, user_id: str | None = None) -> tuple[str, str, str] | None:
    """Return (filename, filepath, doc_type) for a document, or None."""
    con = db.get_con()
    try:
        row = con.execute(
            "SELECT filename, filepath, doc_type FROM documents WHERE id = ? AND user_id IS NOT DISTINCT FROM ?",
            [doc_id, user_id]
        ).fetchone()
        return tuple(row) if row else None
    finally:
        con.close()


def delete_document(doc_id: str, user_id: str | None = None) -> bool:
    """Delete a document, its entities and edges, plus the stored file and thumbnail."""
    info = get_document_paths(doc_id, user_id)
    if not info:
        return False
    _, filepath, _ = info
    con = db.get_con()
    try:
        con.execute("BEGIN TRANSACTION")
        con.execute("DELETE FROM doc_edges WHERE source_id = ? OR target_id = ?", [doc_id, doc_id])
        con.execute("DELETE FROM entities WHERE doc_id = ?", [doc_id])
        con.execute("DELETE FROM documents WHERE id = ?", [doc_id])
        con.execute("COMMIT")
    except Exception:
        try:
            con.execute("ROLLBACK")
        except Exception:
            pass
        raise
    finally:
        con.close()

    to_remove = [config.THUMB_DIR / f"{doc_id}.jpg"]
    src = storage.resolve_local_path(filepath)
    if src is not None and config.LOCAL_UPLOAD_DIR.resolve() in src.resolve().parents:
        # Legacy rows could share one file; only delete it if nothing else uses it
        con = db.get_con()
        try:
            still_used = con.execute(
                "SELECT count(*) FROM documents WHERE replace(filepath, '\\', '/') LIKE ?",
                ["%/" + src.name],
            ).fetchone()[0]
        finally:
            con.close()
        if not still_used:
            to_remove.append(src)
    for p in to_remove:
        try:
            if p.exists():
                p.unlink()
        except OSError:
            pass
    return True


if __name__ == "__main__":
    query_str = " ".join(sys.argv[1:]) if len(sys.argv) > 1 else "blood pressure"

    output = search(query_str)
    print(f"\n--- Search Results for '{query_str}' ---")
    for res in output["results"]:
        print(f"[{res['score']}] {res['filename']} ({len(res['entities'])} entities)")
        if res["entities"]:
            print(f"    Entities: {', '.join([e['text'] for e in res['entities'][:5]])}")

    print(f"\nSubgraph: {len(output['graph']['nodes'])} nodes, {len(output['graph']['links'])} links.")
