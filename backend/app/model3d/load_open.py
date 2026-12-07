"""Open 3D formats → Node tree: COLLADA (.dae, SketchUp's own export), glTF / GLB, OBJ.

COLLADA is walked with pycollada directly so node names, nested groups, component instances (instance_node), the
file's unit and its up axis all survive; trimesh's own COLLADA loader flattens them away.
"""
from __future__ import annotations

import io
import json
import re
from typing import Optional

import numpy as np

from app.importers.common import ImportFailure

from .tree import DEFAULT_RGBA, Node, apply, frame


def _rgba(c) -> tuple[int, int, int, int]:
    try:
        vals = [float(v) for v in c][:4]
    except (TypeError, ValueError):
        return DEFAULT_RGBA
    if len(vals) == 3:
        vals.append(1.0)
    if max(vals) > 1.0:  # already 0-255
        return tuple(int(max(0, min(255, v))) for v in vals)  # type: ignore[return-value]
    return tuple(int(round(max(0.0, min(1.0, v)) * 255)) for v in vals)  # type: ignore[return-value]


# --------------------------------------------------------------------------------------------------------------
# COLLADA
# --------------------------------------------------------------------------------------------------------------

def load_dae(data: bytes) -> tuple[Node, np.ndarray]:
    import collada
    from collada import scene as cs

    try:
        doc = collada.Collada(io.BytesIO(data), ignore=[collada.common.DaeUnsupportedError, collada.common.DaeBrokenRefError])
    except Exception as exc:  # noqa: BLE001 - any pycollada failure means "can't read"
        raise ImportFailure(422, f"The COLLADA (.dae) file could not be read: {exc}")
    if doc.scene is None:
        raise ImportFailure(422, "The COLLADA file has no scene.")

    unit = float(getattr(doc.assetInfo, "unitmeter", None) or 1.0)
    up = str(getattr(doc.assetInfo, "upaxis", "Y_UP") or "Y_UP")[0].upper()

    def colour(mat) -> tuple[int, int, int, int]:
        eff = getattr(mat, "effect", None)
        d = getattr(eff, "diffuse", None) if eff is not None else None
        if d is None or not hasattr(d, "__iter__"):  # a texture (Map): no single colour
            return DEFAULT_RGBA
        return _rgba(d)

    def geom_tris(gnode, world: np.ndarray, mats: set) -> tuple[list[np.ndarray], list[np.ndarray]]:
        symbols = {m.symbol: m.target for m in getattr(gnode, "materials", [])}
        ts, cs_ = [], []
        for prim in gnode.geometry.primitives:
            try:
                tri = prim if prim.__class__.__name__ == "TriangleSet" else prim.triangleset()
            except Exception:  # noqa: BLE001 - lines / unsupported primitives
                continue
            if tri.vertex is None or tri.vertex_index is None or not len(tri.vertex_index):
                continue
            t = np.asarray(tri.vertex, float)[np.asarray(tri.vertex_index).reshape(-1, 3)]
            ts.append(apply(world, t))
            c = colour(symbols.get(prim.material)) if prim.material in symbols else DEFAULT_RGBA
            cs_.append(np.tile(np.array(c, np.uint8), (len(t), 1)))
            mats.add(getattr(symbols.get(prim.material), "name", None))
        return ts, cs_

    def visit(n, parent: np.ndarray, depth: int) -> Optional[Node]:
        if depth > 64:
            return None
        if isinstance(n, cs.NodeNode):  # <instance_node>: a component instance pointing at a library node
            return visit(n.node, parent, depth + 1)
        if not isinstance(n, cs.Node):
            return None
        world = parent @ (np.asarray(n.matrix, float) if n.matrix is not None else np.eye(4))
        out = Node(name=n.name or n.id or "")
        ts, cl = [], []
        for ch in n.children:
            if isinstance(ch, cs.GeometryNode):
                a, b = geom_tris(ch, world, out.materials)
                ts += a
                cl += b
            else:
                sub = visit(ch, world, depth + 1)
                if sub is not None:
                    # an unnamed wrapper around one named node collapses into it
                    out.children.append(sub)
        if ts:
            out.tris = np.concatenate(ts)
            out.rgba = np.concatenate(cl)
        out.materials.discard(None)
        return out

    root = Node(name="")
    for n in doc.scene.nodes:
        sub = visit(n, np.eye(4), 0)
        if sub is not None:
            root.children.append(sub)
    return root, frame(unit, up)


