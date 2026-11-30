"""
gphotos.py — import photos from Google Photos (Google Photos Picker API).

Since 31 March 2025 Google only lets third-party apps see photos the user picks
in Google's own picker. Flow:
  1. Browser gets an OAuth access token (scope photospicker.mediaitems.readonly)
     with Google Identity Services, using GOOGLE_CLIENT_ID from .env.
  2. POST /google-photos/session  → we create a picker session, return pickerUri.
  3. User opens pickerUri and selects photos; the browser polls /google-photos/poll.
  4. POST /google-photos/import   → we list the picked items, download each one
     and run it through the normal ingestion pipeline for this user.
The Google token is only used for these calls and never stored.
"""

import json
import urllib.error
import urllib.request

from fastapi import HTTPException

API = "https://photospicker.googleapis.com/v1"
MAX_ITEMS = 50          # keep one import request reasonable (each photo is OCR'd + embedded)
_CT_EXT = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}


def _call(method: str, url: str, token: str, raw: bool = False):
    req = urllib.request.Request(url, method=method, headers={"Authorization": f"Bearer {token}"},
                                 data=b"{}" if method == "POST" else None)
    if method == "POST":
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = resp.read()
            return (body, resp.headers.get_content_type()) if raw else (json.loads(body or b"{}"))
    except urllib.error.HTTPError as e:
        # Never answer 401 here: the frontend treats 401 as "NetVisSearch session expired"
        msg = "Google sign-in expired — click Google Photos again." if e.code in (401, 403) else f"Google Photos error (HTTP {e.code})"
        raise HTTPException(status_code=400, detail=msg)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Could not reach Google Photos: {e}")


def create_session(token: str) -> dict:
    s = _call("POST", f"{API}/sessions", token)
    return {"session_id": s["id"], "picker_uri": s["pickerUri"].rstrip("/") + "/autoclose"}


def is_ready(token: str, session_id: str) -> bool:
    return bool(_call("GET", f"{API}/sessions/{session_id}", token).get("mediaItemsSet"))


def picked_photos(token: str, session_id: str) -> tuple[list[dict], int]:
    """Return (photos, skipped_count). Videos are skipped."""
    items, page = [], ""
    while True:
        url = f"{API}/mediaItems?sessionId={session_id}&pageSize=100" + (f"&pageToken={page}" if page else "")
        data = _call("GET", url, token)
        items += data.get("mediaItems", [])
        page = data.get("nextPageToken", "")
        if not page:
            break
    photos = [i for i in items if i.get("type") == "PHOTO"]
    return photos, len(items) - len(photos)


def download(token: str, item: dict) -> tuple[bytes, str]:
    """Download one picked photo as a ≤2048px JPEG/PNG (also converts iPhone HEIC)."""
    media = item.get("mediaFile", {})
    body, ctype = _call("GET", media["baseUrl"] + "=w2048-h2048", token, raw=True)
    stem = (media.get("filename") or item.get("id", "photo")).rsplit(".", 1)[0]
    return body, f"{stem}{_CT_EXT.get(ctype, '.jpg')}"


def close_session(token: str, session_id: str) -> None:
    try:
        _call("DELETE", f"{API}/sessions/{session_id}", token)
    except HTTPException:
        pass
