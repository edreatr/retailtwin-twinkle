"""Write a changed layout back into the designer's own SketchUp file.

Every object imported from a .skp remembers which groups / components it came from (SourceRef.paths: the index of the
group or component at each level, "g3/i12") and where it stood at import. Export opens the original file with the
SketchUp SDK, moves and turns those same groups / components by the change the designer (or New layout) made, and saves
a copy: materials, tags, details and everything else in the model stay exactly as they were.

Frames: plan x = east, plan y = south (y down), rotation clockwise in degrees. SketchUp: x east, y north, z up, inches.
A plan change "turn by Δ about the old centre, then move by (dx, dy)" is, in SketchUp, a turn by −Δ about the same
centre (y flipped) and a move by (dx, −dy).

A whole new design (New layout) can also bring extras: its zones as flat coloured areas on the floor and the AI's
fixture ideas as simple solids, each on its own tag, and the store's fixtures that did not fit the new layout moved to
a hidden tag rather than left where they stood. Extras arrive in the model's own frame (metres, x east, y south).
"""
from __future__ import annotations

import ctypes as C
import math
import os
import tempfile
from dataclasses import dataclass

import numpy as np

from app.importers.common import ImportFailure

from . import load_skp
from .load_skp import HELP, INCH, Color, P, Point3D, R, Ref, S, Transformation, _matrix, library

MIN_MOVE_M = 0.01  # smaller moves are rounding (snapping on import), not changes
MIN_TURN_DEG = 0.1


@dataclass
class Move:
    paths: list[str]
    x0: float
    y0: float
    r0: float
    x1: float
    y1: float
    r1: float
    wx: float  # centre at import, model frame metres (x east, y south)
    wy: float


@dataclass
class Part:
    shape: str  # 'box' | 'cylinder'
    x: float  # centre along the piece's width, metres from its centre
    y: float  # along its depth (plan frame: y down)
    z: float  # bottom above the floor
    w: float
    d: float
    h: float
    color: str  # '#rrggbb'
    opacity: float = 1.0


@dataclass
class Piece:
    """A new solid (an AI fixture idea): centre in the model frame (metres, y south), plan rotation (clockwise)."""
    name: str
    tag: str
    x: float
    y: float
    rotation: float
    parts: list[Part]


@dataclass
class Area:
    """A flat area on the floor (a zone): outline in the model frame (metres, y south)."""
    name: str
    tag: str
    points: list[tuple[float, float]]
    color: str
    opacity: float = 0.4


@dataclass
class Extras:
    hide: list[list[str]]  # source paths of fixtures to move to the hidden tag
    hide_tag: str = "Retail Twin - not in the new layout"
    pieces: list[Piece] | None = None
    areas: list[Area] | None = None


@dataclass
class ExportReport:
    moved: int = 0
    unchanged: int = 0
    skipped: int = 0  # shared with other copies, or no longer in the file
    added: int = 0  # new solids and areas
    hidden: int = 0


_declared = False


class BBox(C.Structure):
    _fields_ = [("min", Point3D), ("max", Point3D)]


def _declare(lib: C.CDLL) -> None:
    global _declared
    if _declared:
        return
    for name, (res, args) in {
        "SUGroupSetTransform": (R, [Ref, P(Transformation)]),
        "SUComponentInstanceSetTransform": (R, [Ref, P(Transformation)]),
        "SUComponentDefinitionGetNumUsedInstances": (R, [Ref, P(S)]),
        "SUModelSaveToFile": (R, [Ref, C.c_char_p]),
        "SUGroupCreate": (R, [P(Ref)]),
        "SUEntitiesAddGroup": (R, [Ref, Ref]),
        "SUGroupSetName": (R, [Ref, C.c_char_p]),
        "SUFaceCreateSimple": (R, [P(Ref), P(Point3D), S]),
        "SUEntitiesAddFaces": (R, [Ref, S, P(Ref)]),
        "SUFaceSetFrontMaterial": (R, [Ref, Ref]),
        "SUFaceSetBackMaterial": (R, [Ref, Ref]),
        "SUMaterialCreate": (R, [P(Ref)]),
        "SUMaterialSetName": (R, [Ref, C.c_char_p]),
        "SUMaterialSetColor": (R, [Ref, P(Color)]),
        "SUMaterialSetOpacity": (R, [Ref, C.c_double]),
        "SUMaterialSetUseOpacity": (R, [Ref, C.c_bool]),
        "SUModelAddMaterials": (R, [Ref, S, P(Ref)]),
        "SULayerCreate": (R, [P(Ref)]),
        "SULayerSetName": (R, [Ref, C.c_char_p]),
        "SULayerSetVisibility": (R, [Ref, C.c_bool]),
        "SUModelAddLayers": (R, [Ref, S, P(Ref)]),
        "SUDrawingElementSetLayer": (R, [Ref, Ref]),
        "SUDrawingElementGetBoundingBox": (R, [Ref, P(BBox)]),
        "SUComponentInstanceToDrawingElement": (Ref, [Ref]),
    }.items():
        f = getattr(lib, name)
        f.restype = res
        f.argtypes = args
    _declared = True


