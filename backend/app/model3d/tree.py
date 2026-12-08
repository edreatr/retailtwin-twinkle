"""The common shape every 3D loader produces: a tree of named nodes holding world-space triangles.

Loaders (SketchUp SDK, COLLADA, glTF/GLB, OBJ) all return a `Node` tree in the file's own frame and units, plus the
4x4 matrix that converts that frame to the canonical one: metres, Z up, X east, Y north (SketchUp's convention).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Iterator, Optional

import numpy as np

DEFAULT_RGBA = (225, 225, 222, 255)


@dataclass
class Node:
    name: str
    tag: Optional[str] = None  # SketchUp tag / layer, when the format keeps it
    tris: np.ndarray = field(default_factory=lambda: np.zeros((0, 3, 3)))  # (n, 3, 3) world space
    rgba: np.ndarray = field(default_factory=lambda: np.zeros((0, 4), np.uint8))  # (n, 4) per triangle
    children: list["Node"] = field(default_factory=list)
    # Where it is in the source file (SketchUp only): the group / component index at each level, e.g. "g3/i12".
    src: str = ""
    materials: set[str] = field(default_factory=set)  # names of the materials on this node's own faces

    def walk(self) -> Iterator["Node"]:
        yield self
        for c in self.children:
            yield from c.walk()

    def all_tris(self) -> tuple[np.ndarray, np.ndarray]:
        ts = [n.tris for n in self.walk() if len(n.tris)]
        cs = [n.rgba for n in self.walk() if len(n.tris)]
        if not ts:
            return np.zeros((0, 3, 3)), np.zeros((0, 4), np.uint8)
        return np.concatenate(ts), np.concatenate(cs)

    def triangle_count(self) -> int:
        return sum(len(n.tris) for n in self.walk())


def transform(node: Node, m: np.ndarray) -> None:
    """Apply a 4x4 matrix to every triangle in the tree, in place."""
    for n in node.walk():
        if len(n.tris):
            pts = n.tris.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]
            n.tris = pts.reshape(-1, 3, 3)


def apply(m: np.ndarray, tris: np.ndarray) -> np.ndarray:
    if not len(tris):
        return tris.reshape(0, 3, 3)
    return (tris.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]).reshape(-1, 3, 3)


def frame(scale: float, up: str) -> np.ndarray:
    """File frame → canonical (metres, Z up). `up` is the file's up axis: 'Z' (SketchUp, COLLADA Z_UP) or 'Y' (glTF)."""
    m = np.eye(4) * scale
    m[3, 3] = 1
    if up == "Y":  # glTF: X right, Y up, Z toward the viewer → canonical X east, Y north (= −Z), Z up (= Y)
        r = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1]], float)
        m = r @ m
    elif up == "X":
        r = np.array([[0, -1, 0, 0], [0, 0, -1, 0], [1, 0, 0, 0], [0, 0, 0, 1]], float)
        m = r @ m
    return m
