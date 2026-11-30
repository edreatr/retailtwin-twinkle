"""A minimal GLB (binary glTF 2.0) writer: named nodes, one mesh each, one primitive per colour, no transforms.

Positions are already in the frame the app's three.js scene uses (metres, Y up). Normals are left out on purpose:
the viewer shades faces flat, which matches SketchUp's look and keeps files about a third smaller.
"""
from __future__ import annotations

import json
import struct
from dataclasses import dataclass, field

import numpy as np


@dataclass
class MeshNode:
    name: str
    tris: np.ndarray  # (n, 3, 3) float, node-local
    rgba: np.ndarray  # (n, 4) uint8
    extras: dict = field(default_factory=dict)


def _pad(b: bytes, fill: bytes) -> bytes:
    return b + fill * ((4 - len(b) % 4) % 4)


def shared_vertices(pts: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """(unique vertices, index of each input vertex): like np.unique(axis=0), but a fast integer sort on the float
    bits instead of a row-wise one (that took half the import time of a 10 M-triangle model)."""
    b = np.ascontiguousarray(pts, np.float32).view(np.uint32).reshape(-1, 3)
    k1 = (b[:, 0].astype(np.uint64) << np.uint64(32)) | b[:, 1].astype(np.uint64)
    k2 = b[:, 2]
    order = np.lexsort((k2, k1))
    s1, s2 = k1[order], k2[order]
    new = np.empty(len(order), bool)
    new[:1] = True
    new[1:] = (s1[1:] != s1[:-1]) | (s2[1:] != s2[:-1])
    inv = np.empty(len(order), np.int64)
    inv[order] = np.cumsum(new) - 1
    return pts[order[new]], inv


def write_glb(nodes: list[MeshNode], extras: dict | None = None) -> bytes:
    bin_parts: list[bytes] = []
    offset = 0
    views, accessors, meshes, gnodes, materials = [], [], [], [], []
    mat_index: dict[tuple, int] = {}

    def add_view(data: bytes, target: int) -> int:
        nonlocal offset
        data = _pad(data, b"\x00")
        views.append({"buffer": 0, "byteOffset": offset, "byteLength": len(data), "target": target})
        bin_parts.append(data)
        offset += len(data)
        return len(views) - 1

    def material(c: tuple) -> int:
        if c not in mat_index:
            r, g, b, a = (v / 255 for v in c)
            m = {"pbrMetallicRoughness": {"baseColorFactor": [r, g, b, a], "metallicFactor": 0.0, "roughnessFactor": 0.85}, "doubleSided": True}
            if a < 0.99:
                m["alphaMode"] = "BLEND"
            mat_index[c] = len(materials)
            materials.append(m)
        return mat_index[c]

    for n in nodes:
        if not len(n.tris):
            continue
        prims = []
        packed, which = np.unique(np.ascontiguousarray(n.rgba, np.uint8).view(np.uint32).reshape(-1), return_inverse=True)
        keys = packed.view(np.uint8).reshape(-1, 4)  # one RGBA colour per uint32: a fast 1-D unique
        which = which.reshape(-1)
        for k, key in enumerate(keys):
            c = tuple(int(v) for v in key)
            tris = n.tris[which == k].astype(np.float32)
            # Share identical vertices within the primitive (SketchUp faces share corners).
            pts = tris.reshape(-1, 3)
            uniq, inv = shared_vertices(pts)
            idx = inv.astype(np.uint32)
            pv = add_view(uniq.astype(np.float32).tobytes(), 34962)
            accessors.append({"bufferView": pv, "componentType": 5126, "count": int(len(uniq)), "type": "VEC3",
                              "min": [float(v) for v in uniq.min(axis=0)], "max": [float(v) for v in uniq.max(axis=0)]})
            pa = len(accessors) - 1
            iv = add_view(idx.tobytes(), 34963)
            accessors.append({"bufferView": iv, "componentType": 5125, "count": int(len(idx)), "type": "SCALAR"})
            prims.append({"attributes": {"POSITION": pa}, "indices": len(accessors) - 1, "material": material(c)})
        meshes.append({"name": n.name, "primitives": prims})
        node = {"name": n.name, "mesh": len(meshes) - 1}
        if n.extras:
            node["extras"] = n.extras
        gnodes.append(node)

    doc = {
        "asset": {"version": "2.0", "generator": "Retail Twin model import"},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(gnodes))), **({"extras": extras} if extras else {})}],
        "nodes": gnodes,
        "meshes": meshes,
        "materials": materials,
        "accessors": accessors,
        "bufferViews": views,
        "buffers": [{"byteLength": offset}],
    }
    if not gnodes:
        for k in ("nodes", "meshes", "materials", "accessors", "bufferViews"):
            doc.pop(k)
        doc["buffers"] = []
    js = _pad(json.dumps(doc, separators=(",", ":")).encode(), b" ")
    binary = b"".join(bin_parts)
    chunks = struct.pack("<I4s", len(js), b"JSON") + js
    if binary:
        chunks += struct.pack("<I4s", len(binary), b"BIN\x00") + binary
    return struct.pack("<4sII", b"glTF", 2, 12 + len(chunks)) + chunks


def read_glb_json(data: bytes) -> dict:
    """The JSON chunk of a GLB (used by tests and to read the embedded import result)."""
    magic, _, _ = struct.unpack_from("<4sII", data, 0)
    assert magic == b"glTF"
    n, kind = struct.unpack_from("<I4s", data, 12)
    assert kind == b"JSON"
    return json.loads(data[20: 20 + n])
