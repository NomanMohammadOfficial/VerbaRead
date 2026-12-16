import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

import requests

VIDEO_PATTERNS = [
    r"(?:youtube\.com/watch\?(?:.*&)?v=)([A-Za-z0-9_-]{11})",
    r"(?:youtu\.be/)([A-Za-z0-9_-]{11})",
    r"(?:youtube\.com/embed/)([A-Za-z0-9_-]{11})",
    r"(?:youtube\.com/shorts/)([A-Za-z0-9_-]{11})",
    r"(?:youtube\.com/live/)([A-Za-z0-9_-]{11})",
]

# Short, user-facing messages. The full provider error is often a wall of text
# about IP bans, which is useless in a toast.
HINTS = {
    "blocked": "YouTube blocked the transcript request from the server. Paste the transcript below, or configure YOUTUBE_PROXY / YOUTUBE_COOKIES_FILE.",
    "no_transcript": "This video has no captions available. Paste the transcript below.",
    "not_installed": "Transcript support is not installed on the server.",
    "error": "Could not fetch the transcript. Paste the text below instead.",
}


class FetchError(Exception):
    def __init__(self, code: str, detail: str = ""):
        super().__init__(detail or HINTS.get(code, HINTS["error"]))
        self.code = code
        self.detail = detail


def video_id(url: str) -> str | None:
    for pattern in VIDEO_PATTERNS:
        match = re.search(pattern, url or "")
        if match:
            return match.group(1)
    if re.fullmatch(r"[A-Za-z0-9_-]{11}", (url or "").strip()):
        return url.strip()
    return None


def video_title(video: str) -> str | None:
    """Fetch a video's title from YouTube's public oEmbed endpoint.

    oEmbed is not subject to the caption anti-bot checks, so it works from
    cloud hosts even when transcript fetching is blocked.
    """
    vid = video_id(video) or video
    try:
        response = requests.get(
            "https://www.youtube.com/oembed",
            params={"url": f"https://www.youtube.com/watch?v={vid}", "format": "json"},
            timeout=10,
        )
        if response.ok:
            title = (response.json().get("title") or "").strip()
            return title or None
    except Exception:
        return None
    return None


def _snips(payload) -> list[dict]:
    if hasattr(payload, "snippets"):
        items = payload.snippets
    elif hasattr(payload, "to_raw_data"):
        items = payload.to_raw_data()
    else:
        items = list(payload)
    cues = []
    for item in items:
        if isinstance(item, dict):
            start, duration, text = item.get("start"), item.get("duration"), item.get("text")
        else:
            start = getattr(item, "start", None)
            duration = getattr(item, "duration", None)
            text = getattr(item, "text", None)
        text = (text or "").replace("\n", " ").strip()
        if not text:
            continue
        start = float(start or 0)
        duration = float(duration or 0)
        cues.append({"start": round(start, 3), "duration": round(duration, 3), "text": text})
    return cues


def _proxy_url() -> str:
    return (os.getenv("YOUTUBE_PROXY") or os.getenv("YOUTUBE_PROXY_URL") or "").strip()


def _proxy_config():
    url = _proxy_url()
    if not url:
        return None
    try:
        from youtube_transcript_api.proxies import GenericProxyConfig
    except Exception:
        return None
    try:
        return GenericProxyConfig(http_url=url, https_url=url)
    except Exception:
        return None


def _classify(exc: Exception) -> str:
    name = type(exc).__name__.lower()
    if any(k in name for k in ("requestblocked", "ipblocked", "toomanyrequests", "blocked")):
        return "blocked"
    if name in ("notranscriptfound", "transcriptsdisabled", "novideoidfound", "video unavailable") or "no transcript" in str(exc).lower():
        return "no_transcript"
    if isinstance(exc, ImportError):
        return "not_installed"
    return "error"


def _pick_transcript(transcripts):
    candidates = list(transcripts)
    if not candidates:
        return None

    def score(t):
        code = (getattr(t, "language_code", "") or "").lower()
        lang = code.split("-")[0]
        value = 0
        if lang == "ru":
            value += 100
        elif lang == "en":
            value += 50
        if getattr(t, "is_generated", False):
            value -= 5
        return -value

    candidates.sort(key=score)
    return candidates[0]


def _fetch_library(vid: str) -> tuple[list[dict], str]:
    try:
        from youtube_transcript_api import YouTubeTranscriptApi
    except ImportError as exc:
        raise FetchError("not_installed", str(exc)) from exc

    try:
        proxy = _proxy_config()
        if proxy is not None:
            api = YouTubeTranscriptApi(proxy_config=proxy)
        else:
            api = YouTubeTranscriptApi()
        transcript = _pick_transcript(api.list(vid))
        if transcript is None:
            raise FetchError("no_transcript")
        payload = transcript.fetch()
        cues = _snips(payload)
        if not cues:
            raise FetchError("no_transcript")
        language = getattr(payload, "language_code", None) or getattr(transcript, "language_code", None) or "auto"
        return cues, language
    except FetchError:
        raise
    except Exception as exc:
        raise FetchError(_classify(exc), str(exc)) from exc


