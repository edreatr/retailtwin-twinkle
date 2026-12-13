"""Raster (PNG/JPG or a scanned PDF page) → polygons on layer RASTER (OpenCV); see trace().

Dark/grey areas (grey < 230) survive a morphological open, which removes text and thin lines; thin hollow
wall outlines are filled first so they survive too. The Mapper decides what each polygon is.
"""
import math

import cv2
import numpy as np

from app.mapping.geom import colour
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


def _hex(bgr) -> str:
    b, g, r = bgr[:3]
    return f"#{round(r):02x}{round(g):02x}{round(b):02x}"


def _fill_thin(dark: np.ndarray, black: np.ndarray, k: int) -> tuple[np.ndarray, np.ndarray]:
    """Fill light areas narrower than about 2k px enclosed mostly by near-black ink: the inside of a hollow
    wall outline (F15). Without this, the morphological open erases thin (~2.6 px) double-line walls.
    Tiny areas (letter counters) and areas inside coloured lines (windows) stay light; the latter are returned
    as a second mask, strip plus its lines, so windows can be traced on their own.
    """
    light = (1 - dark).astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(light, connectivity=4)
    wide = np.zeros(n, bool)
    wide[np.unique(lab[cv2.erode(light, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * k + 1, 2 * k + 1))) > 0])] = True
    thin = ~wide & (stats[:, cv2.CC_STAT_AREA] >= 16 * k * k)
    thin[0] = False  # label 0 is the ink itself
    near = cv2.dilate(lab.astype(np.float32), np.ones((3, 3), np.uint8)).astype(np.int64)  # light label next to each ink px
    rim = (dark > 0) & (near > 0)
    rim_black = np.bincount(near[rim & (black > 0)], minlength=n)
    black_rim = rim_black >= 0.6 * np.bincount(near[rim], minlength=n)
    glaze = thin & ~black_rim  # thin strips between coloured lines: glazing
    thin &= black_rim
    # A wall outline left open at a door leaks into the room, so also fill between long parallel
    # near-black horizontal/vertical lines less than about 2k apart (text has no long lines, so it is not merged;
    # coloured window lines are left as they are, so a window stays a gap in the wall).
    # Only hairlines (gone after the open) take part, so solid walls keep their traced shape.
    long_, square = 8 * k, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k))
    hair = black & (1 - cv2.morphologyEx(black, cv2.MORPH_OPEN, square))
    lines = cv2.morphologyEx(hair, cv2.MORPH_OPEN, np.ones((1, long_), np.uint8)) | \
        cv2.morphologyEx(hair, cv2.MORPH_OPEN, np.ones((long_, 1), np.uint8))
    bands = cv2.morphologyEx(lines, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (2 * k + 1, 2 * k + 1)))
    strips = glaze[lab].astype(np.uint8)
    strips |= cv2.dilate(strips, np.ones((5, 5), np.uint8)) & dark & (1 - black)
    return dark | thin[lab].astype(np.uint8) | bands, strips


def _main_box(solid: np.ndarray, gap: int, long_: int) -> tuple:
    """Box (x0, y0, x1, y1) of the drawing: every group of ink blobs (joined across < gap px) that holds a straight
    run at least long_ px long (a wall). Title text, north arrows and logos have none and fall outside.
    The whole image when nothing qualifies.
    """
    h, w = solid.shape
    n, lab, stats, _ = cv2.connectedComponentsWithStats(cv2.dilate(solid, np.ones((gap, gap), np.uint8)))
    runs = cv2.morphologyEx(solid, cv2.MORPH_OPEN, np.ones((1, long_), np.uint8)) | \
        cv2.morphologyEx(solid, cv2.MORPH_OPEN, np.ones((long_, 1), np.uint8))
    walls = np.unique(lab[runs > 0])
    walls = walls[walls > 0]
    if not len(walls):
        return 0, 0, w, h
    x0, y0 = stats[walls, 0].min(), stats[walls, 1].min()
    return x0, y0, (stats[walls, 0] + stats[walls, 2]).max(), (stats[walls, 1] + stats[walls, 3]).max()


