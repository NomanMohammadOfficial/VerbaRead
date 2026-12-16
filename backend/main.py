import base64
import json
import os
import time
from functools import partial
from typing import Literal
from urllib.parse import quote

import requests
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

try:
    import edge_tts
except ImportError:
    edge_tts = None

import auth
import srs
import store
import transcripts
from dictionary import lookup as dictionary_lookup
from explain import explain as explain_word
from nlp import analyze, cyrillic_ratio, tokenize
from translate import translate

app = FastAPI(title="RU Reader", version="1.0.0")

PUBLIC_PATHS = {"/api/health", "/api/tts"}


def is_public_request(path, method):
    if path in PUBLIC_PATHS or method == "OPTIONS":
        return True
    parts = [segment for segment in path.split("/") if segment]
    return (
        method == "GET"
        and len(parts) == 3
        and parts[0] == "api"
        and parts[1] == "share"
    )


@app.middleware("http")
async def auth_middleware(request: Request, call_next):
    path = request.url.path
    if not path.startswith("/api/") or is_public_request(path, request.method):
        return await call_next(request)

    if not auth.ENABLED:
        store.set_user_id(store.LOCAL_USER)
        return await call_next(request)

    header = request.headers.get("authorization", "")
    token = header[7:].strip() if header.lower().startswith("bearer ") else ""
    try:
        user = await run_in_threadpool(auth.verify, token)
    except auth.AuthError as exc:
        return JSONResponse({"detail": str(exc)}, status_code=exc.status)

    store.set_user_id(user["id"])
    request.state.user = user
    try:
        await run_in_threadpool(store.ensure_seeded)
    except store.StoreError as exc:
        return JSONResponse({"detail": str(exc)}, status_code=500)
    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

try:
    store.init()
except Exception as exc:
    print(f"Warning: store.init() failed on startup: {exc}")


@app.exception_handler(store.StoreError)
def store_error_handler(request, exc):
    return Response(
        content=json.dumps({"detail": str(exc)}),
        status_code=500,
        media_type="application/json",
    )


class LessonIn(BaseModel):
    title: str | None = None
    text: str | None = None
    source_type: Literal["text", "youtube"] = "text"
    youtube_url: str | None = None
    audio_url: str | None = None
    cues: list[dict] | None = None
    folder_id: str | None = None


class LessonPatch(BaseModel):
    title: str | None = None
    position: int | None = None
    touched: bool = False


class FolderIn(BaseModel):
    name: str
    color: int | None = 0


class FolderPatch(BaseModel):
    name: str | None = None
    color: int | None = None


class FolderAssign(BaseModel):
    folder_id: str | None = None


class ShareIn(BaseModel):
    shared_by: str | None = None


class LookupIn(BaseModel):
    word: str
    lesson_id: int | None = None
    sentence: str | None = None


class WordPatch(BaseModel):
    translation: str | None = None
    grammar: str | None = None
    status: int | None = None


class BulkWordItem(BaseModel):
    word: str
    translation: str | None = None
    grammar: str | None = None


class BulkWordsIn(BaseModel):
    words: list[BulkWordItem]
    folder_id: str | None = None


class GradeIn(BaseModel):
    grade: int


class PhraseIn(BaseModel):
    phrase: str
    lesson_id: int | None = None
    sentence: str | None = None
    save: bool = True


class ExplainIn(BaseModel):
    word: str
    sentence: str | None = None
    translation: str | None = None


def word_payload(w: dict) -> dict:
    return {
        "id": w["id"],
        "lemma": w["lemma"],
        "surface": w.get("surface"),
        "translation": w.get("translation"),
        "grammar": w.get("grammar"),
        "status": w["status"],
        "reps": w["reps"],
        "lapses": w["lapses"],
        "ease": w["ease"],
        "interval_days": w["interval_days"],
        "due_at": w.get("due_at"),
        "due_label": srs.label(w["interval_days"]) if w.get("due_at") else "not studied",
        "created_at": w.get("created_at"),
    }


