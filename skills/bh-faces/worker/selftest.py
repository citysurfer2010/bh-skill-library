"""Runs during the image build: JPEG, PNG and HEIC must decode, broken bytes must not. Synthetic pictures only."""
import io
import os
import subprocess
import sys
import tempfile

import numpy as np
import pillow_heif
from PIL import Image

sys.argv = ["selftest"]
import analyze  # noqa: E402  (like the running service; the models load in their child process)
import clip  # noqa: E402
import clip_http  # noqa: E402
import engine  # noqa: E402

rng = np.random.default_rng(6)
base = np.zeros((900, 1600, 3), np.uint8)
base[:, :800] = (40, 120, 200)
base[200:500, 900:1300] = rng.integers(0, 255, (300, 400, 3), dtype=np.uint8)
picture = Image.fromarray(base)
TAKEN = "2024:07:14 18:03:22"


def encoded(fmt, source=picture, orientation=None):
    buf = io.BytesIO()
    exif = Image.Exif()
    exif.get_ifd(0x8769)[0x9003] = TAKEN
    if orientation:
        exif[0x0112] = orientation
    if fmt == "HEIF":
        pillow_heif.from_pillow(source).save(buf, quality=80, exif=exif.tobytes())
    else:
        source.save(buf, fmt, exif=exif.tobytes())
    return buf.getvalue()


def distance(a, b):
    return bin(int(a, 16) ^ int(b, 16)).count("1")


hashes = {}
for fmt in ("JPEG", "PNG", "HEIF"):
    result = analyze.analyze(encoded(fmt))
    assert result is not None, f"{fmt} not readable"
    assert (result["width"], result["height"]) == (1280, 720), f"{fmt}: {result['width']}x{result['height']}"
    assert result["faces"] == [], fmt
    assert result["pixels"] == 1600 * 900, fmt
    assert len(result["phash"]) == 16, fmt
    hashes[fmt] = result["phash"]
    if fmt != "PNG":
        assert result["taken"] == TAKEN, f"{fmt}: taken {result['taken']}"
assert distance(hashes["JPEG"], hashes["HEIF"]) <= 4, "same picture as JPEG and HEIC must hash alike"
assert "faces" not in analyze.analyze(encoded("JPEG"), with_faces=False)
other = Image.fromarray(np.ascontiguousarray(base[:, ::-1]))
assert distance(analyze.analyze(encoded("JPEG", other))["phash"], hashes["JPEG"]) > 12, "different pictures must hash apart"
assert analyze.analyze(encoded("JPEG", Image.new("RGB", (800, 600), (10, 10, 10))))["phash"] == "", "uniform pictures get no hash"

# Slideshow: a rotated JPEG comes out upright, a large HEIC fits the beamer.
upright = Image.open(io.BytesIO(analyze.screen_jpeg(encoded("JPEG", orientation=6))))
assert upright.size == (900, 1600), f"rotation ignored: {upright.size}"
big = Image.fromarray(np.ascontiguousarray(np.tile(base, (4, 3, 1))))  # 4800 x 3600
screen = Image.open(io.BytesIO(analyze.screen_jpeg(encoded("HEIF", big))))
assert screen.format == "JPEG" and screen.size == (2880, 2160), f"screen size {screen.size}"
assert not screen.getexif(), "screen JPEG carries no EXIF"
fitted = Image.open(io.BytesIO(analyze.screen_jpeg(encoded("HEIF", big), box=(1920, 1080), quality=85)))
assert fitted.size == (1440, 1080), f"film size {fitted.size}"

assert analyze.analyze(b"\x00\x00\x00\x18ftypheic" + b"\x00" * 64) is None, "broken HEIC must be rejected"
assert analyze.analyze(b"not a picture at all") is None
assert analyze.screen_jpeg(b"not a picture at all") is None
# Memory films: an HDR video becomes a short SDR H.264 clip with a still picture.
clip.WORK = tempfile.mkdtemp()
job = "0123456789abcdef"
subprocess.run([clip.FFMPEG, "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=8", "-f", "lavfi", "-i", "sine=duration=8",
                "-c:v", "libx264", "-pix_fmt", "yuv420p10le", "-color_primaries", "bt2020", "-color_trc", "arib-std-b67", "-colorspace", "bt2020nc",
                "-c:a", "aac", "-f", "mov", os.path.join(clip.WORK, job)], check=True)
cut = clip.render(job, False, 0.0, None, analyze.frame_faces)
assert 4000 <= cut["ms"] <= 8100 and (cut["w"], cut["h"]) == (640, 360) and cut["sound"] and cut["still"] and cut["last"], f"clip: {cut['ms']} {cut['w']}x{cut['h']}"
live = clip.render(job, True, 0.0, None, analyze.frame_faces)
assert live["ms"] <= 3100 and not live["sound"], "a live picture is short and silent"
# A video of any size arrives piece by piece; only what is really sent counts.
assert clip_http.store(job, io.BytesIO(b"x" * 10), 700 * 1024 * 1024, 2 * 1024 ** 3, 10), "a big video, a small piece"
clip_http.MAX_SENT = 25
assert clip_http.store(job, io.BytesIO(b"x" * 10), 0, 2 * 1024 ** 3, 10)
assert not clip_http.store(job, io.BytesIO(b"x" * 10), 10, 2 * 1024 ** 3, 10), "more than allowed in one job"
clip_http.drop(job)
assert not clip_http.sent
clip.cancelled.discard(job)

# A long video without a given stretch is only searched in a part of it.
subprocess.run([clip.FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=64x36:rate=5:duration=90", "-f", "mov", os.path.join(clip.WORK, job)], check=True)
seen, plain = [], clip.frames
clip.frames = lambda j, path, start, span, *rest, **more: seen.append(span) or plain(j, path, start, span, *rest, **more)
clip.render(job, False, 0.0, None, lambda frame: [])
clip.frames = plain
assert max(seen) <= clip.SEARCH_S + 0.01, f"searched {max(seen)} s"

# A short 4K HDR cut, the heaviest kind of video; the models are gone meanwhile and come back afterwards.
subprocess.run([clip.FFMPEG, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=3840x2160:rate=30:duration=1.5", "-c:v", "libx264", "-preset", "ultrafast",
                "-pix_fmt", "yuv420p10le", "-color_primaries", "bt2020", "-color_trc", "arib-std-b67", "-colorspace", "bt2020nc", "-f", "mov",
                os.path.join(clip.WORK, job)], check=True)
clip.cancelled.discard(job)
with engine.cutting():
    assert engine.child is None, "no model beside a cut"
    wide = clip.render(job, False, 0.0, None, analyze.frame_faces)
assert (wide["w"], wide["h"]) == (1920, 1080) and wide["last"], "4K is scaled down"
assert analyze.analyze(encoded("JPEG"))["faces"] == [], "the models answer again"
# A killed ffmpeg is no verdict on the video.
try:
    clip.judge(job, -9)
    raise AssertionError("signal not reported")
except clip.Aborted:
    pass

print("selftest ok: jpeg png heif, hash, date, screen, clip")
