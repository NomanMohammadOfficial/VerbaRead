import json
import os

_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "seed_lessons.json")


def _load():
    with open(_PATH, encoding="utf-8") as fh:
        raw = json.load(fh)
    lessons = []
    for item in raw:
        cues = item.get("cues") or []
        lessons.append(
            {
                "title": item["title"],
                "youtube_id": item["youtube_id"],
                "text": item["text"],
                "cues_json": json.dumps(cues, ensure_ascii=False) if cues else None,
            }
        )
    return lessons


YOUTUBE_SEED_LESSONS = _load()