def lesson_or_404(lesson_id: int) -> dict:
    lesson = store.lesson_get(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found")
    return lesson


def lesson_counts(text: str, vocab: dict[str, dict] | None = None) -> dict:
    vocab = vocab if vocab is not None else store.word_vocab()
    lemmas = {analyze(t["text"])["lemma"] for t in tokenize(text) if t["kind"] == "word"}
    total = len(lemmas)
    known = sum(1 for lemma in lemmas if vocab.get(lemma, {}).get("status", 0) >= 3)
    learning = sum(1 for lemma in lemmas if vocab.get(lemma, {}).get("status", 0) in (1, 2))
    return {"uniqueWords": total, "knownWords": known, "learningWords": learning, "newWords": max(0, total - known - learning)}


def add_context(word_id: int, lesson_id: int | None, sentence: str | None):
    sentence = (sentence or "").strip()
    if not sentence:
        return
    if not store.context_exists(word_id, sentence):
        store.context_add(word_id, lesson_id, sentence)


@app.get("/api/health")
def health():
    return {"ok": True, "db": store.target(), "store": store.backend()}


@app.get("/api/me")
def me(request: Request):
    user = getattr(request.state, "user", None) or {
        "id": store.current_user_id(),
        "email": None,
    }
    return {"id": user["id"], "email": user.get("email"), "auth": auth.ENABLED}


@app.get("/api/lessons")
def list_lessons():
    vocab = store.word_vocab()
    lessons = store.lesson_list()
    result = []
    for lesson in lessons:
        stats = lesson_counts(lesson["text"], vocab)
        result.append(
            {
                "id": lesson["id"],
                "title": lesson["title"],
                "source_type": lesson["source_type"],
                "youtube_id": lesson["youtube_id"],
                "audio_url": lesson["audio_url"],
                "created_at": lesson["created_at"],
                "last_opened_at": lesson["last_opened_at"],
                "position": lesson["position"],
                "has_cues": bool(lesson["cues_json"]),
                "excerpt": lesson["text"][:180],
                **stats,
            }
        )
    return result


@app.post("/api/lessons", status_code=201)
def create_lesson(body: LessonIn):
    text = (body.text or "").strip()
    video = None
    cues = body.cues
    source_type = body.source_type

    if source_type == "youtube" or body.youtube_url:
        source_type = "youtube"
        video = transcripts.video_id(body.youtube_url or "") or transcripts.video_id(text)
        if not video:
            raise HTTPException(status_code=400, detail="Could not find a YouTube video id in that URL")
        if not cues and not text:
            fetched = transcripts.fetch(video)
            cues = fetched.get("cues") or []
            if cues:
                text = " ".join(cue["text"] for cue in cues)
        if cues and not text:
            text = " ".join(cue["text"] for cue in cues)
        # A YouTube lesson with no transcript is still allowed: the video can be
        # added and the user can rename it (or add text) later.
    if not text and source_type != "youtube":
        raise HTTPException(status_code=422, detail="Lesson text is empty")
    if text and cyrillic_ratio(text) < 0.35:
        raise HTTPException(status_code=422, detail="This does not look like Russian text")

    title = (body.title or "").strip()
    if not title:
        if source_type == "youtube":
            title = transcripts.video_title(video) or (f"YouTube {video}" if video else "YouTube lesson")
        else:
            title = text[:48] + ("…" if len(text) > 48 else "")
    cues_json = json.dumps(cues, ensure_ascii=False) if cues else None
    lesson = store.lesson_create(title, text, source_type, video, body.audio_url, cues_json)
    if body.folder_id:
        store.folder_assign(lesson["id"], body.folder_id)
    return {"id": lesson["id"], "title": title, "source_type": source_type, "youtube_id": video, "cues": len(cues or [])}


@app.get("/api/lessons/{lesson_id}")
def get_lesson(lesson_id: int):
    lesson = lesson_or_404(lesson_id)
    lesson["cues"] = json.loads(lesson["cues_json"]) if lesson["cues_json"] else []
    lesson.pop("cues_json", None)
    return lesson


@app.patch("/api/lessons/{lesson_id}")
def patch_lesson(lesson_id: int, body: LessonPatch):
    lesson_or_404(lesson_id)
    fields = {}
    if body.title is not None:
        fields["title"] = body.title.strip() or "Untitled"
    if body.position is not None:
        fields["position"] = max(0, body.position)
    if body.touched:
        fields["last_opened_at"] = store.now()
    if fields:
        store.lesson_update(lesson_id, **fields)
    return get_lesson(lesson_id)


@app.delete("/api/lessons/{lesson_id}")
def delete_lesson(lesson_id: int):
    lesson_or_404(lesson_id)
    store.lesson_delete(lesson_id)
    return {"ok": True}


@app.get("/api/folders")
def list_folders():
    return store.folder_list()


@app.post("/api/folders", status_code=201)
def create_folder(body: FolderIn):
    name = (body.name or "").strip()
    if not name:
        raise HTTPException(status_code=422, detail="Folder name is empty")
    color = max(0, min(5, int(body.color or 0)))
    return store.folder_create(name, color)


@app.patch("/api/folders/{folder_id}")
def update_folder(folder_id: str, body: FolderPatch):
    folder = store.folder_get(folder_id)
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    fields = {}
    if body.name is not None:
        name = body.name.strip()
        if not name:
            raise HTTPException(status_code=422, detail="Folder name is empty")
        fields["name"] = name
    if body.color is not None:
        fields["color"] = max(0, min(5, int(body.color)))
    updated = store.folder_update(folder_id, **fields)
    return updated or folder


@app.delete("/api/folders/{folder_id}")
def delete_folder(folder_id: str):
    if not store.folder_get(folder_id):
        raise HTTPException(status_code=404, detail="Folder not found")
    store.folder_delete(folder_id)
    return {"ok": True}


@app.patch("/api/lessons/{lesson_id}/folder")
def assign_lesson_folder(lesson_id: int, body: FolderAssign):
    lesson_or_404(lesson_id)
    store.folder_assign(lesson_id, body.folder_id)
    return {"ok": True, "folder_id": body.folder_id}


@app.get("/api/word-folders")
def list_word_folders():
    folders = store.word_folder_list()
    shares = store.word_folder_share_map()
    for folder in folders:
        token = shares.get(folder["id"])
        if token:
            folder["share_token"] = token
    return folders


@app.post("/api/word-folders", status_code=201)
def create_word_folder(body: FolderIn):
    name = (body.name or "").strip()
    if not name:
        raise HTTPException(status_code=422, detail="Folder name is empty")
    color = max(0, min(5, int(body.color or 0)))
    return store.word_folder_create(name, color)


@app.patch("/api/word-folders/{folder_id}")
def update_word_folder(folder_id: str, body: FolderPatch):
    folder = store.word_folder_get(folder_id)
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    fields = {}
    if body.name is not None:
        name = body.name.strip()
        if not name:
            raise HTTPException(status_code=422, detail="Folder name is empty")
        fields["name"] = name
    if body.color is not None:
        fields["color"] = max(0, min(5, int(body.color)))
    updated = store.word_folder_update(folder_id, **fields)
    return updated or folder


@app.delete("/api/word-folders/{folder_id}")
def delete_word_folder(folder_id: str, delete_words: bool = False):
    folder = store.word_folder_get(folder_id)
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    removed = 0
    if delete_words:
        for word_id in folder.get("word_ids") or []:
            store.word_delete(int(word_id))
            removed += 1
    store.word_folder_delete(folder_id)
    return {"ok": True, "deleted_words": removed}


@app.get("/api/word-folders/{folder_id}/share")
def get_word_folder_share(folder_id: str):
    if not store.word_folder_get(folder_id):
        raise HTTPException(status_code=404, detail="Folder not found")
    return store.word_folder_share_info(folder_id)


@app.post("/api/word-folders/{folder_id}/share", status_code=201)
def create_word_folder_share(folder_id: str, body: ShareIn | None = None):
    if not store.word_folder_get(folder_id):
        raise HTTPException(status_code=404, detail="Folder not found")
    share = store.word_folder_share_create(folder_id, body.shared_by if body else None)
    if not share:
        raise HTTPException(status_code=404, detail="Folder not found")
    return share


@app.delete("/api/word-folders/{folder_id}/share")
def delete_word_folder_share(folder_id: str):
    if not store.word_folder_get(folder_id):
        raise HTTPException(status_code=404, detail="Folder not found")
    store.word_folder_share_revoke(folder_id)
    return {"ok": True}


@app.get("/api/share/{token}")
def shared_word_folder(token: str):
    data = store.shared_word_folder(token)
    if not data:
        raise HTTPException(status_code=404, detail="This shared folder is no longer available")
    return data


@app.post("/api/share/{token}/import", status_code=201)
def import_shared_word_folder(token: str):
    result = store.import_shared_word_folder(token)
    if not result:
        raise HTTPException(status_code=404, detail="This shared folder is no longer available")
    return result


@app.patch("/api/words/{word_id}/folder")
def assign_word_folder(word_id: int, body: FolderAssign):
    if not store.word_by_id(word_id):
        raise HTTPException(status_code=404, detail="Word not found")
    store.word_folder_assign(word_id, body.folder_id)
    return {"ok": True, "folder_id": body.folder_id}


@app.get("/api/lessons/{lesson_id}/reader")
def reader(lesson_id: int):
    lesson = lesson_or_404(lesson_id)
    vocab = store.word_table()
    tokens = []
    for token in tokenize(lesson["text"]):
        if token["kind"] == "word":
            info = analyze(token["text"])
            word = vocab.get(info["lemma"])
            token.update(
                {
                    "lemma": info["lemma"],
                    "pos": info["pos"],
                    "grammar": info["grammar"],
                    "word_id": word["id"] if word else None,
                    "status": word["status"] if word else 0,
                    "translation": word["translation"] if word else None,
                }
            )
        tokens.append(token)
    lesson["cues"] = json.loads(lesson["cues_json"]) if lesson["cues_json"] else []
    lesson.pop("cues_json", None)
    stats = lesson_counts(lesson["text"], vocab)
    return {"lesson": lesson, "tokens": tokens, "stats": stats}


@app.post("/api/lookup")
def lookup(body: LookupIn):
    surface = body.word.strip()
    if not surface:
        raise HTTPException(status_code=422, detail="Word is empty")
    info = analyze(surface)
    lemma = info["lemma"]
    word = store.word_by_lemma(lemma)
    is_new = False
    if not word:
        is_new = True
        translation = translate(lemma)["translation"] or None
        word = store.word_create(lemma, surface, translation, info["grammar"])
    elif not word.get("translation"):
        translation = translate(lemma)["translation"]
        if translation:
            store.word_update(word["id"], translation=translation)
            word = store.word_by_id(word["id"])
    add_context(word["id"], body.lesson_id, body.sentence)
    contexts = store.context_recent(word["id"], 3)
    payload = word_payload(word)
    payload.update(
        {
            "surface": surface,
            "pos": info["pos"],
            "tags": info["tags"],
            "is_new": is_new,
            "contexts": contexts,
        }
    )
    return payload


@app.get("/api/dictionary")
def dictionary(word: str, cache: bool = True):
    return dictionary_lookup(word, use_cache=cache)


@app.post("/api/explain")
def explain(body: ExplainIn):
    return explain_word(body.word, body.sentence or "", body.translation or "")


@app.post("/api/phrase")
def phrase(body: PhraseIn):
    text = (body.phrase or "").strip()
    if not text:
        raise HTTPException(status_code=422, detail="Phrase is empty")
    parts = [t for t in tokenize(text) if t["kind"] == "word"]
    if not parts:
        raise HTTPException(status_code=422, detail="Phrase has no Russian words")
    vocab = store.word_vocab()
    words = []
    for part in parts:
        info = analyze(part["text"])
        known = vocab.get(info["lemma"])
        words.append(
            {
                "text": part["text"],
                "lemma": info["lemma"],
                "pos": info["pos"],
                "grammar": info["grammar"],
                "status": known["status"] if known else 0,
                "word_id": known["id"] if known else None,
            }
        )
    translation = translate(text)["translation"] or ""
    word = store.word_by_lemma(text)
    is_new = False
    if body.save:
        if not word:
            is_new = True
            word = store.word_create(text, text, translation or None, None)
        elif not word.get("translation") and translation:
            store.word_update(word["id"], translation=translation)
            word = store.word_by_id(word["id"])
        add_context(word["id"], body.lesson_id, body.sentence)
    return {
        "phrase": text,
        "translation": translation,
        "lemma": text,
        "words": words,
        "word": word_payload(word) if word else None,
        "is_new": is_new,
    }


@app.get("/api/words")
def list_words(
    status: int | None = None,
    q: str | None = None,
    due: bool = False,
    limit: int = 500,
):
    limit = max(1, min(2000, int(limit)))
    due_ts = store.now() if due else None
    words = store.word_query(status=status, q=q, due=due_ts, limit=limit)
    counts = store.context_counts([word["id"] for word in words])
    for word in words:
        word["due_label"] = srs.label(word["interval_days"]) if word.get("due_at") else "new"
        word["context_count"] = counts.get(word["id"], 0)
    return words


@app.post("/api/words/bulk", status_code=201)
def bulk_add_words(body: BulkWordsIn):
    entries = body.words or []
    if not entries:
        raise HTTPException(status_code=422, detail="No words to add")
    if len(entries) > 500:
        raise HTTPException(status_code=422, detail="Add at most 500 words at a time")

    created = 0
    updated = 0
    skipped = 0
    seen = set()
    results = []

    for item in entries:
        surface = (item.word or "").strip()
        if not surface:
            skipped += 1
            continue
        info = analyze(surface)
        lemma = (info.get("lemma") or surface).strip()
        key = lemma.lower()
        if not lemma or key in seen:
            skipped += 1
            continue
        seen.add(key)

        translation = (item.translation or "").strip() or None
        grammar = (item.grammar or "").strip() or info.get("grammar") or None
        word = store.word_by_lemma(lemma)

        if word:
            patch = {}
            if translation and not (word.get("translation") or "").strip():
                patch["translation"] = translation
            if grammar and not (word.get("grammar") or "").strip():
                patch["grammar"] = grammar
            if patch:
                store.word_update(word["id"], **patch)
                updated += 1
            else:
                skipped += 1
            word_id = word["id"]
        else:
            word = store.word_create(lemma, surface, translation, grammar)
            word_id = word["id"]
            created += 1

        if body.folder_id:
            store.word_folder_assign(word_id, body.folder_id)
        results.append({"id": word_id, "lemma": lemma, "translation": translation})

    return {
        "created": created,
        "updated": updated,
        "skipped": skipped,
        "words": results,
    }


@app.get("/api/words/{word_id}")
def get_word(word_id: int):
    word = store.word_by_id(word_id)
    if not word:
        raise HTTPException(status_code=404, detail="Word not found")
    word["contexts"] = store.context_titles(word_id, 8)
    word["due_label"] = srs.label(word["interval_days"]) if word.get("due_at") else "new"
    return word_payload(word) | {"contexts": word["contexts"]}


@app.patch("/api/words/{word_id}")
def patch_word(word_id: int, body: WordPatch):
    word = store.word_by_id(word_id)
    if not word:
        raise HTTPException(status_code=404, detail="Word not found")
    fields = {}
    if body.translation is not None:
        fields["translation"] = body.translation.strip()
    if body.grammar is not None:
        fields["grammar"] = body.grammar.strip()
    if body.status is not None:
        fields["status"] = max(0, min(4, body.status))
    if fields:
        store.word_update(word_id, **fields)
    return get_word(word_id)


@app.delete("/api/words/{word_id}")
def delete_word(word_id: int):
    if not store.word_by_id(word_id):
        raise HTTPException(status_code=404, detail="Word not found")
    store.word_delete(word_id)
    return {"ok": True}


@app.get("/api/practice/due")
def practice_due(
    limit: int = 20,
    folder_id: str | None = None,
    status: int | None = None,
    scope: Literal["due", "all"] = "due",
):
    limit = max(1, min(200, int(limit)))
    word_ids = None
    if folder_id:
        folder = store.word_folder_get(folder_id)
        if not folder:
            raise HTTPException(status_code=404, detail="Folder not found")
        word_ids = folder.get("word_ids") or []
    if status is not None:
        status = max(0, min(4, int(status)))
    words = store.word_due(
        word_ids=word_ids,
        status=status,
        limit=limit,
        only_due=scope != "all",
    )
    latest = store.context_latest_many([word["id"] for word in words])
    ts = store.now()
    for word in words:
        word["context"] = latest.get(word["id"])
        word["options"] = {
            str(grade): srs.label(srs.schedule(word, grade, ts)["interval_days"])
            for grade in (1, 2, 3, 4)
        }
    return {"due": len(words), "words": words}


@app.post("/api/practice/{word_id}")
def practice_grade(word_id: int, body: GradeIn):
    word = store.word_by_id(word_id)
    if not word:
        raise HTTPException(status_code=404, detail="Word not found")
    grade = max(1, min(4, body.grade))
    ts = store.now()
    plan = srs.schedule(word, grade, ts)
    store.word_update(
        word_id,
        ease=plan["ease"],
        interval_days=plan["interval_days"],
        reps=plan["reps"],
        lapses=plan["lapses"],
        due_at=plan["due_at"],
        status=plan["status"],
        last_reviewed_at=plan["last_reviewed_at"],
    )
    store.review_add(word_id, grade, float(word["interval_days"] or 0), plan["interval_days"], ts)
    updated = store.word_by_id(word_id)
    return {
        "word": word_payload(updated),
        "next_due": srs.label(plan["interval_days"]),
        "status": plan["status"],
    }


@app.get("/api/stats")
def stats():
    now_ts = int(time.time())
    today = now_ts - (now_ts % 86400)
    year_start = today - 364 * 86400
    week_start = today - 6 * 86400

    words = store.word_snapshot()
    lessons = store.lesson_activity()
    events = store.review_events_since(year_start)
    reviews_total = store.review_count()

    by_status = {str(i): 0 for i in range(5)}
    due = 0
    overdue = 0
    lapses = 0
    ease_sum = 0.0
    ease_n = 0
    interval_sum = 0.0
    maturity = {"new": 0, "learning": 0, "young": 0, "mature": 0}
    added_counts = {}
    forecast = [0] * 14

    for word in words:
        status = int(word.get("status") or 0)
        by_status[str(status)] = by_status.get(str(status), 0) + 1
        reps = int(word.get("reps") or 0)
        interval = float(word.get("interval_days") or 0)
        due_at = word.get("due_at")
        lapses += int(word.get("lapses") or 0)
        interval_sum += interval
        if reps > 0:
            ease_sum += float(word.get("ease") or 2.5)
            ease_n += 1
        if reps == 0:
            maturity["new"] += 1
        elif interval < 1:
            maturity["learning"] += 1
        elif interval < 21:
            maturity["young"] += 1
        else:
            maturity["mature"] += 1
        if due_at is None or int(due_at) <= now_ts:
            due += 1
        if due_at is not None and int(due_at) < today:
            overdue += 1
        if due_at is None or int(due_at) < today + 86400:
            forecast[0] += 1
        else:
            offset = (int(due_at) - today) // 86400
            if 0 <= offset < 14:
                forecast[int(offset)] += 1
        created = word.get("created_at")
        if created:
            day = int(created) - (int(created) % 86400)
            if day >= year_start:
                added_counts[day] = added_counts.get(day, 0) + 1

    review_counts = {}
    grade_counts = {str(grade): 0 for grade in range(1, 5)}
    for event in events:
        ts = int(event.get("reviewed_at") or 0)
        day = ts - (ts % 86400)
        if day < year_start:
            continue
        bucket = review_counts.get(day)
        if bucket is None:
            bucket = {"count": 0, "1": 0, "2": 0, "3": 0, "4": 0}
            review_counts[day] = bucket
        bucket["count"] += 1
        grade = max(1, min(4, int(event.get("grade") or 1)))
        bucket[str(grade)] += 1
        grade_counts[str(grade)] += 1

    last_year = sum(bucket["count"] for bucket in review_counts.values())
    passed = grade_counts["3"] + grade_counts["4"]
    failed = grade_counts["1"] + grade_counts["2"]
    retention = round(passed / last_year * 100, 1) if last_year else 0.0

    active_days = set(review_counts)
    cursor = today if today in active_days else today - 86400
    current_streak = 0
    while cursor in active_days:
        current_streak += 1
        cursor -= 86400

    longest_streak = 0
    run = 0
    previous = None
    for day in sorted(active_days):
        if previous is not None and day - previous == 86400:
            run += 1
        else:
            run = 1
        longest_streak = max(longest_streak, run)
        previous = day

    activity_reviews = []
    activity_added = []
    for offset in range(364, -1, -1):
        day = today - offset * 86400
        activity_reviews.append({"day": day, "count": review_counts.get(day, {}).get("count", 0)})
        activity_added.append({"day": day, "count": added_counts.get(day, 0)})

    recent = []
    last_7 = 0
    last_30 = 0
    for offset in range(29, -1, -1):
        day = today - offset * 86400
        bucket = review_counts.get(day, {})
        count = bucket.get("count", 0)
        last_30 += count
        if offset <= 6:
            last_7 += count
        recent.append({
            "day": day,
            "count": count,
            "again": bucket.get("1", 0),
            "hard": bucket.get("2", 0),
            "good": bucket.get("3", 0),
            "easy": bucket.get("4", 0),
        })

    reviews_by_day = [{"day": item["day"], "count": item["count"]} for item in recent[-7:]]

    opened_week = sum(1 for lesson in lessons if int(lesson.get("last_opened_at") or 0) >= week_start)
    created_week = sum(1 for lesson in lessons if int(lesson.get("created_at") or 0) >= week_start)
    sources = {}
    for lesson in lessons:
        source = lesson.get("source_type") or "text"
        sources[source] = sources.get(source, 0) + 1
    opened_recent = sorted(
        [lesson for lesson in lessons if lesson.get("last_opened_at")],
        key=lambda lesson: int(lesson.get("last_opened_at") or 0),
        reverse=True,
    )[:5]

    return {
        "generatedAt": now_ts,
        "totalWords": sum(by_status.values()),
        "byStatus": by_status,
        "due": due,
        "lessons": len(lessons),
        "reviewedToday": review_counts.get(today, {}).get("count", 0),
        "reviewsByDay": reviews_by_day,
        "streakDays": current_streak,
        "reviews": {
            "total": reviews_total,
            "lastYear": last_year,
            "today": review_counts.get(today, {}).get("count", 0),
            "yesterday": review_counts.get(today - 86400, {}).get("count", 0),
            "last7": last_7,
            "last30": last_30,
            "passed": passed,
            "failed": failed,
            "retention": retention,
            "grades": grade_counts,
            "currentStreak": current_streak,
            "longestStreak": longest_streak,
            "activeDays": len(active_days),
            "averagePerActiveDay": round(last_year / len(active_days), 1) if active_days else 0,
            "recent": recent,
        },
        "forecast": [
            {"day": today + index * 86400, "count": forecast[index]}
            for index in range(14)
        ],
        "overdue": overdue,
        "maturity": maturity,
        "ease": {"average": round(ease_sum / ease_n, 2) if ease_n else 0, "reviewed": ease_n},
        "intervals": {"average": round(interval_sum / len(words), 1) if words else 0},
        "lapses": lapses,
        "activity": {"reviews": activity_reviews, "added": activity_added},
        "added": {
            "thisWeek": sum(added_counts.get(today - offset * 86400, 0) for offset in range(7)),
            "last30": sum(added_counts.get(today - offset * 86400, 0) for offset in range(30)),
        },
        "reading": {
            "total": len(lessons),
            "createdThisWeek": created_week,
            "openedThisWeek": opened_week,
            "sources": sources,
            "recent": [
                {
                    "id": lesson.get("id"),
                    "title": lesson.get("title") or "Untitled",
                    "source_type": lesson.get("source_type") or "text",
                    "last_opened_at": int(lesson.get("last_opened_at") or 0),
                }
                for lesson in opened_recent
            ],
        },
    }


@app.get("/api/translate")
def translate_endpoint(text: str, target: str = "en"):
    return translate(text, target=target)


OCR_SPACE_URL = "https://api.ocr.space/parse/image"
OCR_MAX_BYTES = 5 * 1024 * 1024


@app.post("/api/ocr")
async def ocr_image(request: Request, language: str = "rus"):
    data = await request.body()
    if not data:
        raise HTTPException(status_code=422, detail="Upload an image to scan")
    if len(data) > OCR_MAX_BYTES:
        raise HTTPException(status_code=413, detail="Image is too large (max 5 MB)")

    content_type = (request.headers.get("content-type") or "").split(";")[0].strip()
    if content_type and not content_type.startswith("image/"):
        raise HTTPException(status_code=415, detail="Only image uploads are supported")
    filename = request.query_params.get("filename") or "upload.jpg"
    api_key = (os.getenv("OCR_SPACE_API_KEY") or "helloworld").strip()

    payload = {
        "apikey": api_key,
        "language": language or "rus",
        "isOverlayRequired": "false",
        "OCREngine": "2",
        "scale": "true",
        "detectOrientation": "true",
    }
    call = partial(
        requests.post,
        OCR_SPACE_URL,
        files={"file": (filename, data, content_type or "image/jpeg")},
        data=payload,
        timeout=60,
    )
    try:
        response = await run_in_threadpool(call)
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail=f"OCR service unreachable: {exc}")

    try:
        result = response.json()
    except ValueError:
        raise HTTPException(status_code=502, detail="OCR service returned an invalid response")

    errors = result.get("ErrorMessage")
    if result.get("IsErroredOnProcessing") or errors:
        if isinstance(errors, list):
            message = "; ".join(str(item) for item in errors if item)
        else:
            message = str(errors or "")
        raise HTTPException(status_code=502, detail=(message or "OCR failed")[:300])

    parsed = result.get("ParsedResults") or []
    text = "\n".join((item.get("ParsedText") or "") for item in parsed).strip()
    if not text:
        raise HTTPException(status_code=422, detail="No readable text found in that image")

    return {"text": text, "language": payload["language"], "provider": "ocr.space"}


