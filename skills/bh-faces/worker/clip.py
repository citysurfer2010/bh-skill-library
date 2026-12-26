"""Cuts one calm, sharp stretch out of a video for the memory films. ffmpeg only, no network, files live in WORK."""
import base64
import os
import re
import subprocess
import threading

import cv2
import numpy as np

from look import jpeg, outline

WORK = os.environ.get("BH_WORK", "/work")
FFMPEG = os.environ.get("BH_FFMPEG", "ffmpeg")
MAX_CLIP = 8 * 1024 * 1024
FPS = 3  # sampled frames per second when looking for the best stretch
SIDE = 320
LIVE_S = 3.0
SEARCH_S = 30.0  # never look through more than this, however long the video is
TIMEOUT_S = 20 * 60
TONEMAP = "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv"
SCALE = "scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"

running = {}  # job -> ffmpeg process, so that a starting show can stop the work
cancelled = set()


class Unusable(Exception):
    pass


class Aborted(Exception):
    """ffmpeg was ended by a signal."""


# One thread for decoder, filters and encoder: every further one costs memory that a 4K HDR video does not leave.
ONE = ["-filter_threads", "1", "-filter_complex_threads", "1", "-threads", "1"]


def judge(job, code, check=True):
    if code < 0 and job not in cancelled:
        raise Aborted(f"signal {-code}")
    if check and code != 0:
        raise Unusable("ffmpeg failed")


