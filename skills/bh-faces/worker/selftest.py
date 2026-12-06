"""Runs during the image build: JPEG, PNG and HEIC must decode, broken bytes must not. Synthetic pictures only."""
import io
import sys

import numpy as np
import pillow_heif
from PIL import Image

sys.argv = ["selftest"]
import analyze  # noqa: E402  (loads the models, exactly like the running service)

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

assert analyze.analyze(b"\x00\x00\x00\x18ftypheic" + b"\x00" * 64) is None, "broken HEIC must be rejected"
assert analyze.analyze(b"not a picture at all") is None
assert analyze.screen_jpeg(b"not a picture at all") is None
print("selftest ok: jpeg png heif, hash, date, screen")
