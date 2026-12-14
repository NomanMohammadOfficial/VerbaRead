import contextvars
import json
import os
import secrets
import threading
import time
import uuid

import requests
from dotenv import load_dotenv

import db
import seed_data

load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))

URL = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
KEY = os.getenv("SUPABASE_SERVICE_KEY", "").strip()
REMOTE = bool(URL and KEY)
REST = f"{URL}/rest/v1" if URL else ""
# On serverless hosts the local SQLite file is ephemeral and per-instance, so a
# silent fallback would lose data. Only fall back outside Vercel unless explicitly allowed.
STRICT = os.getenv("RU_READER_STRICT_REMOTE") == "1"
ALLOW_LOCAL_FALLBACK = (
    not STRICT
    and (not os.getenv("VERCEL") or os.getenv("RU_READER_ALLOW_LOCAL_FALLBACK") == "1")
)

LOCAL_USER = "local"

_current_user = contextvars.ContextVar("verbaread_user_id", default=None)

_seed_lock = threading.Lock()
_seeded = set()

_profile_lock = threading.Lock()
_profiles = {}
_PROFILE_TTL = 600


class StoreError(RuntimeError):
    pass


def set_user_id(user_id):
    _current_user.set(user_id or LOCAL_USER)


def current_user_id():
    return _current_user.get() or LOCAL_USER


def _uid():
    uid = _current_user.get() or LOCAL_USER
    if REMOTE and uid == LOCAL_USER:
        raise StoreError("No authenticated user for this Supabase request")
    return uid


def _scoped(params=None):
    p = dict(params or {})
    p["user_id"] = f"eq.{_uid()}"
    return p


def _payload(data):
    p = dict(data)
    p["user_id"] = _uid()
    return p


def backend():
    return "supabase" if REMOTE else "sqlite"


def target():
    return REST if REMOTE else db.DB_PATH


def now():
    return int(time.time())


def _headers(prefer=None):
    h = {
        "apikey": KEY,
        "Authorization": f"Bearer {KEY}",
        "Content-Type": "application/json",
    }
    if prefer:
        h["Prefer"] = prefer
    return h


def _check(response):
    if 200 <= response.status_code < 300:
        return
    snippet = response.text[:300] if response.text else ""
    raise StoreError(f"Supabase request failed: {response.status_code} {snippet}")


def _rest(method, table, params=None, payload=None, prefer=None, extra=None, return_raw=False):
    url = f"{REST}/{table}"
    headers = _headers(prefer)
    if extra:
        headers.update(extra)
    try:
        r = requests.request(
            method,
            url,
            params=params,
            headers=headers,
            json=payload,
            timeout=30,
        )
        _check(r)
        if return_raw:
            return r
        if r.headers.get("content-type", "").startswith("application/json") and r.text:
            return r.json()
        return None
    except requests.RequestException as e:
        raise StoreError(f"Network error: {e}")


def _fetch(table, params=None):
    return _rest("GET", table, params)


def _count(table, params=None):
    p = dict(params or {})
    p["select"] = "id"
    p["limit"] = "1"
    r = _rest("GET", table, p, prefer="count=exact", return_raw=True)
    content_range = r.headers.get("Content-Range", "")
    if "/" in content_range:
        total = content_range.split("/")[1].strip()
        if total != "*":
            try:
                return int(total)
            except ValueError:
                pass
    try:
        data = r.json()
        return len(data) if isinstance(data, list) else 0
    except Exception:
        return 0


LESSON_COLUMNS = "id,title,text,source_type,youtube_id,audio_url,cues_json,created_at,last_opened_at,position"
WORD_COLUMNS = "id,lemma,surface,translation,grammar,status,ease,interval_days,reps,lapses,due_at,created_at,updated_at,last_reviewed_at"
LESSON_FIELDS = ("title", "position", "last_opened_at")
WORD_FIELDS = ("lemma", "surface", "translation", "grammar", "status", "reps", "lapses", "ease", "interval_days", "due_at", "last_reviewed_at")


def lesson_list(limit=100):
    if REMOTE:
        params = _scoped({
            "select": LESSON_COLUMNS,
            "order": "last_opened_at.desc.nullslast,created_at.desc",
            "limit": str(limit),
        })
        return _fetch("lessons", params)
    return db.rows(
        f"SELECT {LESSON_COLUMNS} FROM lessons WHERE user_id = ? ORDER BY last_opened_at DESC NULLS LAST, created_at DESC LIMIT ?",
        (_uid(), limit),
    )


def lesson_get(lesson_id):
    if REMOTE:
        params = _scoped({"select": LESSON_COLUMNS, "id": f"eq.{lesson_id}"})
        rows = _fetch("lessons", params)
        return rows[0] if rows else None
    return db.row(
        f"SELECT {LESSON_COLUMNS} FROM lessons WHERE user_id = ? AND id = ?",
        (_uid(), lesson_id),
    )


