"""Raster (PNG/JPG or a scanned PDF page) → filled polygons with holes on layer RASTER (OpenCV).

Dark/grey areas (grey < 230) survive a morphological open, which removes text and thin lines.
The Mapper decides which polygons are walls or columns.
"""
import cv2
import numpy as np

from app.models import Primitive

from .common import ImportFailure

MAX_PIXELS = 80_000_000


def decode(data: bytes) -> np.ndarray:
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_UNCHANGED)
    if img is None:
        raise ImportFailure(422, "The image could not be read. It may be damaged.")
    if img.dtype != np.uint8:
        img = (img / 257).astype(np.uint8)
    if img.ndim == 2:
        return cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    if img.shape[2] == 4:  # flatten alpha onto white
        a = img[:, :, 3:4].astype(np.float32) / 255
        return (img[:, :, :3] * a + 255 * (1 - a)).astype(np.uint8)
    return img


def trace(img: np.ndarray) -> list[Primitive]:
    h, w = img.shape[:2]
    if h * w > MAX_PIXELS:
        raise ImportFailure(422, f"The image is too large ({w}×{h} px). Use one under 80 megapixels.")
    k = max(5, round(min(h, w) / 500)) | 1
    mask = (cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) < 230).astype(np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    contours, hier = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    if hier is None:
        return []
    eps, min_area = max(1.5, k / 2), 4 * k * k

    def poly(c):
        return [(float(x), float(y)) for x, y in cv2.approxPolyDP(c, eps, True)[:, 0]]

    out = []
    for i, c in enumerate(contours):
        if hier[0][i][3] != -1 or cv2.contourArea(c) < min_area or len(poly(c)) < 3:
            continue  # holes are attached to their outer contour below
        x, y, bw, bh = cv2.boundingRect(c)
        region = np.zeros((bh, bw), np.uint8)
        cv2.drawContours(region, [c], 0, 1, -1, offset=(-x, -y))
        holes, j = [], hier[0][i][2]
        while j != -1:
            cv2.drawContours(region, [contours[j]], 0, 0, -1, offset=(-x, -y))
            if cv2.contourArea(contours[j]) >= min_area and len(poly(contours[j])) >= 3:
                holes.append(poly(contours[j]))
            j = hier[0][j][0]
        b, g, r = cv2.mean(img[y:y + bh, x:x + bw], mask=region)[:3]
        out.append(Primitive(id="", type="polygon", layer="RASTER", points=poly(c), holes=holes or None,
                             closed=True, fill=f"#{round(r):02x}{round(g):02x}{round(b):02x}"))
    return out
