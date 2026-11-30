"""
config.py — Application configuration for NetVisSearch.

Loads settings from environment variables (via .env) at import time.
All downstream modules should import from here rather than reading os.environ directly.

Relative paths in .env (./data/uploads, ./netvis.duckdb, ./model_cache) are resolved
against the PROJECT ROOT, not the current working directory, so the backend behaves
the same no matter which folder it is launched from.
"""

import os
from pathlib import Path

from dotenv import load_dotenv

# Project root = folder that contains backend/
PROJECT_ROOT: Path = Path(__file__).resolve().parent.parent

# Load .env from the project root (silently ignored if it doesn't exist)
load_dotenv(PROJECT_ROOT / ".env")


def _env(key: str, default: str = "") -> str:
    value = os.environ.get(key, default)
    # Strip stray inline comments / whitespace that some .env parsers leave behind
    if value and " #" in value:
        value = value.split(" #", 1)[0]
    return value.strip()


def _env_int(key: str, default: int) -> int:
    try:
        return int(_env(key, str(default)))
    except ValueError:
        return default


def _env_float(key: str, default: float) -> float:
    try:
        return float(_env(key, str(default)))
    except ValueError:
        return default


def _env_bool(key: str, default: bool = False) -> bool:
    raw = _env(key, "")
    if not raw:
        return default
    return raw.lower() in {"1", "true", "yes", "on"}


def _env_list(key: str, default: str = "") -> list[str]:
    raw = _env(key, default)
    return [item.strip() for item in raw.split(",") if item.strip()]


def _env_path(key: str, default: str) -> Path:
    p = Path(_env(key, default)).expanduser()
    if not p.is_absolute():
        p = PROJECT_ROOT / p
    return p.resolve()


# ── App ──────────────────────────────────────────────────────────────────────
APP_ENV: str = _env("APP_ENV", "development")
APP_HOST: str = _env("APP_HOST", "127.0.0.1")
APP_PORT: int = _env_int("APP_PORT", 8000)
SECRET_KEY: str = _env("SECRET_KEY", "change-me-to-a-random-64-char-string")
# OAuth client id for "Import from Google Photos" (Google Cloud → Credentials → Web application)
GOOGLE_CLIENT_ID: str = _env("GOOGLE_CLIENT_ID", "")
IS_PRODUCTION: bool = APP_ENV == "production"
# Auto-reload is OFF by default: reloading kills in-flight uploads and the ML models
# would have to be loaded again after every reload.
APP_RELOAD: bool = _env_bool("APP_RELOAD", False)

# ── Storage ──────────────────────────────────────────────────────────────────
STORAGE_BACKEND: str = _env("STORAGE_BACKEND", "local").lower()   # 'local' | 's3'
LOCAL_UPLOAD_DIR: Path = _env_path("LOCAL_UPLOAD_DIR", "./data/uploads")
THUMB_DIR: Path = _env_path("THUMB_DIR", "./data/thumbs")
MAX_UPLOAD_MB: int = _env_int("MAX_UPLOAD_MB", 50)

# ── AWS (only needed when STORAGE_BACKEND='s3') ───────────────────────────
AWS_ACCESS_KEY_ID: str = _env("AWS_ACCESS_KEY_ID", "")
AWS_SECRET_ACCESS_KEY: str = _env("AWS_SECRET_ACCESS_KEY", "")
AWS_REGION: str = _env("AWS_REGION", "ap-south-1")
S3_BUCKET_NAME: str = _env("S3_BUCKET_NAME", "")

# ── Database ─────────────────────────────────────────────────────────────────
DB_BACKEND: str = _env("DB_BACKEND", "duckdb")            # 'duckdb' | 'postgres'
DUCKDB_PATH: str = str(_env_path("DUCKDB_PATH", "./netvis.duckdb"))

# ── ML Models ─────────────────────────────────────────────────────────────────
EMBEDDING_MODEL: str = _env("EMBEDDING_MODEL", "jinaai/jina-clip-v2")
EMBEDDING_DIM: int = _env_int("EMBEDDING_DIM", 512)
SPACY_MODEL: str = _env("SPACY_MODEL", "en_core_web_sm")
HF_CACHE_DIR: Path = _env_path("HF_CACHE_DIR", "./model_cache")
# float32 (default, ~4 GB RAM) | bfloat16 (~2 GB RAM, for 8 GB machines; slower on old CPUs)
EMBEDDING_DTYPE: str = _env("EMBEDDING_DTYPE", "float32").lower()

# ── Search ───────────────────────────────────────────────────────────────────
DEFAULT_TOP_K: int = _env_int("DEFAULT_TOP_K", 10)
# Results below this cosine similarity are dropped. CLIP text→image scores are
# naturally low (relevant hits are usually 0.2–0.6).
MIN_SCORE: float = _env_float("MIN_SCORE", 0.15)

# ── CORS ─────────────────────────────────────────────────────────────────────
ALLOWED_ORIGINS: list[str] = _env_list(
    "ALLOWED_ORIGINS",
    "http://localhost:5173,http://localhost:5174,http://localhost:3000",
)
# Always allow the 127.0.0.1 twins of localhost origins (Vite may open either)
for _o in list(ALLOWED_ORIGINS):
    if "localhost" in _o:
        _twin = _o.replace("localhost", "127.0.0.1")
        if _twin not in ALLOWED_ORIGINS:
            ALLOWED_ORIGINS.append(_twin)

# ── Bootstrap: ensure required directories exist ──────────────────────────────
LOCAL_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
THUMB_DIR.mkdir(parents=True, exist_ok=True)
HF_CACHE_DIR.mkdir(parents=True, exist_ok=True)
Path(DUCKDB_PATH).parent.mkdir(parents=True, exist_ok=True)

# ── Tell Hugging Face / Transformers to use our cache dir ─────────────────────
# (TRANSFORMERS_CACHE is deprecated and caused a FutureWarning on every start.)
os.environ.pop("TRANSFORMERS_CACHE", None)
os.environ["HF_HOME"] = str(HF_CACHE_DIR)
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
# Fix for OpenMP duplicate-runtime crashes on Windows (torch + easyocr/opencv)
os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")


# ── Linux memory fix ──────────────────────────────────────────────────────────
# Jina-CLIP's LoRA text tower allocates ~1 GB temporary weight tensors on every
# query. glibc keeps that memory in its heap instead of returning it, so RSS grew
# by GBs per search until the OS OOM-killed the backend (Docker / EC2 / Linux).
# Forcing large allocations through mmap returns them to the OS immediately.
def _tune_glibc_malloc() -> None:
    import sys
    if not sys.platform.startswith("linux"):
        return
    try:
        import ctypes
        libc = ctypes.CDLL("libc.so.6")
        M_TRIM_THRESHOLD, M_MMAP_THRESHOLD = -1, -3
        libc.mallopt(M_MMAP_THRESHOLD, 128 * 1024)
        libc.mallopt(M_TRIM_THRESHOLD, 128 * 1024)
    except Exception:
        pass


_tune_glibc_malloc()
