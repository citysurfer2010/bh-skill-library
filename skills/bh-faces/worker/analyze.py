"""Finds faces in one picture and returns their fingerprints. Keeps nothing and has no network route to the outside."""
import base64
import io
import json
import os
import re
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlsplit

# Before cv2 is imported: a huge PNG must be refused, not fill the 900 MB of the container.
os.environ.setdefault("OPENCV_IO_MAX_IMAGE_PIXELS", str(60_000_000))

import cv2  # noqa: E402
import numpy as np  # noqa: E402
import pillow_heif  # noqa: E402
from PIL import Image  # noqa: E402

MAX_SIDE = 1280
MIN_FACE_PX = 48
SCORE_THRESHOLD = 0.8
MAX_BODY = 16 * 1024 * 1024
CROP_QUALITY = 80
MAX_PIXELS = 60_000_000
Image.MAX_IMAGE_PIXELS = MAX_PIXELS

detector = cv2.FaceDetectorYN.create("/models/yunet.onnx", "", (320, 320), SCORE_THRESHOLD, 0.3, 50)
recognizer = cv2.FaceRecognizerSF.create("/models/sface.onnx", "")


def b64(data):
    return base64.b64encode(data).decode("ascii")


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


def analyze(body, with_faces=True):
    image = decode(body)
    if image is None:
        return None
    height, width = image.shape[:2]
    pixels, taken = metadata(body)
    result = {"width": width, "height": height, "pixels": pixels or width * height, "taken": taken, "phash": phash(image)}
    if not with_faces:
        return result
    detector.setInputSize((width, height))
    _, found = detector.detect(image)
    faces = []
    for face in [] if found is None else found:
        if min(face[2], face[3]) < MIN_FACE_PX:
            continue
        crop = recognizer.alignCrop(image, face)
        grey = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        ok, jpeg = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, CROP_QUALITY])
        faces.append({
            "box": [round(float(face[0]) / width, 4), round(float(face[1]) / height, 4), round(float(face[2]) / width, 4), round(float(face[3]) / height, 4)],
            "score": round(float(face[-1]), 3),
            "sharpness": round(float(cv2.Laplacian(grey, cv2.CV_64F).var()), 1),
            "fingerprint": b64(recognizer.feature(crop)[0].astype(np.float32).tobytes()),
            "crop": b64(jpeg.tobytes()) if ok else None,
        })
    result["faces"] = faces
    return result


def screen_jpeg(body):
    """Upright JPEG for the beamer (Tizen cannot show HEIC). No EXIF, so the screen cannot turn it a second time."""
    image = decode(body, SCREEN_BOX)
    if image is None:
        return None
    ok, jpeg = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, SCREEN_QUALITY])
    return jpeg.tobytes() if ok else None


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, payload):
        data = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.reply(200 if self.path == "/health" else 404, {"ok": self.path == "/health"})

    def do_POST(self):
        size = int(self.headers.get("content-length") or 0)
        route = urlsplit(self.path)
        if route.path not in ("/analyze", "/jpeg") or not 0 < size <= MAX_BODY:
            self.reply(400, {"error": "invalid request"})
            return
        body = self.rfile.read(size)
        if route.path == "/jpeg":
            jpeg = screen_jpeg(body)
            if not jpeg:
                self.reply(422, {"error": "not an image"})
                return
            self.send_response(200)
            self.send_header("content-type", "image/jpeg")
            self.send_header("content-length", str(len(jpeg)))
            self.end_headers()
            self.wfile.write(jpeg)
            return
        result = analyze(body, with_faces=parse_qs(route.query).get("faces") != ["0"])
        self.reply(200, result) if result else self.reply(422, {"error": "not an image"})

    def log_message(self, *_args):
        pass  # File names and faces never reach a log.


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
