"""Pictures without any model: decoding, capture data, perceptual hash and the JPEG for the beamer."""
import io
import os
import re

# Before cv2 is imported: a huge PNG must be refused, not fill the memory of the container.
os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", str(60_000_000))

import cv2  # noqa: E402
import numpy as np  # noqa: E402
import pillow_heif  # noqa: E402
from PIL import Image  # noqa: E402

MAX_SIDE = 1280
MAX_PIXELS = 60_000_000
Image.MAX_IMAGE_PIXELS = MAX_PIXELS

SCREEN_BOX = (3840, 2160)  # the beamer's panel; pictures for the slideshow are never larger
SCREEN_QUALITY = 85
TAKEN = re.compile(r"^(19|20)\d\d:\d\d:\d\d \d\d:\d\d:\d\d$")

pillow_heif.register_heif_opener()


def is_heif(body):
    return body[4:8] == b"ftyp"


def fit(width, height, box):
    return min(1.0, box[0] / width, box[1] / height)


def decode_heif(body, box):
    """HEIC/HEIF from the iPhone. libheif already applies the stored rotation (pillow-heif resets the EXIF tag), so no second turn."""
    heif = pillow_heif.open_heif(io.BytesIO(body), convert_hdr_to_8bit=True)
    if heif.size[0] * heif.size[1] > MAX_PIXELS:
        return None
    picture = heif.to_pillow().convert("RGB")
    picture.thumbnail(box, Image.Resampling.LANCZOS)
    return cv2.cvtColor(np.asarray(picture), cv2.COLOR_RGB2BGR)


def decode(body, box=(MAX_SIDE, MAX_SIDE)):
    """JPEG and PNG via OpenCV (honours the EXIF rotation), HEIC/HEIF via libheif, upright and fitted into box. None if unreadable."""
    try:
        if is_heif(body):
            return decode_heif(body, box)
        image = cv2.imdecode(np.frombuffer(body, np.uint8), cv2.IMREAD_COLOR)
        if image is None:
            return None
        height, width = image.shape[:2]
        scale = fit(width, height, box)
        return image if scale >= 1.0 else cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    except Exception:  # noqa: BLE001 - any broken file is just "not an image"
        return None


def metadata(body):
    """Original pixel count and EXIF capture time (DateTimeOriginal), read from the header only."""
    try:
        with Image.open(io.BytesIO(body)) as picture:
            pixels = picture.size[0] * picture.size[1]
            taken = str(picture.getexif().get_ifd(0x8769).get(0x9003) or "").strip("\x00 ")
    except Exception:  # noqa: BLE001 - metadata is optional
        return None, None
    return pixels, taken if TAKEN.match(taken) and not taken.startswith("0000") else None


def phash(image):
    """64-bit perceptual hash (DCT of a 32x32 grey preview). Empty for nearly uniform pictures, they would all look alike."""
    grey = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    small = cv2.resize(grey, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32)
    if float(small.std()) < 4.0:
        return ""
    low = cv2.dct(small)[:8, :8].flatten()
    bits = low > np.median(low[1:])
    return f"{sum(1 << i for i, bit in enumerate(bits) if bit):016x}"


def screen_jpeg(body, box=SCREEN_BOX, quality=SCREEN_QUALITY):
    """Upright JPEG for the beamer (Tizen cannot show HEIC). No EXIF, so the screen cannot turn it a second time."""
    image = decode(body, box)
    if image is None:
        return None
    ok, jpeg = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, quality])
    return jpeg.tobytes() if ok else None