def lesson_create(title, text, source_type, youtube_id=None, audio_url=None, cues_json=None):
    ts = now()
    if REMOTE:
        payload = _payload({
            "title": title,
            "text": text,
            "source_type": source_type,
            "youtube_id": youtube_id,
            "audio_url": audio_url,
            "cues_json": cues_json,
            "created_at": ts,
        })
        rows = _rest("POST", "lessons", payload=payload, prefer="return=representation")
        return rows[0] if rows else None
    db.execute(
        "INSERT INTO lessons (user_id, title, text, source_type, youtube_id, audio_url, cues_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (_uid(), title, text, source_type, youtube_id, audio_url, cues_json, ts),
    )
    return db.row(
        f"SELECT {LESSON_COLUMNS} FROM lessons WHERE user_id = ? AND id = last_insert_rowid()",
        (_uid(),),
    )


def lesson_update(lesson_id, **fields):
    filtered = {k: v for k, v in fields.items() if k in LESSON_FIELDS}
    if not filtered:
        return
    if REMOTE:
        params = _scoped({"id": f"eq.{lesson_id}"})
        _rest("PATCH", "lessons", params, filtered, prefer="return=minimal")
    else:
        pairs = ", ".join(f"{k} = ?" for k in filtered.keys())
        db.execute(
            f"UPDATE lessons SET {pairs} WHERE user_id = ? AND id = ?",
            (*filtered.values(), _uid(), lesson_id),
        )


def lesson_delete(lesson_id):
    if REMOTE:
        params = _scoped({"id": f"eq.{lesson_id}"})
        _rest("DELETE", "lessons", params)
    else:
        db.execute("DELETE FROM lessons WHERE user_id = ? AND id = ?", (_uid(), lesson_id))
    folder_detach(lesson_id)


def lesson_total():
    if REMOTE:
        return _count("lessons", _scoped())
    return db.row("SELECT COUNT(*) AS c FROM lessons WHERE user_id = ?", (_uid(),))["c"]


def word_vocab():
    if REMOTE:
        rows = _fetch("words", _scoped({"select": "id,lemma,status"}))
    else:
        rows = db.rows("SELECT id, lemma, status FROM words WHERE user_id = ?", (_uid(),))
    return {r["lemma"]: r for r in rows}


def word_table():
    if REMOTE:
        rows = _fetch("words", _scoped({"select": WORD_COLUMNS}))
    else:
        rows = db.rows(f"SELECT {WORD_COLUMNS} FROM words WHERE user_id = ?", (_uid(),))
    return {r["lemma"]: r for r in rows}


def word_by_lemma(lemma):
    if REMOTE:
        params = _scoped({"select": WORD_COLUMNS, "lemma": f"eq.{lemma}"})
        rows = _fetch("words", params)
        return rows[0] if rows else None
    return db.row(
        f"SELECT {WORD_COLUMNS} FROM words WHERE user_id = ? AND lemma = ?",
        (_uid(), lemma),
    )


def word_by_id(word_id):
    if REMOTE:
        params = _scoped({"select": WORD_COLUMNS, "id": f"eq.{word_id}"})
        rows = _fetch("words", params)
        return rows[0] if rows else None
    return db.row(
        f"SELECT {WORD_COLUMNS} FROM words WHERE user_id = ? AND id = ?",
        (_uid(), word_id),
    )


def word_create(lemma, surface, translation, grammar):
    ts = now()
    if REMOTE:
        payload = _payload({
            "lemma": lemma,
            "surface": surface,
            "translation": translation,
            "grammar": grammar,
            "status": 1,
            "due_at": ts,
            "created_at": ts,
            "updated_at": ts,
        })
        rows = _rest("POST", "words", payload=payload, prefer="return=representation")
        return rows[0] if rows else None
    db.execute(
        "INSERT INTO words (user_id, lemma, surface, translation, grammar, status, due_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)",
        (_uid(), lemma, surface, translation, grammar, ts, ts, ts),
    )
    return db.row(
        f"SELECT {WORD_COLUMNS} FROM words WHERE user_id = ? AND id = last_insert_rowid()",
        (_uid(),),
    )


def word_update(word_id, **fields):
    filtered = {k: v for k, v in fields.items() if k in WORD_FIELDS}
    if not filtered:
        return
    if REMOTE:
        filtered["updated_at"] = now()
        # Ensure integer and float fields have matching types for Supabase
        for int_field in ("status", "reps", "lapses", "due_at", "last_reviewed_at"):
            if int_field in filtered and filtered[int_field] is not None:
                filtered[int_field] = int(filtered[int_field])
        for float_field in ("ease", "interval_days"):
            if float_field in filtered and filtered[float_field] is not None:
                filtered[float_field] = float(filtered[float_field])
        params = _scoped({"id": f"eq.{word_id}"})
        _rest("PATCH", "words", params, filtered, prefer="return=minimal")
    else:
        filtered["updated_at"] = now()
        pairs = ", ".join(f"{k} = ?" for k in filtered.keys())
        db.execute(
            f"UPDATE words SET {pairs} WHERE user_id = ? AND id = ?",
            (*filtered.values(), _uid(), word_id),
        )


