import os
import threading
import time

import requests
from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))

URL = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
KEY = os.getenv("SUPABASE_ANON_KEY", "").strip() or os.getenv("SUPABASE_SERVICE_KEY", "").strip()
MODE = os.getenv("RU_READER_AUTH", "").strip().lower()

ENABLED = bool(URL and KEY) and MODE != "off"

CACHE_TTL = 60
_CACHE_MAX = 5000
_cache = {}
_lock = threading.Lock()


class AuthError(RuntimeError):
    def __init__(self, message, status=401):
        super().__init__(message)
        self.status = status


def _cached(token):
    with _lock:
        entry = _cache.get(token)
        if not entry:
            return None
        user, expires = entry
        if expires < time.time():
            _cache.pop(token, None)
            return None
        return user


def _store(token, user):
    with _lock:
        if len(_cache) > _CACHE_MAX:
            _cache.clear()
        _cache[token] = (user, time.time() + CACHE_TTL)


def verify(token):
    if not ENABLED:
        return {"id": "local", "email": None}
    if not token:
        raise AuthError("Missing bearer token", 401)
    cached = _cached(token)
    if cached:
        return cached
    try:
        r = requests.get(
            f"{URL}/auth/v1/user",
            headers={"Authorization": f"Bearer {token}", "apikey": KEY},
            timeout=15,
        )
    except requests.RequestException as e:
        raise AuthError(f"Auth service unreachable: {e}", 503) from e
    if r.status_code in (401, 403):
        raise AuthError("Session expired or invalid", 401)
    if r.status_code >= 500:
        raise AuthError(f"Auth service error: {r.status_code}", 502)
    if not (200 <= r.status_code < 300):
        raise AuthError(f"Auth service error: {r.status_code}", 502)
    try:
        data = r.json()
    except ValueError as e:
        raise AuthError("Auth service returned invalid JSON", 502) from e
    user_id = data.get("id") if isinstance(data, dict) else None
    if not user_id:
        raise AuthError("Auth service returned no user id", 502)
    user = {"id": user_id, "email": data.get("email")}
    _store(token, user)
    return user