def _to_su(m: np.ndarray) -> Transformation:
    t = Transformation()
    vals = m.T.reshape(-1)  # row-major → column-major
    for i in range(16):
        t.values[i] = float(vals[i])
    return t


def delta_matrix(mv: Move) -> np.ndarray:
    """The change as a 4x4 matrix in SketchUp's own frame (inches)."""
    d = math.radians(mv.r1 - mv.r0)
    c, s = math.cos(-d), math.sin(-d)
    cx, cy = mv.wx / INCH, -mv.wy / INCH
    tx, ty = (mv.x1 - mv.x0) / INCH, -(mv.y1 - mv.y0) / INCH
    rot = np.array([[c, -s, 0, 0], [s, c, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]], float)
    to0 = np.eye(4); to0[0, 3], to0[1, 3] = -cx, -cy
    back = np.eye(4); back[0, 3], back[1, 3] = cx + tx, cy + ty
    return back @ rot @ to0


def is_change(mv: Move) -> bool:
    turn = (mv.r1 - mv.r0 + 180) % 360 - 180
    return math.hypot(mv.x1 - mv.x0, mv.y1 - mv.y0) >= MIN_MOVE_M or abs(turn) >= MIN_TURN_DEG


class _Writer:
    def __init__(self, lib: C.CDLL, model: Ref):
        self.L = lib
        self.root = Ref()
        lib.SUModelGetEntities(model, C.byref(self.root))
        self.r = load_skp._Reader(lib)

    def find(self, path: str):
        """(element, 'g' | 'i', parent world matrix) for a path, or None. None too when the path runs through a
        component used more than once: moving inside it would move every copy."""
        ents = self.root
        world = np.eye(4)
        steps = path.split("/")
        for k, step in enumerate(steps):
            kind, idx = step[0], int(step[1:])
            if kind == "g":
                items = self.r.listed(self.L.SUEntitiesGetNumGroups, self.L.SUEntitiesGetGroups, ents)
            else:
                items = self.r.listed(self.L.SUEntitiesGetNumInstances, self.L.SUEntitiesGetInstances, ents)
            if idx >= len(items):
                return None
            el = items[idx]
            if k == len(steps) - 1:
                return el, kind, world
            tr = Transformation()
            sub = Ref()
            if kind == "g":
                self.L.SUGroupGetTransform(el, C.byref(tr))
                self.L.SUGroupGetEntities(el, C.byref(sub))
            else:
                self.L.SUComponentInstanceGetTransform(el, C.byref(tr))
                d = Ref()
                self.L.SUComponentInstanceGetDefinition(el, C.byref(d))
                n = S()
                if self.L.SUComponentDefinitionGetNumUsedInstances(d, C.byref(n)) == 0 and n.value > 1:
                    return None
                self.L.SUComponentDefinitionGetEntities(d, C.byref(sub))
            world = world @ _matrix(tr)
            ents = sub
        return None

    def element(self, path: str) -> Ref | None:
        """The drawing element for a path (group or component instance), or None."""
        found = self.find(path)
        if not found:
            return None
        el, kind, _ = found
        return (self.L.SUGroupToDrawingElement if kind == "g" else self.L.SUComponentInstanceToDrawingElement)(el)

    def floor_z(self, path: str) -> float | None:
        """The lowest point of a group / component, in the model's frame (inches)."""
        found = self.find(path)
        if not found:
            return None
        el, kind, parent = found
        de = (self.L.SUGroupToDrawingElement if kind == "g" else self.L.SUComponentInstanceToDrawingElement)(el)
        bb = BBox()
        if self.L.SUDrawingElementGetBoundingBox(de, C.byref(bb)) != 0:
            return None
        zs = [(parent @ np.array([x, y, z, 1.0]))[2] for x in (bb.min.x, bb.max.x) for y in (bb.min.y, bb.max.y) for z in (bb.min.z, bb.max.z)]
        return float(min(zs))

    def move(self, path: str, delta: np.ndarray) -> bool:
        found = self.find(path)
        if not found:
            return False
        el, kind, parent = found
        tr = Transformation()
        (self.L.SUGroupGetTransform if kind == "g" else self.L.SUComponentInstanceGetTransform)(el, C.byref(tr))
        local = np.linalg.inv(parent) @ delta @ parent @ _matrix(tr)
        new = _to_su(local)
        res = (self.L.SUGroupSetTransform if kind == "g" else self.L.SUComponentInstanceSetTransform)(el, C.byref(new))
        return res == 0