def word_delete(word_id):
    if REMOTE:
        params = _scoped({"id": f"eq.{word_id}"})
        _rest("DELETE", "words", params)
    else:
        db.execute("DELETE FROM words WHERE user_id = ? AND id = ?", (_uid(), word_id))
    word_folder_detach(word_id)


def word_query(status=None, q=None, due=None, limit=100):
    if REMOTE:
        params = _scoped({"select": WORD_COLUMNS, "limit": str(limit)})
        filters = []
        if status is not None:
            filters.append(f"status.eq.{status}")
        if q:
            filters.append(f"lemma.ilike.*{q}*")
        if due is not None:
            filters.append(f"or(due_at.is.null,due_at.lte.{due})")
        if len(filters) > 1:
            params["and"] = f"({','.join(filters)})"
        elif len(filters) == 1:
            parts = filters[0].split(".", 1)
            params[parts[0]] = parts[1] if len(parts) > 1 else ""
        return _fetch("words", params)
    conds = ["user_id = ?"]
    args = [_uid()]
    if status is not None:
        conds.append("status = ?")
        args.append(status)
    if q:
        conds.append("lemma LIKE ?")
        args.append(f"%{q}%")
    if due is not None:
        conds.append("(due_at IS NULL OR due_at <= ?)")
        args.append(due)
    args.append(limit)
    return db.rows(
        f"SELECT {WORD_COLUMNS} FROM words WHERE {' AND '.join(conds)} LIMIT ?",
        args,
    )


def word_due(word_ids=None, status=None, limit=None, only_due=True):
    ts = now()
    ids = None
    if word_ids is not None:
        ids = []
        for value in word_ids:
            try:
                item = int(value)
            except (TypeError, ValueError):
                continue
            if item not in ids:
                ids.append(item)
        if not ids:
            return []
    if REMOTE:
        params = _scoped({
            "select": WORD_COLUMNS,
            "order": "due_at.asc.nullsfirst,lemma.asc",
        })
        if only_due:
            params["or"] = f"(due_at.is.null,due_at.lte.{ts})"
        if ids is not None:
            params["id"] = f"in.({','.join(str(i) for i in ids)})"
        if status is not None:
            params["status"] = f"eq.{status}"
        if limit is not None:
            params["limit"] = str(limit)
        return _fetch("words", params)
    conds = ["user_id = ?"]
    args = [_uid()]
    if only_due:
        conds.append("(due_at IS NULL OR due_at <= ?)")
        args.append(ts)
    if ids is not None:
        conds.append(f"id IN ({','.join('?' for _ in ids)})")
        args.extend(ids)
    if status is not None:
        conds.append("status = ?")
        args.append(status)
    sql = f"SELECT {WORD_COLUMNS} FROM words WHERE {' AND '.join(conds)} ORDER BY due_at ASC, lemma ASC"
    if limit is not None:
        sql += " LIMIT ?"
        args.append(limit)
    return db.rows(sql, args)


def word_status_counts():
    if REMOTE:
        rows = _fetch("words", _scoped({"select": "status"}))
        counts = {}
        for r in rows:
            s = r["status"]
            counts[s] = counts.get(s, 0) + 1
        return counts
    rows = db.rows(
        "SELECT status, COUNT(*) AS c FROM words WHERE user_id = ? GROUP BY status",
        (_uid(),),
    )
    return {r["status"]: r["c"] for r in rows}


def word_total():
    if REMOTE:
        return _count("words", _scoped())
    return db.row("SELECT COUNT(*) AS c FROM words WHERE user_id = ?", (_uid(),))["c"]


def word_due_total():
    ts = now()
    if REMOTE:
        params = _scoped({"or": f"(due_at.is.null,due_at.lte.{ts})"})
        return _count("words", params)
    return db.row(
        "SELECT COUNT(*) AS c FROM words WHERE user_id = ? AND (due_at IS NULL OR due_at <= ?)",
        (_uid(), ts),
    )["c"]


def word_all():
    if REMOTE:
        return _fetch("words", _scoped({"select": WORD_COLUMNS}))
    return db.rows(f"SELECT {WORD_COLUMNS} FROM words WHERE user_id = ?", (_uid(),))


def context_exists(word_id, sentence):
    if REMOTE:
        params = _scoped({"select": "id", "word_id": f"eq.{word_id}", "sentence": f"eq.{sentence}"})
        rows = _fetch("contexts", params)
        return bool(rows)
    return db.row(
        "SELECT 1 FROM contexts WHERE user_id = ? AND word_id = ? AND sentence = ?",
        (_uid(), word_id, sentence),
    ) is not None


def context_add(word_id, lesson_id, sentence):
    ts = now()
    if REMOTE:
        payload = _payload({
            "word_id": word_id,
            "lesson_id": lesson_id,
            "sentence": sentence,
            "created_at": ts,
        })
        _rest("POST", "contexts", payload=payload, prefer="return=minimal")
    else:
        db.execute(
            "INSERT INTO contexts (user_id, word_id, lesson_id, sentence, created_at) VALUES (?, ?, ?, ?, ?)",
            (_uid(), word_id, lesson_id, sentence, ts),
        )