def _outlines(img, gray, sat, box, smin: float) -> list[Primitive]:
    """Hollow rectangles drawn with a thin outline and a light inside: fixture candidates (gondolas, wall shelves,
    tables, counters). The inner line of a double outline (a counter) comes out too, with fill None.
    Solid ones are already traced as RASTER blobs; tinted ones that stop at their outline are zones."""
    x0, y0, x1, y1 = box
    ink = (gray[y0:y1, x0:x1] < 200).astype(np.uint8)
    contours, hier = cv2.findContours(ink, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    smax = 0.3 * max(x1 - x0, y1 - y0)
    thick = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))  # walls and solid fills, not outlines
    found = []
    for i, c in enumerate(contours if hier is not None else []):
        if hier[0][i][3] != -1:
            continue
        rect = cv2.minAreaRect(c)
        a, b = sorted(rect[1])
        if a < smin or (b > smax and a > smax / 3) or cv2.contourArea(c) < 0.85 * a * b:
            # Not one rectangle: an outline joined to a wall or to another outline (a checkout with its bagging
            # square, a shelf against the wall). Its light, empty insides are read as the fixtures instead.
            found += _insides(img, gray, sat, ink, thick, contours, hier, i, box, smin, smax)
            continue
        x, y, bw, bh = cv2.boundingRect(c)
        region = np.zeros((bh, bw), np.uint8)
        cv2.drawContours(region, [c], 0, 1, -1, offset=(-x, -y))
        line = region & ink[y:y + bh, x:x + bw]
        inside = region & (1 - line)
        if inside.sum() < 0.4 * region.sum():
            continue  # solid, not an outline
        crop = img[y0 + y:y0 + y + bh, x0 + x:x0 + x + bw]
        if cv2.mean(gray[y0 + y:y0 + y + bh, x0 + x:x0 + x + bw], mask=inside)[0] < 230:
            continue
        if cv2.mean(sat[y0 + y:y0 + y + bh, x0 + x:x0 + x + bw], mask=inside)[0] >= 8:
            # Tinted inside: a zone, unless the tint carries on outside it (a fixture standing in a zone).
            g = round(smin / 2)
            sx0, sy0 = max(0, x - g), max(0, y - g)
            ring = np.zeros((min(bh + 2 * g, ink.shape[0] - sy0), min(bw + 2 * g, ink.shape[1] - sx0)), np.uint8)
            cv2.drawContours(ring, [c], 0, 1, 2 * g, offset=(-sx0, -sy0))
            cv2.drawContours(ring, [c], 0, 0, -1, offset=(-sx0, -sy0))
            ring &= (1 - ink[sy0:sy0 + ring.shape[0], sx0:sx0 + ring.shape[1]])
            if cv2.mean(sat[y0 + sy0:y0 + sy0 + ring.shape[0], x0 + sx0:x0 + sx0 + ring.shape[1]], mask=ring)[0] < 8:
                continue
        found.append((a * b, rect, crop, inside, line, cv2.arcLength(c, True)))
    out, kept = [], []
    for _, rect, crop, inside, line, perim in sorted(found, key=lambda f: -f[0]):
        centre = (float(rect[0][0]), float(rect[0][1]))
        inner = any(cv2.pointPolygonTest(k, centre, False) >= 0 for k in kept)  # inner line of a double outline (counter)
        corners = cv2.boxPoints(rect)
        kept.append(corners)
        out.append(Primitive(id="", type="polygon", layer="RASTER", closed=True,
                             points=[(float(px + x0), float(py + y0)) for px, py in corners],
                             fill=None if inner else _hex(cv2.mean(crop, mask=inside)), stroke=_hex(cv2.mean(crop, mask=line)),
                             strokeWidth=float(line.sum() / perim) if perim else None))
    return out