class _Adder:
    """New tags, materials and solids in the model (all in inches, SketchUp frame: y north, z up)."""

    def __init__(self, lib: C.CDLL, model: Ref, root: Ref):
        self.L, self.model, self.root = lib, model, root
        self.tags: dict[str, Ref] = {}
        self.mats: dict[tuple[str, float], Ref] = {}

    def tag(self, name: str, visible: bool = True) -> Ref:
        if name not in self.tags:
            t = Ref()
            self.L.SULayerCreate(C.byref(t))
            self.L.SULayerSetName(t, name.encode())
            self.L.SULayerSetVisibility(t, visible)
            self.L.SUModelAddLayers(self.model, 1, C.byref(t))
            self.tags[name] = t
        return self.tags[name]

    def material(self, color: str, opacity: float) -> Ref:
        key = (color.lower(), round(opacity, 2))
        if key not in self.mats:
            m = Ref()
            self.L.SUMaterialCreate(C.byref(m))
            self.L.SUMaterialSetName(m, f"Retail Twin {color.lstrip('#')}{'' if opacity >= 1 else f' {int(opacity * 100)}%'}".encode())
            h = color.lstrip("#")
            try:
                r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
            except (ValueError, IndexError):
                r, g, b = 200, 200, 200
            col = Color(r, g, b, 255)
            self.L.SUMaterialSetColor(m, C.byref(col))
            if opacity < 1:
                self.L.SUMaterialSetOpacity(m, max(0.05, opacity))
                self.L.SUMaterialSetUseOpacity(m, True)
            self.L.SUModelAddMaterials(self.model, 1, C.byref(m))
            self.mats[key] = m
        return self.mats[key]

    def group(self, name: str, tag: str, transform: np.ndarray, faces: list[tuple[list[tuple[float, float, float]], Ref]]) -> bool:
        g = Ref()
        if self.L.SUGroupCreate(C.byref(g)) != 0 or self.L.SUEntitiesAddGroup(self.root, g) != 0:
            return False
        self.L.SUGroupSetName(g, name.encode())
        ents = Ref()
        self.L.SUGroupGetEntities(g, C.byref(ents))
        for pts, mat in faces:
            arr = (Point3D * len(pts))(*[Point3D(*p) for p in pts])
            f = Ref()
            if self.L.SUFaceCreateSimple(C.byref(f), arr, len(pts)) != 0:
                continue
            self.L.SUFaceSetFrontMaterial(f, mat)
            self.L.SUFaceSetBackMaterial(f, mat)
            self.L.SUEntitiesAddFaces(ents, 1, C.byref(f))
        t = _to_su(transform)
        self.L.SUGroupSetTransform(g, C.byref(t))
        self.L.SUDrawingElementSetLayer(self.L.SUGroupToDrawingElement(g), self.tag(tag))
        return True


def _box(cx: float, cy: float, z0: float, w: float, d: float, h: float) -> list[list[tuple[float, float, float]]]:
    """A box's six faces (inches, SketchUp frame)."""
    x0, x1, y0, y1, z1 = cx - w / 2, cx + w / 2, cy - d / 2, cy + d / 2, z0 + h
    c = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    faces = [[(x, y, z0) for x, y in c], [(x, y, z1) for x, y in reversed(c)]]
    for i in range(4):
        (ax, ay), (bx, by) = c[i], c[(i + 1) % 4]
        faces.append([(ax, ay, z0), (bx, by, z0), (bx, by, z1), (ax, ay, z1)])
    return faces


def _cylinder(cx: float, cy: float, z0: float, dia: float, h: float, n: int = 24) -> list[list[tuple[float, float, float]]]:
    r = dia / 2
    ring = [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n)]
    faces = [[(x, y, z0) for x, y in ring], [(x, y, z0 + h) for x, y in reversed(ring)]]
    for i in range(n):
        (ax, ay), (bx, by) = ring[i], ring[(i + 1) % n]
        faces.append([(ax, ay, z0), (bx, by, z0), (bx, by, z0 + h), (ax, ay, z0 + h)])
    return faces