def context_recent(word_id, limit=3):
    if REMOTE:
        params = _scoped({
            "select": "sentence,lesson_id,lessons(title)",
            "word_id": f"eq.{word_id}",
            "order": "created_at.desc",
            "limit": str(limit),
        })
        rows = _fetch("contexts", params)
        for r in rows:
            lesson = r.pop("lessons", None)
            if lesson:
                r["lesson_title"] = lesson.get("title")
        return rows
    return db.rows(
        """
        SELECT c.sentence, c.lesson_id, l.title AS lesson_title
        FROM contexts c
        LEFT JOIN lessons l ON c.lesson_id = l.id
        WHERE c.user_id = ? AND c.word_id = ?
        ORDER BY c.created_at DESC
        LIMIT ?
        """,
        (_uid(), word_id, limit),
    )


def context_titles(word_id, limit=8):
    if REMOTE:
        params = _scoped({
            "select": "lesson_id,lessons(title)",
            "word_id": f"eq.{word_id}",
            "order": "created_at.desc",
            "limit": str(limit),
        })
        rows = _fetch("contexts", params)
        result = []
        for r in rows:
            lesson = r.get("lessons")
            if lesson:
                result.append({"lesson_id": r["lesson_id"], "lesson_title": lesson.get("title")})
        return result
    return db.rows(
        """
        SELECT c.lesson_id, l.title AS lesson_title
        FROM contexts c
        LEFT JOIN lessons l ON c.lesson_id = l.id
        WHERE c.user_id = ? AND c.word_id = ?
        ORDER BY c.created_at DESC
        LIMIT ?
        """,
        (_uid(), word_id, limit),
    )


def context_latest(word_id):
    if REMOTE:
        params = _scoped({
            "select": "sentence",
            "word_id": f"eq.{word_id}",
            "order": "created_at.desc",
            "limit": "1",
        })
        rows = _fetch("contexts", params)
        return rows[0]["sentence"] if rows else None
    r = db.row(
        "SELECT sentence FROM contexts WHERE user_id = ? AND word_id = ? ORDER BY created_at DESC LIMIT 1",
        (_uid(), word_id),
    )
    return r["sentence"] if r else None


def context_count(word_id):
    if REMOTE:
        return _count("contexts", _scoped({"word_id": f"eq.{word_id}"}))
    return db.row(
        "SELECT COUNT(*) AS c FROM contexts WHERE user_id = ? AND word_id = ?",
        (_uid(), word_id),
    )["c"]


def context_counts(word_ids):
    ids = [int(w) for w in word_ids]
    if not ids:
        return {}
    if REMOTE:
        rows = _fetch("contexts", _scoped({
            "select": "word_id",
            "word_id": f"in.({','.join(str(i) for i in ids)})",
            "limit": "100000",
        }))
        counts = {}
        for r in rows:
            counts[r["word_id"]] = counts.get(r["word_id"], 0) + 1
        return counts
    placeholders = ",".join("?" for _ in ids)
    rows = db.rows(
        f"SELECT word_id, COUNT(*) AS c FROM contexts WHERE user_id = ? AND word_id IN ({placeholders}) GROUP BY word_id",
        (_uid(), *ids),
    )
    return {r["word_id"]: r["c"] for r in rows}


def context_latest_many(word_ids):
    ids = [int(w) for w in word_ids]
    if not ids:
        return {}
    if REMOTE:
        rows = _fetch("contexts", _scoped({
            "select": "word_id,sentence",
            "word_id": f"in.({','.join(str(i) for i in ids)})",
            "order": "created_at.desc",
            "limit": "100000",
        }))
    else:
        placeholders = ",".join("?" for _ in ids)
        rows = db.rows(
            f"SELECT word_id, sentence FROM contexts WHERE user_id = ? AND word_id IN ({placeholders}) ORDER BY created_at DESC",
            (_uid(), *ids),
        )
    latest = {}
    for r in rows:
        latest.setdefault(r["word_id"], r["sentence"])
    return latest


def review_add(word_id, grade, interval_before, interval_after, reviewed_at):
    if REMOTE:
        payload = _payload({
            "word_id": int(word_id),
            "grade": int(grade),
            "interval_before": float(interval_before),
            "interval_after": float(interval_after),
            "reviewed_at": int(reviewed_at),
        })
        _rest("POST", "reviews", payload=payload, prefer="return=minimal")
    else:
        db.execute(
            "INSERT INTO reviews (user_id, word_id, grade, interval_before, interval_after, reviewed_at) VALUES (?, ?, ?, ?, ?, ?)",
            (_uid(), word_id, grade, interval_before, interval_after, reviewed_at),
        )