def _insides(img, gray, sat, ink, thick, contours, hier, i: int, box, smin: float, smax: float) -> list[tuple]:
    """The holes of ink contour i that are fixture insides: rectangular, light, untinted and empty (nothing drawn in
    them: a room has its name or a door in it). Each is grown by the outline's width to the outline. A small hole
    against a much bigger one is a part of it (a checkout's bagging square, a counter's till) and is left out, and so
    is one with thick wall on two or more sides (a door drawn as a box in a gap in the wall); a shelf against a wall
    touches it on one side."""
    x0, y0 = box[:2]
    holes, j = [], hier[0][i][2]
    while j != -1:
        h = contours[j]
        rect = cv2.minAreaRect(h)
        a, b = sorted(rect[1])
        if hier[0][j][2] == -1 and a >= smin and (b <= smax or a <= smax / 3) and cv2.contourArea(h) >= 0.9 * a * b:
            x, y, bw, bh = cv2.boundingRect(h)
            inside = np.zeros((bh, bw), np.uint8)
            cv2.drawContours(inside, [h], 0, 1, -1, offset=(-x, -y))
            inside = cv2.erode(inside, np.ones((5, 5), np.uint8), borderType=cv2.BORDER_CONSTANT, borderValue=0)  # its contour runs on the ink: measure the core
            win = (slice(y0 + y, y0 + y + bh), slice(x0 + x, x0 + x + bw))
            if cv2.mean(gray[win], mask=inside)[0] >= 230 and cv2.mean(sat[win], mask=inside)[0] < 8 \
                    and _wall_sides(thick, (x, y, bw, bh)) < 2:
                holes.append((a * b, rect, (x, y, bw, bh), inside))
        j = hier[0][j][0]
    out = []
    for area, rect, (x, y, bw, bh), inside in holes:
        if any(o[0] >= 2.5 * area and _near(o[2], (x, y, bw, bh), 2 * smin / 3) for o in holes):
            continue
        # The outline around it: a ring one stroke wide, its colour and width.
        g = 3
        sx, sy = max(0, x - g), max(0, y - g)
        ex, ey = min(ink.shape[1], x + bw + g), min(ink.shape[0], y + bh + g)
        line = ink[sy:ey, sx:sx + (ex - sx)].copy()
        filled = np.zeros_like(line)
        filled[y - sy:y - sy + bh, x - sx:x - sx + bw] = inside
        line &= cv2.dilate(filled, np.ones((2 * g + 1, 2 * g + 1), np.uint8)) & (1 - filled)
        crop = img[y0 + sy:y0 + ey, x0 + sx:x0 + ex]
        width = float(line.sum() / (2 * (bw + bh))) if bw + bh else 1.0
        (cx, cy), (rw, rh), ang = rect
        grown = ((cx, cy), (rw + width, rh + width), ang)
        perim = 2 * (rw + rh + 2 * width)
        out.append((area, grown, crop, filled, line, perim))
    return out


def _wall_sides(thick: np.ndarray, r: tuple, reach: int = 6) -> int:
    """How many sides of box r (x, y, w, h) have thick ink along most of them, just outside the outline."""
    x, y, w, h = r
    H, W = thick.shape
    strips = [thick[max(0, y - reach):y, x:x + w], thick[y + h:min(H, y + h + reach), x:x + w],
              thick[y:y + h, max(0, x - reach):x], thick[y:y + h, x + w:min(W, x + w + reach)]]
    # A side counts when thick ink covers most of its length (any row or column of the strip).
    return sum(1 for k, st in enumerate(strips) if st.size and st.max(axis=0 if k < 2 else 1).mean() >= 0.6)


def _near(r1: tuple, r2: tuple, gap: float) -> bool:
    """Two (x, y, w, h) boxes within gap px of each other."""
    return (r1[0] - gap <= r2[0] + r2[2] and r2[0] - gap <= r1[0] + r1[2]
            and r1[1] - gap <= r2[1] + r2[3] and r2[1] - gap <= r1[1] + r1[3])