# --------------------------------------------------------------------------------------------------------------
# glTF / GLB / OBJ via trimesh
# --------------------------------------------------------------------------------------------------------------

def _trimesh_colours(geom) -> np.ndarray:
    n = len(geom.faces)
    vis = getattr(geom, "visual", None)
    try:
        if vis is not None and vis.kind == "face":
            return np.asarray(vis.face_colors, np.uint8)[:, :4]
        mat = getattr(vis, "material", None)
        if mat is not None:
            c = getattr(mat, "baseColorFactor", None)
            if c is None:
                c = getattr(mat, "main_color", None)
            if c is None:
                c = getattr(mat, "diffuse", None)
            if c is not None:
                return np.tile(np.array(_rgba(c), np.uint8), (n, 1))
    except Exception:  # noqa: BLE001
        pass
    return np.tile(np.array(DEFAULT_RGBA, np.uint8), (n, 1))


def _from_trimesh_scene(scene) -> Node:
    import trimesh

    g = scene.graph
    children = g.transforms.children
    nodes: dict[str, Node] = {}

    def build(name: str, depth: int) -> Node:
        node = Node(name="" if name == g.base_frame else name)
        if depth > 64:
            return node
        try:
            world, geom_name = g[name]
        except Exception:  # noqa: BLE001
            world, geom_name = np.eye(4), None
        if geom_name is not None and geom_name in scene.geometry:
            geom = scene.geometry[geom_name]
            if isinstance(geom, trimesh.Trimesh) and len(geom.faces):
                tris = np.asarray(geom.vertices, float)[np.asarray(geom.faces)]
                node.tris = apply(np.asarray(world, float), tris)
                node.rgba = _trimesh_colours(geom)
                mat = getattr(getattr(geom.visual, "material", None), "name", None)
                if mat:
                    node.materials.add(mat)
        for ch in children.get(name, []):
            node.children.append(build(ch, depth + 1))
        nodes[name] = node
        return node

    return build(g.base_frame, 0)


def load_gltf(data: bytes, binary: bool) -> tuple[Node, np.ndarray]:
    import trimesh

    if not binary:
        try:
            doc = json.loads(data)
        except ValueError as exc:
            raise ImportFailure(422, f"The .gltf file is not valid JSON: {exc}")
        for b in doc.get("buffers", []) + doc.get("images", []):
            uri = b.get("uri")
            if uri and not uri.startswith("data:"):
                raise ImportFailure(422, "This .gltf file points to separate files (.bin or textures) that were not uploaded. Export a single .glb file instead.")
    try:
        scene = trimesh.load(io.BytesIO(data), file_type="glb" if binary else "gltf", force="scene", process=False)
    except Exception as exc:  # noqa: BLE001
        raise ImportFailure(422, f"The glTF file could not be read: {exc}")
    return _from_trimesh_scene(scene), frame(1.0, "Y")  # glTF is metres, Y up, by specification


_MESH_LEAF = re.compile(r"^Mesh\d+$")