def review_times_since(ts):
    if REMOTE:
        params = _scoped({
            "select": "reviewed_at",
            "reviewed_at": f"gte.{ts}",
            "order": "reviewed_at.asc",
            "limit": "100000",
        })
        rows = _fetch("reviews", params)
        return [r["reviewed_at"] for r in rows]
    rows = db.rows(
        "SELECT reviewed_at FROM reviews WHERE user_id = ? AND reviewed_at >= ? ORDER BY reviewed_at ASC",
        (_uid(), ts),
    )
    return [r["reviewed_at"] for r in rows]


def review_events_since(ts):
    if REMOTE:
        params = _scoped({
            "select": "reviewed_at,grade",
            "reviewed_at": f"gte.{ts}",
            "order": "reviewed_at.asc",
            "limit": "200000",
        })
        return _fetch("reviews", params)
    return db.rows(
        "SELECT reviewed_at, grade FROM reviews WHERE user_id = ? AND reviewed_at >= ? ORDER BY reviewed_at ASC",
        (_uid(), ts),
    )


def review_count():
    if REMOTE:
        return _count("reviews", _scoped())
    return db.row("SELECT COUNT(*) AS c FROM reviews WHERE user_id = ?", (_uid(),))["c"]


def word_snapshot():
    cols = "status,ease,interval_days,reps,lapses,due_at,created_at,last_reviewed_at"
    if REMOTE:
        return _fetch("words", _scoped({"select": cols, "limit": "100000"}))
    return db.rows(f"SELECT {cols} FROM words WHERE user_id = ?", (_uid(),))


def lesson_activity():
    cols = "id,title,source_type,created_at,last_opened_at"
    if REMOTE:
        params = _scoped({"select": cols, "order": "created_at.asc", "limit": "100000"})
        return _fetch("lessons", params)
    return db.rows(f"SELECT {cols} FROM lessons WHERE user_id = ? ORDER BY created_at ASC", (_uid(),))


def translation_get(text, target_lang):
    if REMOTE:
        params = _scoped({"select": "result", "source": f"eq.{text}", "target_lang": f"eq.{target_lang}"})
        rows = _fetch("translations", params)
        return rows[0]["result"] if rows else None
    r = db.row(
        "SELECT result FROM translations WHERE user_id = ? AND source = ? AND target_lang = ?",
        (_uid(), text, target_lang),
    )
    return r["result"] if r else None


def translation_put(text, target_lang, result):
    ts = now()
    if REMOTE:
        payload = _payload({
            "source": text,
            "target_lang": target_lang,
            "result": result,
            "created_at": ts,
        })
        _rest("POST", "translations", payload=payload, prefer="resolution=merge-duplicates,return=minimal")
    else:
        db.execute(
            "INSERT OR REPLACE INTO translations (user_id, source, target_lang, result, created_at) VALUES (?, ?, ?, ?, ?)",
            (_uid(), text, target_lang, result, ts),
        )


def dictionary_get(lemma):
    if REMOTE:
        params = {"select": "payload", "lemma": f"eq.{lemma}"}
        rows = _fetch("dictionary_cache", params)
        return json.loads(rows[0]["payload"]) if rows else None
    r = db.row("SELECT payload FROM dictionary_cache WHERE lemma = ?", (lemma,))
    return json.loads(r["payload"]) if r else None


def dictionary_put(lemma, payload):
    ts = now()
    payload_str = json.dumps(payload, ensure_ascii=False)
    if REMOTE:
        p = {"lemma": lemma, "payload": payload_str, "created_at": ts}
        _rest("POST", "dictionary_cache", payload=p, prefer="resolution=merge-duplicates,return=minimal")
    else:
        db.execute(
            "INSERT OR REPLACE INTO dictionary_cache (lemma, payload, created_at) VALUES (?, ?, ?)",
            (lemma, payload_str, ts),
        )


FOLDER_SOURCE = "vr:folders"
WORD_FOLDER_SOURCE = "vr:wordfolders"


def _folder_from_row(row, ids_key="lesson_ids"):
    try:
        data = json.loads(row.get("result") or "{}")
    except (TypeError, ValueError):
        data = {}
    items = []
    for value in data.get(ids_key) or []:
        try:
            items.append(int(value))
        except (TypeError, ValueError):
            continue
    return {
        "id": str(row.get("target_lang") or ""),
        "name": data.get("name") or "",
        "color": int(data.get("color") or 0),
        ids_key: items,
        "created_at": int(row.get("created_at") or 0),
    }


def _folder_list(source, ids_key):
    if REMOTE:
        rows = _fetch("translations", _scoped({
            "select": "target_lang,result,created_at",
            "source": f"eq.{source}",
            "order": "created_at.asc",
        }))
    else:
        rows = db.rows(
            "SELECT target_lang, result, created_at FROM translations WHERE user_id = ? AND source = ? ORDER BY created_at ASC",
            (_uid(), source),
        )
    return [_folder_from_row(row, ids_key) for row in rows]


def _folder_get(source, folder_id, ids_key):
    target = str(folder_id)
    for folder in _folder_list(source, ids_key):
        if folder["id"] == target:
            return folder
    return None