@app.get("/api/tts")
async def text_to_speech(text: str, voice: str = "ru-RU-SvetlanaNeural"):
    cleaned = (text or "").strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="Text required")

    cleaned = cleaned[:500]

    # 1. Try Microsoft Edge Neural TTS (Natural human voice)
    if edge_tts is not None:
        try:
            communicate = edge_tts.Communicate(cleaned, voice)
            chunks = []
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    chunks.append(chunk["data"])
            if chunks:
                return Response(
                    content=b"".join(chunks),
                    media_type="audio/mpeg",
                    headers={"Cache-Control": "public, max-age=86400"},
                )
        except Exception:
            pass

    # 2. Fallback to Google Translate TTS
    try:
        url = f"https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=ru&q={quote(cleaned)}"
        headers = {"User-Agent": "Mozilla/5.0"}
        res = requests.get(url, headers=headers, timeout=8)
        if res.status_code == 200 and res.content:
            return Response(
                content=res.content,
                media_type="audio/mpeg",
                headers={"Cache-Control": "public, max-age=86400"},
            )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"TTS service unavailable: {exc}")

    raise HTTPException(status_code=500, detail="Could not generate TTS audio")


@app.get("/api/tts/timeline")
async def text_to_speech_timeline(text: str, voice: str = "ru-RU-SvetlanaNeural"):
    cleaned = (text or "").strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="Text required")
    if edge_tts is None:
        raise HTTPException(status_code=503, detail="Timed speech is unavailable")

    cleaned = cleaned[:600]

    try:
        communicate = edge_tts.Communicate(cleaned, voice)
        audio = []
        boundaries = []
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                audio.append(chunk["data"])
            elif chunk["type"] == "SentenceBoundary":
                boundaries.append(
                    {
                        "text": chunk.get("text") or "",
                        "offset": round((chunk.get("offset") or 0) / 10_000_000, 3),
                        "duration": round((chunk.get("duration") or 0) / 10_000_000, 3),
                    }
                )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"TTS service unavailable: {exc}") from exc

    if not audio:
        raise HTTPException(status_code=502, detail="TTS service returned no audio")

    return {
        "media_type": "audio/mpeg",
        "audio": base64.b64encode(b"".join(audio)).decode("ascii"),
        "boundaries": boundaries,
    }


