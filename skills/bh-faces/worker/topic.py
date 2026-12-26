"""Describes what a picture shows as a CLIP image vector (image half only), plus a small preview for the review page.

The words it is compared with live as ready-made vectors in the gateway (server/lib/topic-vectors.json), so no text model and no
language model runs here. Model: openai/clip-vit-base-patch32 (MIT) as 8-bit ONNX, fetched with checksum by the Dockerfile.
"""
import base64
import functools
import os

import cv2
import numpy as np
from PIL import Image

MODEL = os.environ.get("BH_CLIP_MODEL", "/models/clip-vision.onnx")
SIDE = 224
PREVIEW_SIDE = 360
PREVIEW_QUALITY = 72
MEAN = np.array([0.48145466, 0.4578275, 0.40821073], np.float32)
STD = np.array([0.26862954, 0.26130258, 0.27577711], np.float32)

session = None
if os.path.exists(MODEL):
    import onnxruntime

    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 1  # the container has 0.7 CPU; more threads only fight each other
    options.inter_op_num_threads = 1
    options.enable_cpu_mem_arena = False  # give memory back between pictures
    session = onnxruntime.InferenceSession(MODEL, options, providers=["CPUExecutionProvider"])

last = None


def remember(image):
    """Keeps the decoded picture of the running request, so it is not decoded a second time."""
    global last
    last = image
    return image


def pixels(image):
    """Short side to 224 (bicubic), centre square, normalised: the preprocessing CLIP was trained with."""
    picture = Image.fromarray(cv2.cvtColor(image, cv2.COLOR_BGR2RGB))
    width, height = picture.size
    scale = SIDE / min(width, height)
    picture = picture.resize((max(SIDE, round(width * scale)), max(SIDE, round(height * scale))), Image.Resampling.BICUBIC)
    left, top = (picture.width - SIDE) // 2, (picture.height - SIDE) // 2
    square = np.asarray(picture.crop((left, top, left + SIDE, top + SIDE)), np.float32)
    return ((square / 255 - MEAN) / STD).transpose(2, 0, 1)[None]


def view(image):
    """{vec: 512 int16 (little endian, base64), preview: JPEG base64} or None without a model."""
    if session is None or image is None:
        return None
    vec = session.run(["image_embeds"], {"pixel_values": pixels(image)})[0][0]
    vec = vec / (np.linalg.norm(vec) or 1.0)
    scale = min(1.0, PREVIEW_SIDE / max(image.shape[:2]))
    small = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else image
    ok, jpeg = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, PREVIEW_QUALITY])
    return {"vec": base64.b64encode(np.round(vec * 32767).astype("<i2").tobytes()).decode("ascii"),
            "preview": base64.b64encode(jpeg.tobytes()).decode("ascii") if ok else None}


def with_view(analyze):
    """Adds "view" to every analysis result."""
    @functools.wraps(analyze)
    def wrapped(*args, **kwargs):
        global last
        last = None
        result = analyze(*args, **kwargs)
        if result is not None:
            found = view(last)
            if found:
                result["view"] = found
        last = None
        return result

    return wrapped