def _folder_list_for(user_id, source, ids_key):
    if REMOTE:
        rows = _fetch("translations", {
            "select": "target_lang,result,created_at",
            "user_id": f"eq.{user_id}",
            "source": f"eq.{source}",
            "order": "created_at.asc",
        })
    else:
        rows = db.rows(
            "SELECT target_lang, result, created_at FROM translations WHERE user_id = ? AND source = ? ORDER BY created_at ASC",
            (user_id, source),
        )
    return [_folder_from_row(row, ids_key) for row in rows]


def _folder_get_for(user_id, source, folder_id, ids_key):
    target = str(folder_id)
    for folder in _folder_list_for(user_id, source, ids_key):
        if folder["id"] == target:
            return folder
    return None


def _words_for_owner(user_id, word_ids, columns="id,lemma,surface,translation,grammar"):
    ids = []
    for value in word_ids or []:
        try:
            item = int(value)
        except (TypeError, ValueError):
            continue
        if item not in ids:
            ids.append(item)
    if not ids:
        return []
    if REMOTE:
        rows = _fetch("words", {
            "select": columns,
            "user_id": f"eq.{user_id}",
            "id": f"in.({','.join(str(i) for i in ids)})",
        })
    else:
        marks = ",".join("?" for _ in ids)
        rows = db.rows(
            f"SELECT {columns} FROM words WHERE user_id = ? AND id IN ({marks})",
            (user_id, *ids),
        )
    by_id = {row["id"]: row for row in rows}
    return [by_id[i] for i in ids if i in by_id]


def _folder_write(source, folder, ids_key):
    result = json.dumps(
        {
            "name": folder.get("name") or "",
            "color": int(folder.get("color") or 0),
            ids_key: [int(i) for i in folder.get(ids_key) or []],
        },
        ensure_ascii=False,
    )
    created = int(folder.get("created_at") or now())
    if REMOTE:
        payload = _payload({
            "source": source,
            "target_lang": folder["id"],
            "result": result,
            "created_at": created,
        })
        _rest(
            "POST",
            "translations",
            payload=payload,
            prefer="resolution=merge-duplicates,return=minimal",
        )
    else:
        db.execute(
            "INSERT OR REPLACE INTO translations (user_id, source, target_lang, result, created_at) VALUES (?, ?, ?, ?, ?)",
            (_uid(), source, folder["id"], result, created),
        )


def _folder_create(source, ids_key, name, color=0):
    folder = {
        "id": uuid.uuid4().hex,
        "name": name,
        "color": int(color or 0),
        ids_key: [],
        "created_at": now(),
    }
    _folder_write(source, folder, ids_key)
    return folder


def _folder_update(source, ids_key, folder_id, name=None, color=None):
    folder = _folder_get(source, folder_id, ids_key)
    if not folder:
        return None
    if name is not None:
        folder["name"] = name
    if color is not None:
        folder["color"] = int(color)
    _folder_write(source, folder, ids_key)
    return folder


def _folder_delete(source, folder_id):
    if REMOTE:
        params = _scoped({"source": f"eq.{source}", "target_lang": f"eq.{folder_id}"})
        _rest("DELETE", "translations", params)
    else:
        db.execute(
            "DELETE FROM translations WHERE user_id = ? AND source = ? AND target_lang = ?",
            (_uid(), source, folder_id),
        )


def _folder_assign(source, ids_key, item_id, folder_id):
    item_id = int(item_id)
    target = str(folder_id) if folder_id else None
    for folder in _folder_list(source, ids_key):
        has = item_id in folder[ids_key]
        if folder["id"] == target:
            if not has:
                folder[ids_key].append(item_id)
                _folder_write(source, folder, ids_key)
        elif has:
            folder[ids_key] = [i for i in folder[ids_key] if i != item_id]
            _folder_write(source, folder, ids_key)
    return _folder_get(source, target, ids_key) if target else None


def _folder_detach(source, ids_key, item_id):
    item_id = int(item_id)
    for folder in _folder_list(source, ids_key):
        if item_id in folder[ids_key]:
            folder[ids_key] = [i for i in folder[ids_key] if i != item_id]
            _folder_write(source, folder, ids_key)


def folder_list():
    return _folder_list(FOLDER_SOURCE, "lesson_ids")


def folder_get(folder_id):
    return _folder_get(FOLDER_SOURCE, folder_id, "lesson_ids")


def folder_create(name, color=0):
    return _folder_create(FOLDER_SOURCE, "lesson_ids", name, color)


def folder_update(folder_id, name=None, color=None):
    return _folder_update(FOLDER_SOURCE, "lesson_ids", folder_id, name, color)


def folder_delete(folder_id):
    _folder_delete(FOLDER_SOURCE, folder_id)


def folder_assign(lesson_id, folder_id):
    return _folder_assign(FOLDER_SOURCE, "lesson_ids", lesson_id, folder_id)


def folder_detach(lesson_id):
    _folder_detach(FOLDER_SOURCE, "lesson_ids", lesson_id)


def word_folder_list():
    return _folder_list(WORD_FOLDER_SOURCE, "word_ids")


