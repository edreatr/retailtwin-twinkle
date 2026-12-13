"""Native SketchUp (.skp) → Node tree, through Trimble's SketchUp C SDK (SketchUpAPI) loaded with ctypes.

The SDK is not open source and is not bundled. Download it from Trimble's developer site (free, needs an account and
acceptance of its licence), then point SKETCHUP_SDK_PATH at the library:
  macOS:   .../SketchUpAPI.framework/SketchUpAPI   (or the .framework folder)
  Windows: ...\\SketchUpAPI.dll                     (or the folder holding it)
The SDK exists for macOS and Windows only. Without it, .skp uploads get a clear error and .dae / .glb still work.

An SDK can only open files from its own SketchUp version or older, so use an SDK at least as new as the files.
"""
from __future__ import annotations

import ctypes as C
import locale
import os
import re
import sys
import tempfile
import threading
from pathlib import Path
from typing import Optional

import numpy as np

from app.importers.common import ImportFailure

from .tree import DEFAULT_RGBA, Node, apply, frame

INCH = 0.0254
_UNTAGGED = {"layer0", "untagged", ""}

HELP = ("Reading .skp files needs Trimble's SketchUp SDK on the server (macOS or Windows). Install it and set "
        "SKETCHUP_SDK_PATH, or export the model from SketchUp as COLLADA (.dae) or .glb and upload that.")


def skp_version(data: bytes) -> Optional[str]:
    """The SketchUp version in the file header, e.g. '26.2.243'."""
    head = data[:200].replace(b"\x00", b"")
    m = re.search(rb"\{(\d+(?:\.\d+)*)\}", head)
    return m.group(1).decode() if m else None


def _candidates() -> list[Path]:
    env = os.environ.get("SKETCHUP_SDK_PATH")
    roots = [Path(env)] if env else []
    roots.append(Path(__file__).resolve().parents[2] / "vendor" / "sketchup-sdk")
    if sys.platform == "darwin":
        # An installed SketchUp carries the same SDK: use the newest one found, so no setting is needed on a Mac with it.
        roots += sorted(Path("/Applications").glob("SketchUp*/SketchUp.app/Contents/Frameworks/SketchUpAPI.framework"), reverse=True)
    out: list[Path] = []
    for r in roots:
        if r.is_file():
            out.append(r)
        elif r.is_dir():
            if sys.platform == "darwin":
                out += [p for p in r.rglob("SketchUpAPI") if p.is_file() and ".framework" in str(p)]
            elif sys.platform == "win32":
                out += list(r.rglob("SketchUpAPI.dll"))
        if r.suffix == ".framework" and (r / "SketchUpAPI").exists():
            out.insert(0, r / "SketchUpAPI")
    return out


_LIB: Optional[C.CDLL] = None


def library() -> Optional[C.CDLL]:
    global _LIB
    if _LIB is not None:
        return _LIB
    if sys.platform not in ("darwin", "win32"):
        return None
    for p in _candidates():
        try:
            _LIB = C.CDLL(str(p))
            _declare(_LIB)
            return _LIB
        except (OSError, AttributeError):
            continue
    return None


def available() -> bool:
    return library() is not None


# --------------------------------------------------------------------------------------------------------------
# C types (SketchUpAPI/common.h, geometry.h, color.h)
# --------------------------------------------------------------------------------------------------------------

class Ref(C.Structure):
    _fields_ = [("ptr", C.c_void_p)]


class Point3D(C.Structure):
    _fields_ = [("x", C.c_double), ("y", C.c_double), ("z", C.c_double)]


class Transformation(C.Structure):
    _fields_ = [("values", C.c_double * 16)]  # column-major


class Color(C.Structure):
    _fields_ = [("red", C.c_ubyte), ("green", C.c_ubyte), ("blue", C.c_ubyte), ("alpha", C.c_ubyte)]


R = C.c_int  # SUResult; 0 = SU_ERROR_NONE
P = C.POINTER
S = C.c_size_t


