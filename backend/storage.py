import os
import re
import tempfile
import uuid
from pathlib import Path
from urllib.parse import quote

from backend import config

# Characters that are invalid in Windows filenames or awkward in URLs
_BAD_CHARS = re.compile(r'[<>:"/\\|?*#%&{}$!\'`=+\x00-\x1f]')


def safe_filename(filename: str) -> str:
    """
    Strip any directory part (prevents path traversal like '../../x.png') and
    characters that break Windows paths or URLs. Keeps unicode letters/emoji.
    """
    name = os.path.basename((filename or "").replace("\\", "/")).strip()
    name = _BAD_CHARS.sub("_", name).strip(" .")
    if not name:
        name = f"upload_{uuid.uuid4().hex[:8]}"
    stem, ext = os.path.splitext(name)
    # Keep names reasonably short (Windows MAX_PATH)
    return stem[:120] + ext.lower()


def _unique_path(directory: Path, filename: str) -> Path:
    """
    Return a path in `directory` that does not overwrite an existing file:
    report.pdf -> report.pdf, report_1.pdf, report_2.pdf ...
    """
    stem, ext = os.path.splitext(filename)
    candidate = directory / filename
    n = 1
    while candidate.exists():
        candidate = directory / f"{stem}_{n}{ext}"
        n += 1
    return candidate


def save_file(file_bytes: bytes, filename: str, user_id: str | None = None) -> tuple[str, str]:
    """
    Save file to the configured storage backend (local or S3).
    Returns (local_path, public_url).
    local_path is used by the ingestion pipeline (OCR/Embed),
    public_url is used by the frontend for display.
    """
    filename = safe_filename(filename)

    if config.STORAGE_BACKEND == 'local':
        folder = config.LOCAL_UPLOAD_DIR / user_id if user_id else config.LOCAL_UPLOAD_DIR
        os.makedirs(folder, exist_ok=True)
        local_path = _unique_path(folder, filename)
        with open(local_path, "wb") as f:
            f.write(file_bytes)
        return (str(local_path.resolve()), get_file_url(local_path.name))

    elif config.STORAGE_BACKEND == 's3':
        import boto3

        s3 = boto3.client("s3", region_name=config.AWS_REGION)
        unique_name = f"{uuid.uuid4().hex[:8]}_{filename}"
        s3_key = f"uploads/{unique_name}"
        s3.put_object(Bucket=config.S3_BUCKET_NAME, Key=s3_key, Body=file_bytes)

        # Save to a unique local temp file for processing
        fd, temp_path = tempfile.mkstemp(suffix=os.path.splitext(filename)[1])
        with os.fdopen(fd, "wb") as f:
            f.write(file_bytes)

        return (temp_path, get_file_url(unique_name))

    else:
        raise ValueError(f"Unknown STORAGE_BACKEND: {config.STORAGE_BACKEND}")


def get_file_url(filename: str) -> str:
    """
    Generate the public (URL-encoded) URL for a given stored filename.
    Spaces, emoji, '#', '@' etc. are percent-encoded so <img src> works.
    """
    encoded = quote(filename)
    if config.STORAGE_BACKEND == 'local':
        return f"/files/{encoded}"
    return f"https://{config.S3_BUCKET_NAME}.s3.{config.AWS_REGION}.amazonaws.com/uploads/{encoded}"


def resolve_local_path(filepath: str) -> Path | None:
    """
    Resolve a filepath stored in the DB (may be relative and/or use Windows
    backslashes, e.g. 'data\\\\uploads\\\\x.png') to an existing local file.
    """
    if not filepath:
        return None
    p = Path(filepath.replace("\\", "/"))
    candidates = [p] if p.is_absolute() else [config.PROJECT_ROOT / p, Path.cwd() / p]
    candidates.append(config.LOCAL_UPLOAD_DIR / p.name)
    for c in candidates:
        if c.exists():
            return c
    return None