def word_folder_get(folder_id):
    return _folder_get(WORD_FOLDER_SOURCE, folder_id, "word_ids")


def word_folder_create(name, color=0):
    return _folder_create(WORD_FOLDER_SOURCE, "word_ids", name, color)


def word_folder_update(folder_id, name=None, color=None):
    return _folder_update(WORD_FOLDER_SOURCE, "word_ids", folder_id, name, color)


def word_folder_delete(folder_id):
    word_folder_share_revoke(folder_id)
    _folder_delete(WORD_FOLDER_SOURCE, folder_id)


def word_folder_assign(word_id, folder_id):
    return _folder_assign(WORD_FOLDER_SOURCE, "word_ids", word_id, folder_id)


def _folder_assign_many(source, ids_key, item_ids, folder_id):
    items = []
    for value in item_ids or []:
        try:
            item = int(value)
        except (TypeError, ValueError):
            continue
        if item not in items:
            items.append(item)
    if not items:
        return
    target = str(folder_id) if folder_id else None
    for folder in _folder_list(source, ids_key):
        current = list(folder[ids_key])
        updated = [i for i in current if i not in items]
        if folder["id"] == target:
            for item in items:
                if item not in updated:
                    updated.append(item)
        if updated != current:
            folder[ids_key] = updated
            _folder_write(source, folder, ids_key)


def word_folder_assign_many(word_ids, folder_id):
    _folder_assign_many(WORD_FOLDER_SOURCE, "word_ids", word_ids, folder_id)
    return word_folder_get(folder_id) if folder_id else None


def word_folder_detach(word_id):
    _folder_detach(WORD_FOLDER_SOURCE, "word_ids", word_id)


SHARE_SOURCE = "vr:wfshare"


def _share_from_row(row):
    try:
        data = json.loads(row.get("result") or "{}")
    except (TypeError, ValueError):
        data = {}
    return {
        "token": str(row.get("target_lang") or ""),
        "folder_id": str(data.get("folder_id") or ""),
        "shared_by": str(data.get("shared_by") or ""),
        "created_at": int(row.get("created_at") or 0),
    }


def _share_rows():
    if REMOTE:
        rows = _fetch("translations", _scoped({
            "select": "target_lang,result,created_at",
            "source": f"eq.{SHARE_SOURCE}",
            "order": "created_at.asc",
        }))
    else:
        rows = db.rows(
            "SELECT target_lang, result, created_at FROM translations WHERE user_id = ? AND source = ? ORDER BY created_at ASC",
            (_uid(), SHARE_SOURCE),
        )
    return [_share_from_row(row) for row in rows if row.get("target_lang")]


def word_folder_share_map():
    return {
        share["folder_id"]: share["token"]
        for share in _share_rows()
        if share["folder_id"]
    }


def word_folder_share_info(folder_id):
    target = str(folder_id)
    for share in _share_rows():
        if share["folder_id"] == target:
            return {"shared": True, "token": share["token"]}
    return {"shared": False, "token": None}


def _share_lookup(token):
    token = (token or "").strip()
    if not token:
        return None
    if REMOTE:
        rows = _fetch("translations", {
            "select": "user_id,target_lang,result,created_at",
            "source": f"eq.{SHARE_SOURCE}",
            "target_lang": f"eq.{token}",
            "limit": "1",
        })
    else:
        rows = db.rows(
            "SELECT user_id, target_lang, result, created_at FROM translations WHERE source = ? AND target_lang = ? LIMIT 1",
            (SHARE_SOURCE, token),
        )
    if not rows:
        return None
    share = _share_from_row(rows[0])
    share["owner_id"] = str(rows[0].get("user_id") or "")
    return share


def word_folder_share_create(folder_id, shared_by=None):
    folder = word_folder_get(folder_id)
    if not folder:
        return None
    existing = word_folder_share_info(folder_id)
    if existing["shared"]:
        return existing
    token = None
    for _ in range(4):
        candidate = secrets.token_urlsafe(18)
        if not _share_lookup(candidate):
            token = candidate
            break
    if not token:
        raise StoreError("Could not create a share link. Please try again.")
    ts = now()
    shared_by = (shared_by or "").strip()[:60]
    result = json.dumps(
        {"folder_id": str(folder_id), **({"shared_by": shared_by} if shared_by else {})},
        ensure_ascii=False,
    )
    if REMOTE:
        _rest(
            "POST",
            "translations",
            payload=_payload({
                "source": SHARE_SOURCE,
                "target_lang": token,
                "result": result,
                "created_at": ts,
            }),
            prefer="resolution=merge-duplicates,return=minimal",
        )
    else:
        db.execute(
            "INSERT OR REPLACE INTO translations (user_id, source, target_lang, result, created_at) VALUES (?, ?, ?, ?, ?)",
            (_uid(), SHARE_SOURCE, token, result, ts),
        )
    return {"shared": True, "token": token}