def _declare(lib: C.CDLL) -> None:
    sig = {
        "SUInitialize": (None, []),
        "SUTerminate": (None, []),
        "SUModelCreateFromFile": (R, [P(Ref), C.c_char_p]),
        "SUModelGetEntities": (R, [Ref, P(Ref)]),
        "SUModelRelease": (R, [P(Ref)]),
        "SUEntitiesGetNumFaces": (R, [Ref, P(S)]),
        "SUEntitiesGetFaces": (R, [Ref, S, P(Ref), P(S)]),
        "SUEntitiesGetNumGroups": (R, [Ref, P(S)]),
        "SUEntitiesGetGroups": (R, [Ref, S, P(Ref), P(S)]),
        "SUEntitiesGetNumInstances": (R, [Ref, P(S)]),
        "SUEntitiesGetInstances": (R, [Ref, S, P(Ref), P(S)]),
        "SUGroupGetName": (R, [Ref, P(Ref)]),
        "SUGroupGetTransform": (R, [Ref, P(Transformation)]),
        "SUGroupGetEntities": (R, [Ref, P(Ref)]),
        "SUGroupToDrawingElement": (Ref, [Ref]),
        "SUComponentInstanceGetName": (R, [Ref, P(Ref)]),
        "SUComponentInstanceGetTransform": (R, [Ref, P(Transformation)]),
        "SUComponentInstanceGetDefinition": (R, [Ref, P(Ref)]),
        "SUComponentInstanceToDrawingElement": (Ref, [Ref]),
        "SUComponentDefinitionGetName": (R, [Ref, P(Ref)]),
        "SUComponentDefinitionGetEntities": (R, [Ref, P(Ref)]),
        "SUFaceToDrawingElement": (Ref, [Ref]),
        "SUFaceGetFrontMaterial": (R, [Ref, P(Ref)]),
        "SUDrawingElementGetLayer": (R, [Ref, P(Ref)]),
        "SUDrawingElementGetHidden": (R, [Ref, P(C.c_bool)]),
        "SUDrawingElementGetMaterial": (R, [Ref, P(Ref)]),
        "SULayerGetName": (R, [Ref, P(Ref)]),
        "SULayerGetVisibility": (R, [Ref, P(C.c_bool)]),
        "SUMaterialGetColor": (R, [Ref, P(Color)]),
        "SUMaterialGetName": (R, [Ref, P(Ref)]),
        "SUMeshHelperCreate": (R, [P(Ref), Ref]),
        "SUMeshHelperRelease": (R, [P(Ref)]),
        "SUMeshHelperGetNumVertices": (R, [Ref, P(S)]),
        "SUMeshHelperGetNumTriangles": (R, [Ref, P(S)]),
        "SUMeshHelperGetVertices": (R, [Ref, S, P(Point3D), P(S)]),
        "SUMeshHelperGetVertexIndices": (R, [Ref, S, P(S), P(S)]),
        "SUStringCreate": (R, [P(Ref)]),
        "SUStringRelease": (R, [P(Ref)]),
        "SUStringGetUTF8Length": (R, [Ref, P(S)]),
        "SUStringGetUTF8": (R, [Ref, S, C.c_char_p, P(S)]),
    }
    for name, (res, args) in sig.items():
        f = getattr(lib, name)
        f.restype = res
        f.argtypes = args


# --------------------------------------------------------------------------------------------------------------
# Reader
# --------------------------------------------------------------------------------------------------------------