def _blobs(img, mask, ink, box, smin: float) -> list[Primitive]:
    """Each blob of `mask` inside box, at least smin long, as a box filled with the mean colour of its ink (windows)."""
    x0, y0, x1, y1 = box
    sub = mask[y0:y1, x0:x1]
    contours, _ = cv2.findContours(sub, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    out = []
    for c in contours:
        x, y, bw, bh = cv2.boundingRect(c)
        if max(bw, bh) < smin:
            continue
        out.append(Primitive(id="", type="polygon", layer="RASTER", closed=True,
                             points=[(float(px + x0), float(py + y0)) for px, py in cv2.boxPoints(cv2.minAreaRect(c))],
                             fill=_hex(cv2.mean(img[y0 + y:y0 + y + bh, x0 + x:x0 + x + bw],
                                               mask=sub[y:y + bh, x:x + bw] & ink[y0 + y:y0 + y + bh, x0 + x:x0 + x + bw]))))
    return out


def _arcs(img, thin: np.ndarray, box, k: int, smin: float) -> list[Primitive]:
    """Door swings: thin (often dashed) line work that fits a circle over 45-135°, as an open 12-point polyline."""
    x0, y0, x1, y1 = box
    sub = thin[y0:y1, x0:x1]
    long_ = 8 * k  # door leaves and other straight lines are removed so they do not spoil the circle fit
    sub = sub & (1 - (cv2.morphologyEx(sub, cv2.MORPH_OPEN, np.ones((1, long_), np.uint8)) |
                      cv2.morphologyEx(sub, cv2.MORPH_OPEN, np.ones((long_, 1), np.uint8))))
    joined = cv2.dilate(sub, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * k + 1, 2 * k + 1)))  # join the dashes
    n, lab, stats, _ = cv2.connectedComponentsWithStats(joined)
    out = []
    for i in range(1, n):
        bw, bh = stats[i][2:4]
        if not 1.5 * smin <= max(bw, bh) <= 0.5 * max(x1 - x0, y1 - y0):
            continue
        ys, xs = np.nonzero((lab == i) & (sub > 0))
        if len(xs) < 20:
            continue
        # Least-squares circle: x² + y² + Dx + Ey + F = 0.
        A = np.c_[xs, ys, np.ones(len(xs))]
        D, E, F = np.linalg.lstsq(A, -(xs ** 2 + ys ** 2).astype(float), rcond=None)[0]
        cx, cy = -D / 2, -E / 2
        r = math.sqrt(max(cx * cx + cy * cy - F, 0))
        if r < smin or np.sqrt(np.mean((np.hypot(xs - cx, ys - cy) - r) ** 2)) > 0.04 * r:
            continue
        ang = np.sort(np.arctan2(ys - cy, xs - cx))
        gaps = np.diff(np.r_[ang, ang[0] + 2 * math.pi])
        j = int(gaps.argmax())
        start, span = ang[(j + 1) % len(ang)], 2 * math.pi - gaps[j]
        if not math.radians(45) <= span <= math.radians(135) or min(np.ptp(xs), np.ptp(ys)) < 0.25 * r:
            continue  # a 45° arc is at least 0.29 r deep both ways; less is a straight-ish stroke
        stroke = _hex(img[ys + y0, xs + x0].mean(0))
        out.append(Primitive(id="", type="polyline", layer="RASTER", closed=False, stroke=stroke,
                             points=[(float(cx + r * math.cos(start + span * t / 11) + x0),
                                      float(cy + r * math.sin(start + span * t / 11) + y0)) for t in range(12)]))
    return out


def _inside(p: Primitive, others: list[Primitive], max_ratio: float = math.inf) -> bool:
    """Is p's middle inside one of `others`, which is not much smaller than p (area ratio <= max_ratio)?"""
    pts = np.array(p.points, np.float32)
    (cx, cy), area = pts.mean(0), cv2.contourArea(pts)
    return any(cv2.pointPolygonTest(np.array(o.points, np.float32), (float(cx), float(cy)), False) >= 0
               and area <= max_ratio * cv2.contourArea(np.array(o.points, np.float32)) for o in others)


