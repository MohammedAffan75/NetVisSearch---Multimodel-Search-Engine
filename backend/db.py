"""
db.py — DuckDB storage for documents, entities and graph edges.

Notes on the VSS (vector search) extension
------------------------------------------
Search uses the core function `array_cosine_similarity`, which does NOT need the
VSS extension. Older versions of this project created an HNSW index
(`hnsw_emb`) on documents.embedding. That index made the database unusable
whenever VSS could not be loaded (offline machine, first run, Docker image):
  * startup crashed with "options were not recognized: hnsw_enable_experimental_persistence"
  * every INSERT into documents failed with "unknown index type 'HNSW'"
  * an unclean shutdown left a WAL that could not be replayed on the next start.
init_db() now drops that index once, after which VSS is never required.
"""

import threading

import duckdb

from backend import config

_init_lock = threading.Lock()
# True only while a legacy HNSW index is still present (see module docstring)
_needs_vss = False


def _try_load_vss(con: duckdb.DuckDBPyConnection, install: bool = False) -> bool:
    """Best-effort load of the VSS extension. Never raises."""
    try:
        if install:
            con.execute("INSTALL vss;")
        con.execute("LOAD vss;")
        con.execute("SET hnsw_enable_experimental_persistence = true;")
        return True
    except Exception:
        return False


def get_con() -> duckdb.DuckDBPyConnection:
    """
    Open a connection to the DuckDB file. Connections are cheap; callers must close them.
    """
    con = duckdb.connect(config.DUCKDB_PATH)
    if _needs_vss:
        # Only for legacy databases that still carry an HNSW index.
        _try_load_vss(con)
    return con


def _drop_legacy_hnsw_index(con: duckdb.DuckDBPyConnection) -> None:
    global _needs_vss
    rows = con.execute(
        "SELECT index_name FROM duckdb_indexes() WHERE upper(sql) LIKE '%USING HNSW%'"
    ).fetchall()
    if not rows:
        return
    if not _try_load_vss(con) and not _try_load_vss(con, install=True):
        print(
            "[db] WARNING: legacy HNSW index found but the DuckDB 'vss' extension "
            "could not be loaded/installed (no internet?). Uploads will fail until it can be "
            "dropped. Connect to the internet once and restart the backend."
        )
        _needs_vss = True
        return
    for (name,) in rows:
        print(f"[db] Dropping legacy HNSW index '{name}' (not needed for search)...")
        con.execute(f'DROP INDEX IF EXISTS "{name}";')
    con.execute("CHECKPOINT;")
    _needs_vss = False


def init_db():
    """
    Initialize the database schema if it doesn't exist, and migrate old databases.
    """
    with _init_lock:
        print(f"[db] Initializing at {config.DUCKDB_PATH}...")
        con = get_con()
        try:
            con.execute(f"""
                CREATE TABLE IF NOT EXISTS documents (
                    id           VARCHAR PRIMARY KEY,
                    filename     VARCHAR NOT NULL,
                    filepath     VARCHAR NOT NULL,
                    file_url     VARCHAR DEFAULT '',
                    ocr_text     TEXT DEFAULT '',
                    doc_type     VARCHAR DEFAULT 'image',
                    embedding    FLOAT[{config.EMBEDDING_DIM}],
                    page_count   INTEGER DEFAULT 1,
                    created_at   TIMESTAMP DEFAULT now()
                );
            """)
            # Migration 1: drop the legacy HNSW index (must happen before any ALTER/INSERT)
            _drop_legacy_hnsw_index(con)

            # Accounts (see auth.py) — documents are owned by a user
            con.execute("""
                CREATE TABLE IF NOT EXISTS users (
                    id            VARCHAR PRIMARY KEY,
                    email         VARCHAR NOT NULL UNIQUE,
                    password_hash VARCHAR NOT NULL,
                    created_at    TIMESTAMP DEFAULT now()
                );
            """)
            try:
                con.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS user_id VARCHAR;")
            except Exception as e:
                print(f"[db] WARNING: could not add user_id column: {e}")

            # Migration 2: content hash for duplicate detection
            try:
                con.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS content_hash VARCHAR DEFAULT '';")
            except Exception as e:
                print(f"[db] WARNING: could not add content_hash column: {e}")

            con.execute("""
                CREATE TABLE IF NOT EXISTS entities (
                    id           VARCHAR PRIMARY KEY,
                    doc_id       VARCHAR NOT NULL,
                    ent_text     VARCHAR NOT NULL,
                    ent_label    VARCHAR NOT NULL
                );
            """)

            con.execute("""
                CREATE TABLE IF NOT EXISTS doc_edges (
                    id           VARCHAR PRIMARY KEY,
                    source_id    VARCHAR NOT NULL,
                    target_id    VARCHAR NOT NULL,
                    shared_entity VARCHAR NOT NULL,
                    weight       FLOAT DEFAULT 1.0,
                    created_at   TIMESTAMP DEFAULT now()
                );
            """)

            print(f"[db] Ready: {config.DUCKDB_PATH}")
        except Exception as e:
            print(f"[db] CRITICAL ERROR during init: {e}")
            raise
        finally:
            con.close()


def drop_all():
    """
    Drop all tables and indexes.
    """
    con = get_con()
    try:
        con.execute("DROP TABLE IF EXISTS doc_edges;")
        con.execute("DROP TABLE IF EXISTS entities;")
        con.execute("DROP TABLE IF EXISTS documents;")
        print("[db] All tables dropped.")
    finally:
        con.close()


def get_db_info(user_id: str | None = None) -> dict:
    """
    Return counts from the database (for one user when user_id is given).
    """
    con = get_con()
    try:
        if user_id:
            doc_count = con.execute("SELECT count(*) FROM documents WHERE user_id = ?", [user_id]).fetchone()[0]
            entity_count = con.execute(
                "SELECT count(*) FROM entities e JOIN documents d ON d.id = e.doc_id WHERE d.user_id = ?", [user_id]
            ).fetchone()[0]
            edge_count = con.execute(
                "SELECT count(*) FROM doc_edges g JOIN documents d ON d.id = g.source_id WHERE d.user_id = ?", [user_id]
            ).fetchone()[0]
        else:
            doc_count = con.execute("SELECT count(*) FROM documents").fetchone()[0]
            entity_count = con.execute("SELECT count(*) FROM entities").fetchone()[0]
            edge_count = con.execute("SELECT count(*) FROM doc_edges").fetchone()[0]
    finally:
        con.close()

    return {
        "backend": "duckdb",
        "path": config.DUCKDB_PATH,
        "doc_count": doc_count,
        "entity_count": entity_count,
        "edge_count": edge_count,
    }


if __name__ == "__main__":
    init_db()
    import json
    print(json.dumps(get_db_info(), indent=2))
