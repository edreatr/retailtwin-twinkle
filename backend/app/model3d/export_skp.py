"""Write a changed layout back into the designer's own SketchUp file.

Every object imported from a .skp remembers which groups / components it came from (SourceRef.paths: the index of the
group or component at each level, "g3/i12") and where it stood at import. Export opens the original file with the
SketchUp SDK, moves and turns those same groups / components by the change the designer (or New layout) made, and saves
a copy: materials, tags, details and everything else in the model stay exactly as they were.

Frames: plan x = east, plan y = south (y down), rotation clockwise in degrees. SketchUp: x east, y north, z up, inches.
A plan change "turn by Δ about the old centre, then move by (dx, dy)" is, in SketchUp, a turn by −Δ about the same
centre (y flipped) and a move by (dx, −dy).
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
from .load_skp import HELP, INCH, P, R, Ref, S, Transformation, _matrix, library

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
class ExportReport:
    moved: int = 0
    unchanged: int = 0
    skipped: int = 0  # shared with other copies, or no longer in the file


_declared = False


def _declare(lib: C.CDLL) -> None:
    global _declared
    if _declared:
        return
    for name, (res, args) in {
        "SUGroupSetTransform": (R, [Ref, P(Transformation)]),
        "SUComponentInstanceSetTransform": (R, [Ref, P(Transformation)]),
        "SUComponentDefinitionGetNumUsedInstances": (R, [Ref, P(S)]),
        "SUModelSaveToFile": (R, [Ref, C.c_char_p]),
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


def export_skp(data: bytes, moves: list[Move]) -> tuple[bytes, ExportReport]:
    with load_skp.SDK_LOCK:  # one SDK session at a time (see load_skp.SDK_LOCK)
        return _export_skp(data, moves)


def _export_skp(data: bytes, moves: list[Move]) -> tuple[bytes, ExportReport]:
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
            if lib.SUModelSaveToFile(model, out.encode()) != 0:
                raise ImportFailure(500, "The SketchUp SDK could not save the changed model.")
        finally:
            if model.ptr:
                lib.SUModelRelease(C.byref(model))
            lib.SUTerminate()
        with open(out, "rb") as f:
            return f.read(), report