def ffmpeg(job, args, check=True):
    if job in cancelled:
        raise Unusable("cancelled")
    proc = subprocess.Popen(["nice", "-n", "15", FFMPEG, "-hide_banner", "-nostdin", *ONE, *args], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    running[job] = proc
    try:
        out, err = proc.communicate(timeout=TIMEOUT_S)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.communicate()
        raise Aborted("too slow")
    finally:
        running.pop(job, None)
    judge(job, proc.returncode, check)
    return out, err.decode("utf-8", "replace")


def probe(job, path):
    _, text = ffmpeg(job, ["-i", path], check=False)
    length = re.search(r"Duration: (\d+):(\d\d):(\d\d\.\d+)", text)
    video = re.search(r"Stream #.*Video: .*?(\d{2,5})x(\d{2,5})", text)
    if not length or not video:
        raise Unusable("not a video")
    h, m, s = length.groups()
    return {"duration": int(h) * 3600 + int(m) * 60 + float(s), "width": int(video[1]), "height": int(video[2]),
            "audio": "Audio:" in text, "hdr": bool(re.search(r"smpte2084|arib-std-b67", text))}


def frames(job, path, start, span, width, height, vf, tail=None):
    """One decoded frame after the other, so that memory does not grow with the length."""
    if job in cancelled:
        raise Unusable("cancelled")
    seek = ["-sseof", str(-tail)] if tail else ["-ss", str(start), "-t", str(span)]
    proc = subprocess.Popen(["nice", "-n", "15", FFMPEG, "-hide_banner", "-nostdin", "-v", "error", *ONE, *seek, "-i", path, "-an", "-vf", vf,
                             "-pix_fmt", "bgr24", "-f", "rawvideo", "-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    running[job] = proc
    watchdog = threading.Timer(TIMEOUT_S, proc.kill)
    watchdog.start()
    size = width * height * 3
    try:
        while True:
            data = proc.stdout.read(size)
            if len(data) < size:
                break
            yield np.frombuffer(data, np.uint8).reshape(height, width, 3)
        judge(job, proc.wait())
    finally:
        watchdog.cancel()
        if proc.poll() is None:
            proc.kill()
        proc.stdout.close()
        proc.wait()
        running.pop(job, None)


def loudness(job, path, start, span):
    out, _ = ffmpeg(job, ["-v", "error", "-ss", str(start), "-t", str(span), "-i", path, "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"], check=False)
    wave = np.frombuffer(out[: len(out) // 2 * 2], np.int16).astype(np.float32) / 32768
    step = 8000 // FPS
    return [float(np.sqrt(np.mean(wave[i:i + step] ** 2))) for i in range(0, len(wave) - step + 1, step)]


def best_start(sharp, motion, faces, loud, count, skip):
    """First frame of the best run of `count` frames: sharp, little shake, with faces or sound; `skip` frames at the start are avoided."""
    last = len(sharp) - count
    if last <= 0:
        return 0
    top = max(sharp) or 1.0
    best = None
    for i in range(min(skip, last), last + 1):
        sound = loud[i:i + count]
        score = (float(np.mean(sharp[i:i + count])) / top - min(float(np.mean(motion[i:i + count])) / 25, 1.5)
                 + 0.6 * float(np.mean(faces[i:i + count])) + (min(float(np.mean(sound)) * 5, 0.3) if sound else 0))
        if best is None or score > best[0]:
            best = (score, i)
    return best[1]


def choose_window(job, path, info, detect, start, end):
    """(start, length) in seconds inside [start, end] of the file."""
    span = max(0.0, end - start)
    length = span if span <= 4.5 else min(6.5, max(4.0, span - 1))
    if span <= length + 0.3:
        return start, length
    pad = f"fps={FPS},scale={SIDE}:{SIDE}:force_original_aspect_ratio=decrease,pad={SIDE}:{SIDE}"
    sharp, motion, faces, previous = [], [], [], None
    for frame in frames(job, path, start, span, SIDE, SIDE, pad):
        grey = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        sharp.append(float(cv2.Laplacian(grey, cv2.CV_64F).var()))
        motion.append(0.0 if previous is None else float(np.mean(cv2.absdiff(grey, previous))))
        faces.append(1.0 if detect(frame) else 0.0)
        previous = grey
    loud = loudness(job, path, start, span) if info["audio"] else []
    skip = FPS if start == 0 else 0  # not the very beginning, where the phone is still being lifted
    return start + best_start(sharp, motion, faces, loud, int(length * FPS), skip) / FPS, length


def encode(job, path, out, info, start, length, sound, rate):
    vf = ",".join([SCALE, *([TONEMAP] if info["hdr"] else []), "format=yuv420p"])
    audio = ["-map", "0:a:0?", "-c:a", "aac", "-b:a", "128k", "-ac", "2"] if sound else ["-an"]
    ffmpeg(job, ["-v", "error", "-y", "-ss", str(start), "-t", str(length), "-i", path, "-map", "0:v:0", *audio, "-vf", vf,
                 "-c:v", "libx264", "-profile:v", "high", "-level", "4.1", "-preset", "veryfast", "-crf", "23", "-maxrate", f"{rate}M", "-bufsize", f"{rate}M",
                 "-fpsmax", "30", "-threads", "1", "-map_metadata", "-1", "-movflags", "+faststart", "-f", "mp4", out])


def render(job, live, start, end, detect):
    """detect(frame) returns face boxes [x, y, w, h] in pixels. Returns the clip, its still picture and what is on it."""
    path, out = os.path.join(WORK, job), os.path.join(WORK, f"{job}.mp4")
    info = probe(job, path)
    end = info["duration"] if end is None else min(end, info["duration"])
    if live:
        length = min(LIVE_S, info["duration"])
        start = max(0.0, (info["duration"] - length) / 2)
    else:
        if end - start > SEARCH_S:
            if start == 0:
                start = min(info["duration"] * 0.35, end - SEARCH_S)
            end = start + SEARCH_S
        start, length = choose_window(job, path, info, detect, start, end)
    sound = info["audio"] and not live
    encode(job, path, out, info, start, length, sound, 6)
    if os.path.getsize(out) > MAX_CLIP:
        encode(job, path, out, info, start, length, sound, 3)
    if os.path.getsize(out) > MAX_CLIP:
        raise Unusable("too big")
    done = probe(job, out)
    width, height = done["width"], done["height"]
    boxes, still = [], None
    for number, shot in enumerate(frames(job, out, 0, done["duration"], width, height, "fps=1")):
        boxes.append(detect(shot))
        if number <= done["duration"] / 2:
            still = shot
    if still is None:
        raise Unusable("no picture")
    weighted = [(w * h, (x + w / 2) / width, (y + h / 2) / height) for found in boxes for x, y, w, h in found]
    total = sum(a for a, _, _ in weighted)
    focus = [round(sum(a * x for a, x, _ in weighted) / total, 3), round(sum(a * y for a, _, y in weighted) / total, 3)] if total else [0.5, 0.5]
    last = still
    for last in frames(job, out, 0, 0, width, height, "null", tail=0.5):
        pass
    heard = sound and max(loudness(job, out, 0, done["duration"]) or [0]) > 0.02
    with open(out, "rb") as handle:
        clip = handle.read()
    return {"video": base64.b64encode(clip).decode("ascii"), "still": jpeg(still, 640, 80), "last": jpeg(last, 1920, 85), "area": outline(boxes, width, height),
            "ms": int(done["duration"] * 1000), "w": width, "h": height, "sound": heard, "faces": max(len(b) for b in boxes), "focus": focus}
