"""The worker's clip addresses: the video arrives in pieces, one cut at a time, a drop stops everything."""
import errno
import os
import re
import threading
from urllib.parse import parse_qs, urlsplit

import clip
import engine

JOB = re.compile(r"^/(work|clip)/([0-9a-f]{16})$")
# What is really sent is limited; the announced size of the video only places the pieces (the rest stays a hole).
MAX_SENT = 450 * 1024 * 1024
MAX_SIZE = 64 * 1024 ** 3
sent = {}  # job -> bytes received
rendering = threading.Lock()


def drop(job):
    clip.cancelled.add(job)
    sent.pop(job, None)
    proc = clip.running.get(job)
    if proc:
        proc.kill()
    for name in (job, f"{job}.mp4"):
        try:
            os.remove(os.path.join(clip.WORK, name))
        except FileNotFoundError:
            pass


def store(job, stream, at, size, length):
    """Writes one piece of the video at its place; what was never sent stays a hole in the file."""
    if not (0 <= at and 0 < size <= MAX_SIZE and 0 <= length <= size - at and sent.get(job, 0) + length <= MAX_SENT):
        return False
    sent[job] = sent.get(job, 0) + length
    path = os.path.join(clip.WORK, job)
    with open(path, "r+b" if os.path.exists(path) else "w+b") as handle:
        handle.truncate(size)
        handle.seek(at)
        while length > 0:
            chunk = stream.read(min(length, 1 << 20))
            if not chunk:
                return False
            handle.write(chunk)
            length -= len(chunk)
    return True


def clean():
    """Left over after a restart."""
    sent.clear()
    for name in os.listdir(clip.WORK) if os.path.isdir(clip.WORK) else []:
        os.remove(os.path.join(clip.WORK, name))


def handle(request, detect, exclusive):
    """Serves PUT /work/<job>, POST /clip/<job> and DELETE /work/<job>; request is the running HTTP handler.
    exclusive() holds the memory for a cut."""
    route = urlsplit(request.path)
    match = JOB.match(route.path)
    if not match:
        return request.reply(404, {"error": "unknown"})
    kind, job = match.groups()
    query = {k: v[0] for k, v in parse_qs(route.query).items()}
    if request.command == "DELETE" and kind == "work":
        drop(job)
        return request.reply(200, {"ok": True})
    try:
        if request.command == "PUT" and kind == "work":
            clip.cancelled.discard(job)
            ok = store(job, request.rfile, int(query["at"]), int(query["size"]), int(request.headers.get("content-length") or 0))
            return request.reply(200 if ok else 400, {"ok": ok})
        if request.command == "POST" and kind == "clip":
            if not rendering.acquire(blocking=False):
                return request.reply(503, {"error": "busy"})
            try:
                end = float(query["to"]) if "to" in query else None
                with exclusive():
                    result = clip.render(job, query.get("live") == "1", float(query.get("from", 0)), end, detect)
            finally:
                rendering.release()
            return request.reply(200, result)
    except OSError as error:
        if error.errno == errno.ENOSPC:
            drop(job)
            return request.reply(507, {"error": "full"})
        return request.reply(422, {"error": "unusable"})
    except clip.Aborted:
        # Killed from outside, mostly for memory: no verdict on the video, the caller counts it and tries again.
        return request.reply(500, {"error": "aborted"})
    except engine.Busy:
        return request.reply(503, {"error": "busy"})
    except (clip.Unusable, KeyError, ValueError):
        return request.reply(422, {"error": "unusable"})
    return request.reply(404, {"error": "unknown"})