def _parse_timestamp(value: str) -> float:
    value = value.strip().replace(",", ".")
    parts = value.split(":")
    try:
        if len(parts) == 3:
            return int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2])
        if len(parts) == 2:
            return int(parts[0]) * 60 + float(parts[1])
        return float(parts[0])
    except (ValueError, IndexError):
        return 0.0


_TAG_RE = re.compile(r"<[^>]+>")
_WS_RE = re.compile(r"\s+")


def _cues_from_vtt(text: str) -> list[dict]:
    cues: list[dict] = []
    for block in re.split(r"\n\s*\n", text.replace("\r\n", "\n")):
        block = block.strip("\n")
        if not block:
            continue
        lines = block.split("\n")
        if lines and (lines[0].startswith("WEBVTT") or lines[0].startswith(("NOTE", "STYLE", "REGION"))):
            continue
        timing_index = next((i for i, line in enumerate(lines) if "-->" in line), None)
        if timing_index is None:
            continue
        before, _, after = lines[timing_index].partition("-->")
        start = _parse_timestamp(before.strip().split(" ")[0])
        end = _parse_timestamp(after.strip().split(" ")[0])
        text_lines = lines[timing_index + 1 :]
        joined = _WS_RE.sub(" ", _TAG_RE.sub("", " ".join(text_lines))).strip()
        if not joined:
            continue
        cues.append({"start": round(start, 3), "duration": round(max(0.0, end - start), 3), "text": joined})

    # Auto-generated captions repeat the same line across many cues; collapse them.
    merged: list[dict] = []
    for cue in cues:
        if merged and merged[-1]["text"] == cue["text"]:
            merged[-1]["duration"] = round(cue["start"] + cue["duration"] - merged[-1]["start"], 3)
            continue
        merged.append(cue)
    return merged


def _fetch_socialfetch(vid: str) -> tuple[list[dict], str]:
    """Optional fallback for cloud-hosted deployments, which YouTube blocks.

    Uses the Social Fetch transcript API when SOCIALFETCH_API_KEY is set. The
    free tier is 100 credits (~20 transcripts); a lookup that finds nothing is
    not charged. https://www.socialfetch.dev/platforms/youtube/videos-transcript
    """
    key = (os.getenv("SOCIALFETCH_API_KEY") or "").strip()
    if not key:
        raise FetchError("not_installed", "SOCIALFETCH_API_KEY not set")

    endpoint = "https://api.socialfetch.dev/v1/youtube/videos/transcript"
    video_url = f"https://www.youtube.com/watch?v={vid}"

    def call(params: dict) -> dict:
        try:
            response = requests.get(
                endpoint,
                params=params,
                headers={"x-api-key": key},
                timeout=60,
            )
        except requests.RequestException as exc:
            raise FetchError("error", str(exc)) from exc
        if response.status_code in (401, 403):
            raise FetchError("error", "Social Fetch rejected the API key")
        if response.status_code == 429:
            raise FetchError("blocked", "Social Fetch rate limit reached")
        if response.status_code >= 400:
            raise FetchError("error", f"Social Fetch HTTP {response.status_code}")
        try:
            return response.json()
        except ValueError as exc:
            raise FetchError("error", "Social Fetch returned invalid JSON") from exc

    for params in ({"url": video_url, "language": "ru"}, {"url": video_url}):
        data = call(params).get("data") or {}
        transcript = data.get("transcript") or {}
        cues = []
        for segment in transcript.get("segments") or []:
            text = (segment.get("text") or "").strip()
            if not text:
                continue
            start = float(segment.get("startMs") or 0) / 1000.0
            end = float(segment.get("endMs") or 0) / 1000.0
            cues.append({"start": round(start, 3), "duration": round(max(0.0, end - start), 3), "text": text})
        if cues:
            return cues, transcript.get("languageCode") or "auto"

    raise FetchError("no_transcript")


def _supadata_cues(data: dict) -> tuple[list[dict], str] | None:
    content = data.get("content")
    if not content:
        return None
    cues = []
    for segment in content:
        text = (segment.get("text") or "").replace("\n", " ").strip()
        if not text:
            continue
        start = float(segment.get("offset") or 0) / 1000.0
        duration = float(segment.get("duration") or 0) / 1000.0
        cues.append({"start": round(start, 3), "duration": round(duration, 3), "text": text})
    if not cues:
        return None
    return cues, data.get("lang") or "auto"


