"""Runs during the image build: the picture model loads and answers with a normalised vector. Synthetic pictures only."""
import base64
import io

import numpy as np
from PIL import Image

import analyze
import topic


def jpeg(array):
    buf = io.BytesIO()
    Image.fromarray(array).save(buf, "JPEG")
    return buf.getvalue()


assert topic.session is not None, "model missing"
noise = np.random.default_rng(1).integers(0, 255, (600, 900, 3), dtype=np.uint8)
flat = np.full((900, 600, 3), 240, np.uint8)
vectors = []
for picture in (noise, flat):
    found = analyze.analyze(jpeg(picture))["view"]
    vec = np.frombuffer(base64.b64decode(found["vec"]), "<i2").astype(np.float32) / 32767
    assert vec.shape == (512,) and abs(float(np.linalg.norm(vec)) - 1) < 0.01, "vector"
    assert max(Image.open(io.BytesIO(base64.b64decode(found["preview"]))).size) == 360, "preview"
    vectors.append(vec)
assert float(vectors[0] @ vectors[1]) < 0.95, "different pictures, different vectors"
assert "view" in analyze.analyze(jpeg(noise), with_faces=False)
print("selftest ok: topic model")