def _obj_path_tree(text: str) -> Optional[Node]:
    """SketchUp's OBJ export names each `g` by its full path, leaf first: "Mesh9 Group30 Component_247_4 Group2 Model".
    Rebuild that tree, each node named by its own segment, so groups and components survive as in the .skp: the
    "MeshN" leaf's faces belong to the group above it and the root ("Model") is the scene. None when the `g` lines
    are not such paths (any other OBJ is read by trimesh as before)."""
    paths = [ln.split()[1:] for ln in re.findall(r"^g[ \t]+\S.*$", text, re.M)]
    if not paths or any(len(p) < 2 for p in paths) or len({p[-1] for p in paths}) != 1:
        return None
    verts: list[list[str]] = []
    faces: dict[tuple[str, ...], list[list[int]]] = {}
    order: list[tuple[str, ...]] = []
    cur: tuple[str, ...] = ()
    mats: dict[tuple[str, ...], set[str]] = {}
    mat = ""
    for line in text.splitlines():
        tok = line.split()
        if not tok:
            continue
        if tok[0] == "v":
            verts.append(tok[1:4])
        elif tok[0] == "f" and len(tok) >= 4:
            n = len(verts)
            idx = [int(t.split("/")[0]) for t in tok[1:]]
            idx = [i - 1 if i > 0 else n + i for i in idx]
            if mat:
                mats.setdefault(cur, set()).add(mat)
            faces.setdefault(cur, []).extend([idx[0], idx[k], idx[k + 1]] for k in range(1, len(idx) - 1))
        elif tok[0] == "usemtl" and len(tok) > 1:
            mat = tok[1]  # stays in force across `g` lines, as OBJ says
        elif tok[0] == "g":
            p = tok[1:-1]  # drop the root
            if p and _MESH_LEAF.match(p[0]):
                p = p[1:]
            cur = tuple(reversed(p))
            if cur not in faces:
                faces[cur] = []
                order.append(cur)
    if not verts:
        return None
    v = np.asarray(verts, float)
    root = Node(name="")
    nodes: dict[tuple[str, ...], Node] = {(): root}
    for key in [()] + order:
        for i in range(1, len(key) + 1):
            if key[:i] not in nodes:
                nodes[key[:i]] = Node(name=key[i - 1])
                nodes[key[:i - 1]].children.append(nodes[key[:i]])
        nodes[key].materials |= mats.get(key, set())
        f = faces.get(key)
        if f:
            nodes[key].tris = v[np.asarray(f)]
            nodes[key].rgba = np.tile(np.array(DEFAULT_RGBA, np.uint8), (len(f), 1))
    return root


def load_obj(data: bytes) -> tuple[Node, np.ndarray]:
    import trimesh

    try:
        root = _obj_path_tree(data.decode("utf-8", "ignore"))
        if root is None:
            # The .mtl is never uploaded and trimesh drops `usemtl` names without one: give it one naming each material
            # (in the default colour), so the names reach the escalator check.
            names = sorted(set(re.findall(rb"^usemtl[ \t]+(\S+)", data, re.M)))
            mtl = b"".join(b"newmtl %s\nKd %.3f %.3f %.3f\n" % (n, *(v / 255 for v in DEFAULT_RGBA[:3])) for n in names)
            scene = trimesh.load(io.BytesIO(b"mtllib retailtwin.mtl\n" + data), file_type="obj", force="scene", process=False, split_object=True,
                                 group_material=False, resolver=trimesh.resolvers.ZipResolver({"retailtwin.mtl": mtl}))
            root = _from_trimesh_scene(scene)
    except Exception as exc:  # noqa: BLE001
        raise ImportFailure(422, f"The OBJ file could not be read: {exc}")
    tris, _ = root.all_tris()
    if not len(tris):
        raise ImportFailure(422, "No geometry was found in this OBJ file.")
    # OBJ has no units or up axis. Up: the shorter of Y and Z (a store is wider than it is tall). Units: the first of
    # m, mm, cm, in that makes the longest side a plausible store (3-400 m).
    ext = np.ptp(tris.reshape(-1, 3), axis=0)
    up = "Y" if ext[1] <= ext[2] else "Z"
    longest = max(ext[0], ext[2] if up == "Y" else ext[1])
    scale = next((s for s in (1.0, 0.001, 0.01, 0.0254) if 3 <= longest * s <= 400), 1.0)
    return root, frame(scale, up)
