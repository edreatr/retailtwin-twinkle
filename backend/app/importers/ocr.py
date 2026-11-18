"""Raster text (PNG/JPG, scanned PDF) → text primitives with RapidOCR. The engine loads once per process."""
import math
from functools import lru_cache

import cv2
import numpy as np

from app.models import Primitive

MAX_SIDE = 3000  # downscale cap: keeps OCR within ~1 s on an A3 sheet
MIN_SCORE = 0.5


@lru_cache(maxsize=1)
def _engine():
    from rapidocr_onnxruntime import RapidOCR  # ~0.3 s import; only raster imports pay it

    return RapidOCR()


def read_text(img: np.ndarray) -> list[Primitive]:
    """BGR image → one text primitive per OCR box, in source px: `center`, `points` = 4 corners,
    `fontSize` = box height, `angle` = text direction (y down), layer "OCR"."""
    f = min(1.0, MAX_SIDE / max(img.shape[:2]))
    small = cv2.resize(img, None, fx=f, fy=f, interpolation=cv2.INTER_AREA) if f < 1 else img
    result, _ = _engine()(small)
    out = []
    for box, text, score in result or []:
        text = text.strip()
        if not text or float(score) < MIN_SCORE or (len(text) == 1 and not text.isdigit()):
            continue  # a lone letter is a misread glyph (a vertical label's "m" reads "E"); a lone digit is kept ("0" of a scale bar)
        pts = [(float(x) / f, float(y) / f) for x, y in box]
        (x0, y0), (x1, y1), _, (x3, y3) = pts
        along, across = (x1 - x0, y1 - y0), (x3 - x0, y3 - y0)
        if math.hypot(*across) > math.hypot(*along) and len(text) > 1:  # a tall box holds vertical text
            along, across = across, along
        angle = math.degrees(math.atan2(along[1], along[0]))
        angle = angle - 180 if angle > 90 else angle + 180 if angle <= -90 else angle
        out.append(Primitive(id="", type="text", text=text, layer="OCR", points=pts, angle=angle,
                             fontSize=math.hypot(*across), center=tuple(np.mean(pts, axis=0).tolist())))
    return out