class _Reader:
    def __init__(self, lib: C.CDLL):
        self.L = lib
        # A component placed 600 times has one entities collection: read its faces once (local frame), reuse them.
        self.def_cache: dict[tuple[int, tuple], tuple[np.ndarray, np.ndarray]] = {}
        self.layers: dict[int, tuple[bool, Optional[str]]] = {}  # tag pointer -> (visible, name)
        self.colours: dict[int, Optional[tuple]] = {}  # material pointer -> (colour, name)

    def string(self, getter, ref: Ref) -> str:
        s = Ref()
        self.L.SUStringCreate(C.byref(s))
        try:
            if getter(ref, C.byref(s)) != 0:
                return ""
            n = S()
            self.L.SUStringGetUTF8Length(s, C.byref(n))
            buf = C.create_string_buffer(n.value + 1)
            out = S()
            self.L.SUStringGetUTF8(s, n.value + 1, buf, C.byref(out))
            return buf.value.decode("utf-8", "replace")
        finally:
            self.L.SUStringRelease(C.byref(s))

    def listed(self, count_fn, get_fn, ents: Ref) -> list[Ref]:
        n = S()
        if count_fn(ents, C.byref(n)) != 0 or not n.value:
            return []
        arr = (Ref * n.value)()
        got = S()
        get_fn(ents, n.value, arr, C.byref(got))
        return list(arr[: got.value])

    def element(self, el: Ref) -> tuple[bool, Optional[str], Optional[tuple]]:
        """(visible, tag name, own material (colour, name)) of a drawing element."""
        hidden = C.c_bool(False)
        self.L.SUDrawingElementGetHidden(el, C.byref(hidden))
        tag = None
        visible = not hidden.value
        layer = Ref()
        if self.L.SUDrawingElementGetLayer(el, C.byref(layer)) == 0 and layer.ptr:
            if layer.ptr not in self.layers:
                vis = C.c_bool(True)
                self.L.SULayerGetVisibility(layer, C.byref(vis))
                name = self.string(self.L.SULayerGetName, layer)
                self.layers[layer.ptr] = (vis.value, None if name.strip().lower() in _UNTAGGED else name)
            vis_, tag = self.layers[layer.ptr]
            visible = visible and vis_
        colour = None
        mat = Ref()
        if self.L.SUDrawingElementGetMaterial(el, C.byref(mat)) == 0 and mat.ptr:
            colour = self.colour(mat)
        return visible, tag, colour

    def colour(self, mat: Ref) -> Optional[tuple]:
        if mat.ptr not in self.colours:
            col = Color()
            ok = self.L.SUMaterialGetColor(mat, C.byref(col)) == 0
            self.colours[mat.ptr] = ((col.red, col.green, col.blue, col.alpha or 255), self.string(self.L.SUMaterialGetName, mat)) if ok else None
        return self.colours[mat.ptr]

    def face_tris(self, face: Ref, inherited: tuple) -> tuple[np.ndarray, tuple]:
        mesh = Ref()
        if self.L.SUMeshHelperCreate(C.byref(mesh), face) != 0:
            return np.zeros((0, 3, 3)), inherited
        try:
            nv, nt = S(), S()
            self.L.SUMeshHelperGetNumVertices(mesh, C.byref(nv))
            self.L.SUMeshHelperGetNumTriangles(mesh, C.byref(nt))
            if not nv.value or not nt.value:
                return np.zeros((0, 3, 3)), inherited
            pts = (Point3D * nv.value)()
            got = S()
            self.L.SUMeshHelperGetVertices(mesh, nv.value, pts, C.byref(got))
            idx = (S * (nt.value * 3))()
            self.L.SUMeshHelperGetVertexIndices(mesh, nt.value * 3, idx, C.byref(got))
            v = np.frombuffer(pts, dtype=np.float64).reshape(-1, 3)  # Point3D is three doubles
            tris = v[np.frombuffer(idx, dtype=np.uint64, count=got.value).astype(np.int64).reshape(-1, 3)]
        finally:
            self.L.SUMeshHelperRelease(C.byref(mesh))
        colour = inherited
        mat = Ref()
        if self.L.SUFaceGetFrontMaterial(face, C.byref(mat)) == 0 and mat.ptr:
            colour = self.colour(mat) or colour
        return tris, colour

    def loose(self, ents: Ref, colour: tuple) -> tuple[np.ndarray, np.ndarray, set[str]]:
        """Faces directly in an entities collection, in that collection's local frame (cached per collection)."""
        key = (ents.ptr, colour)
        if key not in self.def_cache:
            self.def_cache[key] = self._loose(ents, colour)
        return self.def_cache[key]

    def _loose(self, ents: Ref, colour: tuple) -> tuple[np.ndarray, np.ndarray, set[str]]:
        ts, cs, names = [], [], set()
        for f in self.listed(self.L.SUEntitiesGetNumFaces, self.L.SUEntitiesGetFaces, ents):
            visible, _, _ = self.element(self.L.SUFaceToDrawingElement(f))
            if not visible:
                continue
            t, c = self.face_tris(f, colour)
            if len(t):
                ts.append(t)
                cs.append(np.tile(np.array(c[0], np.uint8), (len(t), 1)))
                names.add(c[1])
        names.discard("")
        if not ts:
            return np.zeros((0, 3, 3)), np.zeros((0, 4), np.uint8), names
        return np.concatenate(ts), np.concatenate(cs), names

    def entities(self, ents: Ref, world: np.ndarray, colour: tuple, depth: int, into: Node) -> None:
        if depth > 48:
            return
        t, c, into.materials = self.loose(ents, colour)
        if len(t):
            into.tris = apply(world, t)
            into.rgba = c
        for gi, g in enumerate(self.listed(self.L.SUEntitiesGetNumGroups, self.L.SUEntitiesGetGroups, ents)):
            visible, tag, own = self.element(self.L.SUGroupToDrawingElement(g))
            if not visible:
                continue
            tr = Transformation()
            self.L.SUGroupGetTransform(g, C.byref(tr))
            sub_ents = Ref()
            self.L.SUGroupGetEntities(g, C.byref(sub_ents))
            node = Node(name=self.string(self.L.SUGroupGetName, g), tag=tag, src=f"{into.src}/g{gi}".lstrip("/"))
            self.entities(sub_ents, world @ _matrix(tr), own or colour, depth + 1, node)
            into.children.append(node)
        for ii, inst in enumerate(self.listed(self.L.SUEntitiesGetNumInstances, self.L.SUEntitiesGetInstances, ents)):
            visible, tag, own = self.element(self.L.SUComponentInstanceToDrawingElement(inst))
            if not visible:
                continue
            tr = Transformation()
            self.L.SUComponentInstanceGetTransform(inst, C.byref(tr))
            d = Ref()
            self.L.SUComponentInstanceGetDefinition(inst, C.byref(d))
            name = self.string(self.L.SUComponentInstanceGetName, inst) or self.string(self.L.SUComponentDefinitionGetName, d)
            sub_ents = Ref()
            self.L.SUComponentDefinitionGetEntities(d, C.byref(sub_ents))
            node = Node(name=name, tag=tag, src=f"{into.src}/i{ii}".lstrip("/"))
            self.entities(sub_ents, world @ _matrix(tr), own or colour, depth + 1, node)
            into.children.append(node)


