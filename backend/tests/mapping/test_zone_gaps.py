"""Zoning maps (mid-tone zone colours): fixtures, labels and borders drawn on a zone's colour leave no gaps in it."""
import cv2
import numpy as np
from shapely.geometry import Polygon, box

from app.importers import png
from app.mapping.geom import is_tint


def _plan() -> np.ndarray:
    """1200 × 800 px: a green zone (left) and an orange zone (right) inside a black wall, a wall shelf drawn in a darker
    green along the green zone's left wall, a blue-ish label box, and a coloured border line between the zones."""
    img = np.full((800, 1200, 3), 255, np.uint8)
    green, orange = (192, 208, 178), (173, 204, 226)  # BGR, mid-tone fills like a zoning plan's
    cv2.rectangle(img, (100, 100), (600, 700), green, -1)
    cv2.rectangle(img, (600, 100), (1100, 700), orange, -1)
    cv2.line(img, (600, 100), (600, 700), (40, 120, 190), 5)  # the orange zone's border line
    cv2.rectangle(img, (108, 150), (150, 650), (165, 190, 150), -1)  # wall shelf, a darker green
    cv2.rectangle(img, (108, 150), (150, 650), (40, 50, 60), 2)
    cv2.rectangle(img, (300, 380), (420, 420), (40, 120, 40), -1)  # the zone's label box (saturated green)
    cv2.putText(img, "Zone 1", (310, 410), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 2)
    cv2.rectangle(img, (95, 95), (1105, 705), (20, 20, 20), 8)  # outer wall
    return img


def _zones():
    return [p for p in png.trace(_plan()) if p.type == "polygon" and p.stroke is None and is_tint(p.fill)]


def test_wall_shelf_label_and_border_are_inside_their_zones():
    zones = _zones()
    assert len(zones) == 2
    left, right = sorted((Polygon(z.points) for z in zones), key=lambda p: p.centroid.x)
    # The wall shelf along the left wall belongs to the green zone (no strip cut out of it).
    assert left.buffer(1).covers(box(110, 152, 148, 648))
    assert left.buffer(1).covers(box(300, 380, 420, 420))  # its label
    # The two zones meet: no gap where the border line is drawn, and they do not overlap.
    assert left.distance(right) <= 1.5
    assert left.intersection(right).area < 0.001 * left.area
    # They stop at the outer wall: nothing reaches the paper outside it.
    assert left.union(right).bounds[0] >= 95 and left.union(right).bounds[2] <= 1105
