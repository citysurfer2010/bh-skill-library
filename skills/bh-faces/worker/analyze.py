"""Finds faces in one picture and returns their fingerprints. Keeps nothing and has no network route to the outside.

This process only answers requests and cuts clips. The models run in a child (models.py, started by engine.py), which
ends before every cut: both together do not fit into the 900 MB of the container.
"""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from pictures import decode, screen_jpeg  # first: it limits OpenCV before cv2 is imported

import cv2  # noqa: E402

import clip_http  # noqa: E402
import engine  # noqa: E402
from engine import analyze  # noqa: E402

MAX_BODY = 16 * 1024 * 1024
FILM = {"box": (1920, 1080), "quality": 85}  # /jpeg?fit=film: a picture of a memory film
FRAME_SCORE = 0.8

# The only model of this process, a very small one: faces in the frames of a video while it is cut.
detector = cv2.FaceDetectorYN.create("/models/yunet.onnx", "", (320, 320), FRAME_SCORE, 0.3, 50)
detecting = threading.Lock()


def frame_faces(frame):
    """Face boxes of one video frame."""
    with detecting:
        detector.setInputSize((frame.shape[1], frame.shape[0]))
        _, found = detector.detect(frame)
    return [] if found is None else [[float(v) for v in face[:4]] for face in found]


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

    def do_PUT(self):
        clip_http.handle(self, frame_faces, engine.cutting)

    def do_DELETE(self):
        clip_http.handle(self, frame_faces, engine.cutting)

    def do_POST(self):
        if self.path.startswith("/clip/"):
            clip_http.handle(self, frame_faces, engine.cutting)
            return
        size = int(self.headers.get("content-length") or 0)
        route = urlsplit(self.path)
        if route.path not in ("/analyze", "/jpeg") or not 0 < size <= MAX_BODY:
            self.reply(400, {"error": "invalid request"})
            return
        body = self.rfile.read(size)
        try:
            if route.path == "/jpeg":
                with engine.turn():
                    jpeg = screen_jpeg(body, **(FILM if parse_qs(route.query).get("fit") == ["film"] else {}))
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
        except engine.Busy:
            self.reply(503, {"error": "busy"})
            return
        except OSError:
            self.reply(500, {"error": "failed"})
            return
        self.reply(200, result) if result else self.reply(422, {"error": "not an image"})

    def log_message(self, *_args):
        pass  # File names and faces never reach a log.


if __name__ == "__main__":
    clip_http.clean()
    ThreadingHTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
