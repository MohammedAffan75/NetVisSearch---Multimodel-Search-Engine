"""
auth.py — user accounts and JWT security tokens.

* Passwords: scrypt (Python standard library) with a random salt per user.
* Tokens: signed JWT (HS256, SECRET_KEY) sent as "Authorization: Bearer <token>".
  Image/file links can't send headers, so they accept ?token=<jwt> instead.
* Every document query is scoped to the logged-in user's id.
"""

import hashlib
import hmac
import os
import secrets
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import Depends, HTTPException, Request
from jose import JWTError, jwt

from backend import config, db

ALGORITHM = "HS256"
TOKEN_TTL_HOURS = 12


def _secret_key() -> str:
    """Use SECRET_KEY from .env; never run with the placeholder value."""
    key = config.SECRET_KEY
    if key and not key.startswith("change-me"):
        return key
    # Dev convenience: generate a random key once and keep it in data/
    path = Path(config.DUCKDB_PATH).parent / ".jwt_secret"
    if path.exists():
        return path.read_text().strip()
    key = secrets.token_hex(32)
    path.write_text(key)
    print("[auth] No SECRET_KEY set — generated one in", path)
    return key


SECRET = _secret_key()


# ── Passwords ────────────────────────────────────────────────────────────────

def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt_hex, digest_hex = stored.split("$")
        digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt_hex), n=2**14, r=8, p=1)
        return hmac.compare_digest(digest.hex(), digest_hex)
    except Exception:
        return False


# ── Tokens ───────────────────────────────────────────────────────────────────

def create_token(user_id: str, email: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {"sub": user_id, "email": email, "iat": now, "exp": now + timedelta(hours=TOKEN_TTL_HOURS)}
    return jwt.encode(payload, SECRET, algorithm=ALGORITHM)


def decode_token(token: str) -> dict:
    try:
        return jwt.decode(token, SECRET, algorithms=[ALGORITHM])
    except JWTError:
        raise HTTPException(status_code=401, detail="Session expired — please sign in again.")


def current_user(request: Request) -> dict:
    """FastAPI dependency: returns {"id", "email"} or raises 401."""
    header = request.headers.get("Authorization", "")
    token = header[7:] if header.lower().startswith("bearer ") else request.query_params.get("token")
    if not token:
        raise HTTPException(status_code=401, detail="Sign in required.")
    claims = decode_token(token)
    return {"id": claims["sub"], "email": claims.get("email", "")}


CurrentUser = Depends(current_user)


# ── Accounts ─────────────────────────────────────────────────────────────────

def _normalise_email(email: str) -> str:
    email = (email or "").strip().lower()
    if "@" not in email or len(email) > 200:
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    return email


def signup(email: str, password: str) -> dict:
    email = _normalise_email(email)
    if len(password or "") < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters.")
    con = db.get_con()
    try:
        if con.execute("SELECT 1 FROM users WHERE email = ?", [email]).fetchone():
            raise HTTPException(status_code=409, detail="An account with this email already exists.")
        user_id = str(uuid.uuid4())
        first_user = con.execute("SELECT count(*) FROM users").fetchone()[0] == 0
        con.execute(
            "INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)",
            [user_id, email, hash_password(password)],
        )
        if first_user:
            # Documents indexed before accounts existed belong to the first account
            con.execute("UPDATE documents SET user_id = ? WHERE user_id IS NULL", [user_id])
    finally:
        con.close()
    return {"token": create_token(user_id, email), "user": {"id": user_id, "email": email}}


def login(email: str, password: str, client_ip: str) -> dict:
    _check_rate_limit(client_ip)
    email = _normalise_email(email)
    con = db.get_con()
    try:
        row = con.execute("SELECT id, password_hash FROM users WHERE email = ?", [email]).fetchone()
    finally:
        con.close()
    if not row or not verify_password(password, row[1]):
        raise HTTPException(status_code=401, detail="Wrong email or password.")
    return {"token": create_token(row[0], email), "user": {"id": row[0], "email": email}}


# ── Brute-force protection: max 10 login attempts per IP per 5 minutes ──────

_attempts: dict[str, list[float]] = {}
_lock = threading.Lock()


def _check_rate_limit(ip: str, limit: int = 10, window: int = 300) -> None:
    now = time.time()
    with _lock:
        hits = [t for t in _attempts.get(ip, []) if now - t < window]
        if len(hits) >= limit:
            raise HTTPException(status_code=429, detail="Too many attempts — try again in a few minutes.")
        hits.append(now)
        _attempts[ip] = hits