def _matrix(t: Transformation) -> np.ndarray:
    return np.array(t.values, float).reshape(4, 4).T  # column-major → row-major


# One SketchUp SDK session at a time in this process. Every read or export runs SUInitialize … SUTerminate, and the
# server reads uploads on worker threads: two at once (the app can send a model twice in quick succession) let one
# terminate the SDK under the other, which crashes the whole server. The locale it changes is process-wide too.
SDK_LOCK = threading.Lock()


def load_skp(data: bytes) -> tuple[Node, np.ndarray]:
    # The SDK switches the process to the plain C locale while it reads a model, after which Python reads any text
    # (a client form's contract, JSON) as ASCII. Put the locale back however the read ends.
    with SDK_LOCK:
        saved = locale.setlocale(locale.LC_ALL)
        try:
            return _load_skp(data)
        finally:
            locale.setlocale(locale.LC_ALL, saved)


def _load_skp(data: bytes) -> tuple[Node, np.ndarray]:
    lib = library()
    if lib is None:
        raise ImportFailure(501, HELP)
    version = skp_version(data)
    with tempfile.NamedTemporaryFile(suffix=".skp", delete=False) as f:
        f.write(data)
        path = f.name
    lib.SUInitialize()
    model = Ref()
    try:
        res = lib.SUModelCreateFromFile(C.byref(model), path.encode())
        if res != 0 or not model.ptr:
            newer = f" It was saved by SketchUp {version.split('.')[0]}; the SDK must be that version or newer." if version else ""
            raise ImportFailure(422, f"The SketchUp SDK could not open this file (error {res}).{newer}")
        ents = Ref()
        lib.SUModelGetEntities(model, C.byref(ents))
        root = Node(name="")
        _Reader(lib).entities(ents, np.eye(4), (DEFAULT_RGBA, ""), 0, root)
        return root, frame(INCH, "Z")  # SketchUp works internally in inches, Z up
    finally:
        if model.ptr:
            lib.SUModelRelease(C.byref(model))
        lib.SUTerminate()
        try:
            os.unlink(path)
        except OSError:
            pass