def word_folder_share_revoke(folder_id):
    target = str(folder_id)
    removed = 0
    for share in _share_rows():
        if share["folder_id"] != target:
            continue
        if REMOTE:
            _rest("DELETE", "translations", _scoped({
                "source": f"eq.{SHARE_SOURCE}",
                "target_lang": f"eq.{share['token']}",
            }))
        else:
            db.execute(
                "DELETE FROM translations WHERE user_id = ? AND source = ? AND target_lang = ?",
                (_uid(), SHARE_SOURCE, share["token"]),
            )
        removed += 1
    return removed


def shared_word_folder(token):
    share = _share_lookup(token)
    if not share or not share["folder_id"] or not share["owner_id"]:
        return None
    folder = _folder_get_for(
        share["owner_id"], WORD_FOLDER_SOURCE, share["folder_id"], "word_ids"
    )
    if not folder:
        return None
    words = _words_for_owner(share["owner_id"], folder["word_ids"])
    return {
        "name": folder["name"],
        "color": folder["color"],
        "created_at": folder["created_at"],
        "shared_by": share.get("shared_by") or "",
        "count": len(words),
        "words": [
            {
                "lemma": word.get("lemma") or "",
                "surface": word.get("surface") or "",
                "translation": word.get("translation") or "",
                "grammar": word.get("grammar") or "",
            }
            for word in words
            if word.get("lemma")
        ],
    }


def import_shared_word_folder(token):
    share = _share_lookup(token)
    shared = shared_word_folder(token)
    if not share or not shared:
        return None
    if share["owner_id"] == _uid():
        existing = _folder_get_for(
            share["owner_id"], WORD_FOLDER_SOURCE, share["folder_id"], "word_ids"
        )
        return {
            "folder": existing or {
                "id": share["folder_id"],
                "name": shared["name"],
                "color": shared.get("color") or 0,
                "word_ids": [],
                "created_at": shared.get("created_at") or now(),
            },
            "created": 0,
            "updated": 0,
            "skipped": 0,
            "total": shared["count"],
            "already_owned": True,
        }
    folder = word_folder_create(shared["name"], shared.get("color") or 0)
    filed = set()
    for existing_folder in _folder_list(WORD_FOLDER_SOURCE, "word_ids"):
        filed.update(existing_folder["word_ids"])
    created = 0
    updated = 0
    skipped = 0
    kept = 0
    word_ids = []
    for item in shared["words"]:
        lemma = (item.get("lemma") or "").strip()
        if not lemma:
            skipped += 1
            continue
        existing = word_by_lemma(lemma)
        if existing:
            patch = {}
            if item.get("translation") and not (existing.get("translation") or "").strip():
                patch["translation"] = item["translation"]
            if item.get("grammar") and not (existing.get("grammar") or "").strip():
                patch["grammar"] = item["grammar"]
            if patch:
                word_update(existing["id"], **patch)
                updated += 1
            else:
                skipped += 1
            if existing["id"] in filed:
                kept += 1
            else:
                word_ids.append(existing["id"])
        else:
            word = word_create(
                lemma,
                item.get("surface") or lemma,
                item.get("translation") or None,
                item.get("grammar") or None,
            )
            if word:
                word_ids.append(word["id"])
                created += 1
            else:
                skipped += 1
    if word_ids:
        word_folder_assign_many(word_ids, folder["id"])
    else:
        word_folder_delete(folder["id"])
        folder = None
    return {
        "folder": folder,
        "created": created,
        "updated": updated,
        "skipped": skipped,
        "kept": kept,
        "total": len(word_ids),
    }


def ensure_seeded():
    uid = _uid()
    if uid in _seeded:
        return
    with _seed_lock:
        if uid in _seeded:
            return
        try:
            if lesson_total() > 0:
                _seeded.add(uid)
                return
            for title, text in db.SEED_LESSONS:
                lesson_create(title, text, "text")
            for item in seed_data.YOUTUBE_SEED_LESSONS:
                lesson_create(
                    item["title"],
                    item["text"],
                    "youtube",
                    item["youtube_id"],
                    None,
                    item["cues_json"],
                )
            _seeded.add(uid)
        except StoreError:
            raise


def init():
    global REMOTE, REST
    if REMOTE:
        try:
            _fetch("lessons", {"select": "id,user_id", "limit": "1"})
        except StoreError as exc:
            if not ALLOW_LOCAL_FALLBACK:
                raise StoreError(
                    f"Supabase unavailable at {URL}: {exc}. "
                    "Check SUPABASE_URL and SUPABASE_SERVICE_KEY in the deployment "
                    "environment, and make sure supabase/schema.sql has been applied "
                    "(it adds the per-user user_id columns)."
                ) from exc
            print(
                f"Warning: Supabase unavailable ({exc}). "
                f"Falling back to local SQLite at {db.DB_PATH}."
            )
            REMOTE = False
            REST = ""
    if not REMOTE:
        if os.getenv("VERCEL"):
            print(
                "Warning: SUPABASE_URL/SUPABASE_SERVICE_KEY not set. Using ephemeral "
                "SQLite under /tmp; data will not persist across deployments or instances."
            )
        db.init_db()
        ensure_seeded()