def _tints(img, gray, sat, box, k: int, min_area: float) -> list[Primitive]:
    """Light coloured (tinted, not grey) areas: zone candidates. Fill is the mean tint."""
    x0, y0, x1, y1 = box
    tint = ((sat[y0:y1, x0:x1] >= 8) & (gray[y0:y1, x0:x1] >= 230)).astype(np.uint8)
    tint = cv2.morphologyEx(tint, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    contours, _ = cv2.findContours(tint, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    out = []
    for c in contours:
        if cv2.contourArea(c) < min_area:
            continue
        x, y, bw, bh = cv2.boundingRect(c)
        mask = tint[y:y + bh, x:x + bw]
        pts = cv2.approxPolyDP(c, 0.004 * cv2.arcLength(c, True), True)[:, 0]
        out.append(Primitive(id="", type="polygon", layer="RASTER", closed=True,
                             points=[(float(px + x0), float(py + y0)) for px, py in pts],
                             fill=_hex(cv2.mean(img[y0 + y:y0 + y + bh, x0 + x:x0 + x + bw], mask=mask))))
    return out


def _colour_areas(img, gray, sat, box, smin: float, min_area: float) -> list[Primitive]:
    """Coloured areas drawn in stronger colours than _tints takes (a zone plan with mid-tone fills, ~190-215 grey),
    each bounded by the lines drawn round it. Only asked when _tints finds nothing, so pale-tint plans read as before.
    The fill is written as a translucent tint (alpha 0.35): it is a zone fill, not ink."""
    x0, y0, x1, y1 = box
    light = (gray[y0:y1, x0:x1] >= 150).astype(np.uint8)
    # Thin leaks (a doorway, a faint line) would join a zone to the paper outside: an open closes them.
    light = cv2.morphologyEx(light, cv2.MORPH_OPEN, np.ones((7, 7), np.uint8))
    contours, hier = cv2.findContours(light, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    lh, lw = light.shape
    min_area = max(min_area, (min(lh, lw) / 12) ** 2)  # zones are big: door swings and tables are not
    found = []
    for i, c in enumerate(contours if hier is not None else []):
        if hier[0][i][3] != -1 or cv2.contourArea(c) < min_area:
            continue
        x, y, bw, bh = cv2.boundingRect(c)
        if x <= 1 or y <= 1 or x + bw >= lw - 1 or y + bh >= lh - 1:
            continue  # the paper round the building
        if min(cv2.minAreaRect(c)[1]) < 4 * smin:
            continue  # a wall shelf strip or a counter, not a zone
        region = np.zeros((bh, bw), np.uint8)
        cv2.drawContours(region, [c], 0, 1, -1, offset=(-x, -y))
        region &= light[y:y + bh, x:x + bw]
        if cv2.mean(sat[y0 + y:y0 + y + bh, x0 + x:x0 + x + bw], mask=region)[0] < 8:
            continue  # white or grey floor: no zone colour
        b, g, r, _ = cv2.mean(img[y0 + y:y0 + y + bh, x0 + x:x0 + x + bw], mask=region)
        pts = cv2.approxPolyDP(c, 0.004 * cv2.arcLength(c, True), True)[:, 0]
        found.append(Primitive(id="", type="polygon", layer="RASTER", closed=True,
                               points=[(float(px + x0), float(py + y0)) for px, py in pts],
                               fill=f"rgba({round(r)}, {round(g)}, {round(b)}, 0.35)"))
    # Fixtures drawn inside a zone (gondolas, freezer islands) are areas too: keep only the outermost.
    return [z for z in found if not _inside(z, [o for o in found if o is not z], max_ratio=1)]  # inside a bigger one


HUE_NEAR = 12  # OpenCV hue units (0-179): a fixture drawn in a shade of its zone's colour
NEUTRAL_SAT = 30  # below this saturation a pixel is ink or grey, any zone may take it


def _grow_zones(zones: list[Primitive], img, gray, sat, solid, box, reach: int) -> list[Primitive]:
    """Close the gaps a traced zone leaves where something is drawn on its colour: a wall shelf or counter along its
    edge, its own label, the coloured line between two zones. Each zone grows, one pixel a step and at most `reach`
    pixels (the widest fixture), into pixels that are drawn but not walls: neutral ink (fixture outlines, text) or a
    shade of the zone's own colour, so a green shelf joins the green zone and not the blue one beside it. Plain white
    floor and the paper outside stop it, so unzoned floor stays unzoned. A pixel goes to the zone that reaches it first,
    so zones never overlap. Holes (fixtures inside a zone) were never part of the outline and stay filled."""
    if not zones:
        return zones
    x0, y0, x1, y1 = box
    pad = reach + 2
    bx0, by0 = max(0, x0 - pad), max(0, y0 - pad)
    bx1, by1 = min(gray.shape[1], x1 + pad), min(gray.shape[0], y1 + pad)
    labels = np.zeros((by1 - by0, bx1 - bx0), np.uint8)
    order = sorted(range(len(zones)), key=lambda i: -cv2.contourArea(np.array(zones[i].points, np.float32)))
    for i in order:  # larger first, so a smaller zone drawn over a larger one keeps its own pixels
        pts = np.round(np.array(zones[i].points, np.float32) - (bx0, by0)).astype(np.int32)
        cv2.fillPoly(labels, [pts], i + 1)
    g, s, w = gray[by0:by1, bx0:bx1], sat[by0:by1, bx0:bx1], solid[by0:by1, bx0:bx1]
    hue = cv2.cvtColor(img[by0:by1, bx0:bx1], cv2.COLOR_BGR2HSV)[:, :, 0].astype(np.int16)
    free = (((s >= 8) | (g < 150)) & (w == 0) & (labels == 0)).astype(np.uint8)
    neutral = s < NEUTRAL_SAT

    def own(z: Primitive) -> np.ndarray:  # pixels this zone may take: neutral, or near its own hue
        c = colour(z.fill)
        if c is None:
            return neutral.astype(np.uint8)
        (r, gg, b), _ = c
        h = int(cv2.cvtColor(np.uint8([[[b, gg, r]]]), cv2.COLOR_BGR2HSV)[0, 0, 0])
        d = np.abs(hue - h)
        return (neutral | (np.minimum(d, 180 - d) <= HUE_NEAR)).astype(np.uint8)

    allowed = [own(z) for z in zones]
    k3 = np.ones((3, 3), np.uint8)
    masks = [(labels == i + 1).astype(np.uint8) for i in range(len(zones))]
    for _ in range(reach):
        grew = False
        for i in order:
            add = cv2.dilate(masks[i], k3) & free & allowed[i]
            if add.any():
                masks[i] |= add
                free &= 1 - add
                grew = True
        if not grew:
            break
    out = []
    for z, m in zip(zones, masks):
        contours, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not contours:
            out.append(z)
            continue
        c = max(contours, key=cv2.contourArea)
        pts = cv2.approxPolyDP(c, 0.004 * cv2.arcLength(c, True), True)[:, 0]
        out.append(z.model_copy(update={"points": [(float(px + bx0), float(py + by0)) for px, py in pts]}))
    return out


def trace(img: np.ndarray) -> list[Primitive]:
    """Everything on layer RASTER, told apart by colour:
    - dark filled blobs (walls, pillars, solid fixtures): `fill` dark/grey, `holes` possible;
    - hollow outlined rectangles (fixtures): 4 corners, light grey `fill`, `stroke` = outline colour;
    - tinted areas (zones): light coloured `fill`, no `stroke`.
    Blobs outside the main drawing (title block, north arrow) are dropped.
    """
    h, w = img.shape[:2]
    if h * w > MAX_PIXELS:
        raise ImportFailure(422, f"The image is too large ({w}×{h} px). Use one under 80 megapixels.")
    k = max(5, round(min(h, w) / 500)) | 1
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    sat = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)[:, :, 1]
    ink = (gray < 230).astype(np.uint8)
    mask, strips = _fill_thin(ink, ((gray < 100) & (sat < 120)).astype(np.uint8), k)  # black: dark and not coloured
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    box = _main_box(mask, max(3 * k, min(h, w) // 40), 16 * k)
    x0, y0, x1, y1 = box
    keep = np.zeros_like(mask)
    keep[y0:y1, x0:x1] = mask[y0:y1, x0:x1]
    contours, hier = cv2.findContours(keep, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    if hier is None:
        return []
    eps, min_area = 1.5, 4 * k * k
    smin = max(3 * k, min(h, w) / 80)  # smallest real item (a 0.4 m pillar at 1:100 is ~30 px); smaller blobs are glyphs

    def poly(c):
        return [(float(x), float(y)) for x, y in cv2.approxPolyDP(c, eps, True)[:, 0]]

    out = []
    for i, c in enumerate(contours):
        if hier[0][i][3] != -1 or cv2.contourArea(c) < min_area or len(poly(c)) < 3:
            continue  # holes are attached to their outer contour below
        x, y, bw, bh = cv2.boundingRect(c)
        if max(bw, bh) < smin:
            continue  # a bold letter that survived the open
        region = np.zeros((bh, bw), np.uint8)
        cv2.drawContours(region, [c], 0, 1, -1, offset=(-x, -y))
        holes, j = [], hier[0][i][2]
        while j != -1:
            cv2.drawContours(region, [contours[j]], 0, 0, -1, offset=(-x, -y))
            if cv2.contourArea(contours[j]) >= min_area and len(poly(contours[j])) >= 3:
                holes.append(poly(contours[j]))
            j = hier[0][j][0]
        out.append(Primitive(id="", type="polygon", layer="RASTER", points=poly(c), holes=holes or None,
                             closed=True, fill=_hex(cv2.mean(img[y:y + bh, x:x + bw], mask=region))))
    fixtures = _outlines(img, gray, sat, box, smin)
    windows = _blobs(img, strips, ink, box, smin)
    arcs = _arcs(img, ink & (1 - cv2.dilate(mask, np.ones((3, 3), np.uint8))), box, k, smin)
    zones = [z for z in _tints(img, gray, sat, box, k, (min(h, w) / 20) ** 2) if not _inside(z, fixtures)]
    if not zones:
        # A zoning map (mid-tone zone colours): fixtures, labels and the lines between zones are drawn on the colours,
        # so close the gaps they leave. Only here: pale room tints (architectural plans) often share their colour with
        # light wall bands, which a zone must not grow into.
        zones = _colour_areas(img, gray, sat, box, smin, (min(h, w) / 20) ** 2)
        # Fixtures are at most 4 × smin across (narrower areas are not zones, see _colour_areas): grow that far, no
        # further. Walls stop it: dark, uncoloured ink at least 3 px thick (fixture outlines are thinner, grown over).
        walls = cv2.morphologyEx(((gray < 100) & (sat < 120)).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        zones = _grow_zones(zones, img, gray, sat, walls, box, round(4 * smin))
    return [p for p in out if not _inside(p, fixtures, 1.3)] + windows + fixtures + zones + arcs  # a thick outline also traces as a ring


def hairlines(img: np.ndarray, labels: list[Primitive] = ()) -> list[tuple]:
    """Long thin horizontal and vertical ink runs as ((x1, y1), (x2, y2)) in px: dimension-line candidates for
    pairing OCR length labels. Not emitted as geometry. Solid areas (walls, bars) are left out.
    A line broken by one of the `labels` (OCR text boxes) is joined across it; other gaps up to k px are bridged."""
    h, w = img.shape[:2]
    k = max(5, round(min(h, w) / 500)) | 1
    ink = (cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) < 200).astype(np.uint8)
    hair = ink & (1 - cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((k, k), np.uint8)))  # solid walls drop out
    for t in labels:
        xs, ys = zip(*t.points)
        x0, y0, x1, y1 = (max(0, round(min(xs))), max(0, round(min(ys))), round(max(xs)), round(max(ys)))
        pad = max(k, round(0.6 * min(x1 - x0, y1 - y0)))
        for m in (hair, hair.T):  # rows, then columns through the transposed view
            left, right = m[y0:y1, max(0, x0 - pad):x0], m[y0:y1, x1:x1 + pad]
            rows = np.flatnonzero(left.any(1) & right.any(1)) if left.size and right.size else []
            if 0 < len(rows) <= k:  # one thin line crosses the label; more is other drawing above and below
                for r in rows:
                    m[y0 + r, x0 - left.shape[1] + np.flatnonzero(left[r])[-1]:x1 + np.flatnonzero(right[r])[0]] = 1
            x0, y0, x1, y1 = y0, x0, y1, x1
    out = []
    for horiz in (True, False):
        bridge, long_ = ((1, k), (1, 8 * k)) if horiz else ((k, 1), (8 * k, 1))
        run = cv2.morphologyEx(cv2.morphologyEx(hair, cv2.MORPH_CLOSE, np.ones(bridge, np.uint8)),
                               cv2.MORPH_OPEN, np.ones(long_, np.uint8))
        n, _, stats, _ = cv2.connectedComponentsWithStats(run if horiz else run.T)
        line_ink = ink if horiz else ink.T
        for x, y, bw, bh, _ in stats[1:]:
            if bh > k:
                continue
            # Where a line runs into a tick or a wall the open above cut it short: follow its ink up to k px further.
            row = line_ink[y + bh // 2]
            a = x - next((i for i in range(k) if not row[x - 1 - i] or x - 1 - i < 0), k)
            b = x + bw + next((i for i in range(k) if x + bw + i >= len(row) or not row[x + bw + i]), k)
            c = y + bh / 2
            out.append(((float(a), c), (float(b), c)) if horiz else ((c, float(a)), (c, float(b))))
    return out


def paper_per_px(data: bytes) -> float | None:
    """Metres on paper per pixel from a PNG pHYs chunk in pixels per metre (cv2.imdecode drops it); else None."""
    i = 8
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        return None
    while i + 8 <= len(data):
        n, kind = int.from_bytes(data[i:i + 4], "big"), data[i + 4:i + 8]
        if kind == b"pHYs" and n == 9:
            ppm, unit = int.from_bytes(data[i + 8:i + 12], "big"), data[i + 16]
            return 1 / ppm if unit == 1 and ppm else None
        if kind in (b"IDAT", b"IEND"):  # pHYs must come before the image data
            return None
        i += 12 + n
    return None
