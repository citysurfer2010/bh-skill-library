"""The models, in a process of their own: it ends before a video is cut, so that its memory really is free again.

Protocol on stdin/stdout: ">IB" (length, with faces) and the picture; back ">I" (length) and JSON.
"""
import base64
import json
import os
import struct
import sys

from pictures import decode, metadata, phash  # first: it limits OpenCV before cv2 is imported

import cv2  # noqa: E402
import numpy as np  # noqa: E402

import topic  # noqa: E402
from look import look  # noqa: E402
from torso import torso  # noqa: E402

MIN_FACE_PX = 48
SCORE_THRESHOLD = 0.8
CROP_QUALITY = 80

detector = cv2.FaceDetectorYN.create("/models/yunet.onnx", "", (320, 320), SCORE_THRESHOLD, 0.3, 50)
recognizer = cv2.FaceRecognizerSF.create("/models/sface.onnx", "")


def b64(data):
    return base64.b64encode(data).decode("ascii")


@topic.with_view
def analyze(body, with_faces=True):
    image = topic.remember(decode(body))
    if image is None:
        return None
    height, width = image.shape[:2]
    pixels, taken = metadata(body)
    result = {"width": width, "height": height, "pixels": pixels or width * height, "taken": taken, "phash": phash(image), "look": look(image)}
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
            "torso": torso(image, face),
        })
    result["faces"] = faces
    return result


def serve():
    # Libraries may print; only the answers go to the pipe.
    out = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    source = sys.stdin.buffer
    while True:
        head = source.read(5)
        if len(head) < 5:
            return
        size, with_faces = struct.unpack(">IB", head)
        data = json.dumps(analyze(source.read(size), with_faces=bool(with_faces))).encode("utf-8")
        out.write(struct.pack(">I", len(data)) + data)
        out.flush()


if __name__ == "__main__":
    serve()