def _fetch_supadata(vid: str) -> tuple[list[dict], str]:
    """Optional cloud transcript fallback via Supadata.

    Enabled only when SUPADATA_API_KEY is set. The API returns segments with
    millisecond `offset`/`duration`, or a `jobId` to poll when the transcript is
    not ready synchronously. https://docs.supadata.ai
    """
    key = (os.getenv("SUPADATA_API_KEY") or "").strip()
    if not key:
        raise FetchError("not_installed", "SUPADATA_API_KEY not set")

    base = "https://api.supadata.ai/v1/transcript"
    video_url = f"https://www.youtube.com/watch?v={vid}"
    headers = {"x-api-key": key}

    def call(url: str, params: dict | None = None) -> dict:
        try:
            response = requests.get(url, params=params, headers=headers, timeout=60)
        except requests.RequestException as exc:
            raise FetchError("error", str(exc)) from exc
        if response.status_code in (401, 403):
            raise FetchError("error", "Supadata rejected the API key")
        if response.status_code == 429:
            raise FetchError("blocked", "Supadata rate limit reached")
        if response.status_code == 404:
            raise FetchError("no_transcript")
        if response.status_code >= 400:
            raise FetchError("error", f"Supadata HTTP {response.status_code}")
        try:
            return response.json()
        except ValueError as exc:
            raise FetchError("error", "Supadata returned invalid JSON") from exc

    for params in ({"url": video_url, "lang": "ru"}, {"url": video_url}):
        data = call(base, params)
        parsed = _supadata_cues(data)
        if parsed:
            return parsed

        job_id = data.get("jobId") or data.get("job_id")
        if not job_id:
            continue

        # Async job: poll until it finishes (bounded).
        for _ in range(8):
            time.sleep(2)
            job = call(f"{base}/{job_id}")
            parsed = _supadata_cues(job)
            if parsed:
                return parsed
            status = (job.get("status") or "").lower()
            if status in ("failed", "error", "canceled", "cancelled"):
                break

    raise FetchError("no_transcript")


def _fetch_ytdlp(vid: str) -> tuple[list[dict], str]:
    """Fallback that uses yt-dlp, which rotates player clients and can use
    cookies/proxies. Raises FetchError when it cannot produce cues."""
    try:
        import yt_dlp  # noqa: F401  (availability check only)
    except ImportError as exc:
        raise FetchError("not_installed", "yt-dlp not installed") from exc

    workdir = tempfile.mkdtemp(prefix="verbaread-subs-")
    try:
        cmd = [
            sys.executable,
            "-m",
            "yt_dlp",
            "--skip-download",
            "--write-auto-subs",
            "--write-subs",
            "--sub-langs",
            "ru.*,ru,en.*,en",
            "--sub-format",
            "vtt",
            "--no-warnings",
            "--no-playlist",
            "-o",
            os.path.join(workdir, "%(id)s.%(ext)s"),
            f"https://www.youtube.com/watch?v={vid}",
        ]
        cookies = (os.getenv("YOUTUBE_COOKIES_FILE") or os.getenv("YOUTUBE_COOKIES") or "").strip()
        if cookies and os.path.isfile(cookies):
            cmd[1:1] = ["--cookies", cookies]
        proxy = _proxy_url()
        if proxy:
            cmd[1:1] = ["--proxy", proxy]

        completed = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
        files = [f for f in os.listdir(workdir) if f.endswith(".vtt")]
        if not files:
            stderr = (completed.stderr or "").lower()
            if "sign in to confirm" in stderr or "not a bot" in stderr or "429" in stderr:
                raise FetchError("blocked", completed.stderr.strip()[:400])
            raise FetchError("no_transcript", completed.stderr.strip()[:400])

        def rank(name: str) -> int:
            lowered = name.lower()
            if ".ru" in lowered:
                return 0
            if ".en" in lowered:
                return 1
            return 2

        files.sort(key=rank)
        with open(os.path.join(workdir, files[0]), "r", encoding="utf-8", errors="replace") as handle:
            cues = _cues_from_vtt(handle.read())
        if not cues:
            raise FetchError("no_transcript")
        language = "ru" if ".ru" in files[0].lower() else ("en" if ".en" in files[0].lower() else "auto")
        return cues, language
    except FetchError:
        raise
    except subprocess.TimeoutExpired as exc:
        raise FetchError("blocked", "yt-dlp timed out") from exc
    except Exception as exc:
        raise FetchError("error", str(exc)) from exc
    finally:
        shutil.rmtree(workdir, ignore_errors=True)


def fetch(video: str) -> dict:
    vid = video_id(video) or video
    first_error: FetchError | None = None
    # A certain "no captions" answer is more useful than "blocked"; keep the
    # most informative error if every strategy fails.
    priority = {"no_transcript": 3, "blocked": 2, "error": 1, "not_installed": 0}

    for strategy in (_fetch_library, _fetch_socialfetch, _fetch_supadata, _fetch_ytdlp):
        try:
            cues, language = strategy(vid)
            if cues:
                return {"videoId": vid, "cues": cues, "language": language, "error": None, "code": None}
        except FetchError as exc:
            if exc.code == "not_installed":
                continue
            if first_error is None or priority.get(exc.code, 0) > priority.get(first_error.code, 0):
                first_error = exc
        except Exception as exc:  # defensive: never leak a stack trace to the client
            if first_error is None:
                first_error = FetchError("error", str(exc))

    code = first_error.code if first_error else "error"
    return {
        "videoId": vid,
        "cues": [],
        "language": None,
        "error": HINTS.get(code, HINTS["error"]),
        "detail": (first_error.detail if first_error else "")[:400] or None,
        "code": code,
    }
