"""Colours of the upper body below a face: a hint for people grouping within one day, when the face alone is unclear.
Clothing says nothing across days, and the gateway never uses it that way."""
import base64

import cv2
import numpy as np


def torso(image, face):
    """36 bytes (hue x saturation 8x4 and brightness 4) of the area under the face box, or None if it is off the picture."""
    height, width = image.shape[:2]
    x, y, w, h = (float(v) for v in face[:4])
    left, right = max(0, int(x - 0.5 * w)), min(width, int(x + 1.5 * w))
    top, bottom = int(y + 1.5 * h), min(height, int(y + 3 * h))
    if bottom - top < 0.6 * h or right - left < w:
        return None
    hsv = cv2.cvtColor(image[top:bottom, left:right], cv2.COLOR_BGR2HSV)
    colour = cv2.calcHist([hsv], [0, 1], None, [8, 4], [0, 180, 0, 256]).ravel()
    light = cv2.calcHist([hsv], [2], None, [4], [0, 256]).ravel()
    both = np.concatenate([colour / max(colour.sum(), 1), light / max(light.sum(), 1)])
    return base64.b64encode(np.round(np.sqrt(both) * 255).astype(np.uint8).tobytes()).decode("ascii")