@app.get("/api/youtube")
def youtube(url: str):
    found = transcripts.video_id(url)
    if not found:
        raise HTTPException(status_code=400, detail="Not a YouTube URL")
    result = transcripts.fetch(found)
    result["title"] = transcripts.video_title(found)
    return result


@app.get("/api/export/anki")
def export_anki():
    words = store.word_all()
    latest = store.context_latest_many([word["id"] for word in words])
    lines = [
        "#separator:tab",
        "#html:true",
        "#columns:Word\tTranslation\tContext\tGrammar\tStatus",
    ]
    for word in words:
        sentence = latest.get(word["id"]) or ""
        lines.append(
            "\t".join(
                [
                    word["lemma"],
                    (word.get("translation") or "").replace("\t", " ").replace("\n", " "),
                    sentence.replace("\t", " ").replace("\n", " "),
                    (word.get("grammar") or "").replace("\t", " "),
                    str(word["status"]),
                ]
            )
        )
    return Response(
        content="\n".join(lines),
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="russian-words.tsv"'},
    )


DIST = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "dist")
if not os.path.isdir(DIST):
    DIST = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend", "dist")
if os.path.isdir(DIST):
    assets = os.path.join(DIST, "assets")
    if os.path.isdir(assets):
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        candidate = os.path.join(DIST, path)
        if path and os.path.isfile(candidate):
            return FileResponse(candidate)
        return FileResponse(os.path.join(DIST, "index.html"))