def _place(x: float, y: float, z: float, rotation: float) -> np.ndarray:
    """Model metres (y south), plan rotation (clockwise) → a SketchUp transform (inches, y north, counter-clockwise)."""
    a = math.radians(-rotation)
    m = np.array([[math.cos(a), -math.sin(a), 0, x / INCH], [math.sin(a), math.cos(a), 0, -y / INCH], [0, 0, 1, z], [0, 0, 0, 1]], float)
    return m


def _add_extras(lib: C.CDLL, model: Ref, w: "_Writer", moves: list[Move], extras: Extras, report: ExportReport) -> None:
    add = _Adder(lib, model, w.root)
    # The floor: the lowest point of the store's own fixtures (they stand on it), else the model's origin.
    zs = [z for z in (w.floor_z(p) for mv in moves[:40] for p in mv.paths[:1]) if z is not None]
    floor = float(np.median(zs)) if zs else 0.0
    # Fixtures that did not fit: onto a hidden tag, so the new layout reads clean and nothing is lost.
    if extras.hide:
        hidden = add.tag(extras.hide_tag, visible=False)
        for paths in extras.hide:
            els = [w.element(p) for p in paths]
            if els and all(e is not None for e in els):
                for e in els:
                    lib.SUDrawingElementSetLayer(e, hidden)
                report.hidden += 1
    # Zones: flat areas just above the floor.
    for a in extras.areas or []:
        if len(a.points) < 3:
            continue
        pts = [(x / INCH, -y / INCH, 0.0) for x, y in a.points]
        if add.group(a.name, a.tag, _place(0, 0, floor + 0.4, 0), [(pts, add.material(a.color, a.opacity))]):
            report.added += 1
    # New solids (AI ideas), built part by part in the piece's own frame.
    for pc in extras.pieces or []:
        faces: list[tuple[list[tuple[float, float, float]], Ref]] = []
        for pt in pc.parts:
            mat = add.material(pt.color, pt.opacity)
            # Plan y is down; the piece's local SketchUp y is up.
            cx, cy, z0 = pt.x / INCH, -pt.y / INCH, pt.z / INCH
            shape = _cylinder(cx, cy, z0, pt.w / INCH, pt.h / INCH) if pt.shape == "cylinder" else _box(cx, cy, z0, pt.w / INCH, pt.d / INCH, pt.h / INCH)
            faces += [(f, mat) for f in shape]
        if faces and add.group(pc.name, pc.tag, _place(pc.x, pc.y, floor, pc.rotation), faces):
            report.added += 1


def export_skp(data: bytes, moves: list[Move], extras: Extras | None = None) -> tuple[bytes, ExportReport]:
    with load_skp.SDK_LOCK:  # one SDK session at a time (see load_skp.SDK_LOCK)
        return _export_skp(data, moves, extras)


def _export_skp(data: bytes, moves: list[Move], extras: Extras | None = None) -> tuple[bytes, ExportReport]:
    lib = library()
    if lib is None:
        raise ImportFailure(501, HELP)
    _declare(lib)
    report = ExportReport()
    with tempfile.TemporaryDirectory() as tmp:
        src, out = os.path.join(tmp, "in.skp"), os.path.join(tmp, "out.skp")
        with open(src, "wb") as f:
            f.write(data)
        lib.SUInitialize()
        model = Ref()
        try:
            if lib.SUModelCreateFromFile(C.byref(model), src.encode()) != 0 or not model.ptr:
                raise ImportFailure(422, "The SketchUp SDK could not open this file. Is it the same .skp the store was imported from?")
            w = _Writer(lib, model)
            for mv in moves:
                if not is_change(mv):
                    report.unchanged += 1
                    continue
                delta = delta_matrix(mv)
                ok = [w.move(p, delta) for p in mv.paths]
                if all(ok):
                    report.moved += 1
                else:
                    report.skipped += 1
            if extras:
                _add_extras(lib, model, w, moves, extras, report)
            if lib.SUModelSaveToFile(model, out.encode()) != 0:
                raise ImportFailure(500, "The SketchUp SDK could not save the changed model.")
        finally:
            if model.ptr:
                lib.SUModelRelease(C.byref(model))
            lib.SUTerminate()
        with open(out, "rb") as f:
            return f.read(), report
