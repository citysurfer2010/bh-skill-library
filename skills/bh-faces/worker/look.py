"""Picture quality for the choice of film pictures."""
import base64

import cv2
import numpy as np


def look(image):
    """How sharp, bright and paper-like a picture is (0..1 of light, colourless area)."""
    small = cv2.resize(image, (640, max(1, round(640 * image.shape[0] / image.shape[1]))), interpolation=cv2.INTER_AREA)
    grey = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
    paper = np.mean((hsv[:, :, 1] < 40) & (hsv[:, :, 2] > 170))
    return {"sharp": round(float(cv2.Laplacian(grey, cv2.CV_64F).var()), 1), "light": round(float(grey.mean()), 1), "paper": round(float(paper), 3)}


def jpeg(picture, side, quality):
    scale = min(1.0, side / max(picture.shape[:2]))
    ok, data = cv2.imencode(".jpg", cv2.resize(picture, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, quality])
    return base64.b64encode(data.tobytes()).decode("ascii") if ok else None


def outline(boxes, width, height):
    """[x, y, w, h] in 0..1 around every face seen."""
    found = [box for shot in boxes for box in shot]
    if not found:
        return None
    left = max(0.0, min(x for x, _, _, _ in found) / width)
    top = max(0.0, min(y for _, y, _, _ in found) / height)
    right = min(1.0, max(x + w for x, _, w, _ in found) / width)
    bottom = min(1.0, max(y + h for _, y, _, h in found) / height)
    return [round(left, 3), round(top, 3), round(right - left, 3), round(bottom - top, 3)]
