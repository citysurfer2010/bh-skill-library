"""Runs during the image build: JPEG, PNG and HEIC must decode, broken bytes must not. Synthetic pictures only."""
import io
import sys

import numpy as np
import pillow_heif
from PIL import Image

sys.argv = ["selftest"]
import analyze  # noqa: E402  (loads the models, exactly like the running service)

base = np.zeros((900, 1600, 3), np.uint8)
base[:, :800] = (40, 120, 200)
picture = Image.fromarray(base)


def encoded(fmt):
    buf = io.BytesIO()
    if fmt == "HEIF":
        pillow_heif.from_pillow(picture).save(buf, quality=80)
    else:
        picture.save(buf, fmt)
    return buf.getvalue()


for fmt in ("JPEG", "PNG", "HEIF"):
    result = analyze.analyze(encoded(fmt))
    assert result is not None, f"{fmt} not readable"
    assert (result["width"], result["height"]) == (1280, 720), f"{fmt}: {result['width']}x{result['height']}"
    assert result["faces"] == [], fmt

assert analyze.analyze(b"\x00\x00\x00\x18ftypheic" + b"\x00" * 64) is None, "broken HEIC must be rejected"
assert analyze.analyze(b"not a picture at all") is None
print("selftest ok: jpeg png heif")
