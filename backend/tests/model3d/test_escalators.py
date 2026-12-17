"""Escalators in a 3D model: found by name, by an `escalat*` material or by shape; each end on the imported
floor becomes an Entrance & exit ("Escalator N", source "escalator"); the escalator body stays shell and its run is
blocked for walking. S1 is the synthetic store in fixtures/client_store; the client OBJ test needs RETAILTWIN_TEST_OBJ."""
import io
import json
import math
import os
from pathlib import Path

import numpy as np
import pytest
import trimesh

from app.model3d import build, load_open

from . import shop

STORE = Path(__file__).resolve().parents[3] / "fixtures" / "client_store"
S1 = (STORE / "S1_store.obj").read_text()
EXPECTED = json.loads((STORE / "S1.expected.json").read_text())


def landings(r):
    return [o for o in r.floorPlan.objects if o.kind == "entrance" and o.source == "escalator"]


def blocks(r):
    return [o for o in r.floorPlan.objects if o.kind == "wall" and o.source == "escalator"]


def inside(o, x, y):
    t = math.radians(o.rotation)
    dx, dy = x - o.x, y - o.y
    return abs(dx * math.cos(t) + dy * math.sin(t)) <= o.width / 2 and abs(-dx * math.sin(t) + dy * math.cos(t)) <= o.depth / 2


def s1(text=S1):
    r, _ = build(text.encode(), "S1_store.obj")
    return r


def test_s1_escalators_become_entrances_at_their_landings():
    r = s1()
    got = landings(r)
    assert [o.name for o in got] == ["Escalator 1", "Escalator 2"]
    for e in EXPECTED["escalators"]:
        want = e["landing_on_L3"]
        near = min(got, key=lambda o: math.hypot(o.x - want["x"], o.y - want["y"]))
        assert math.hypot(near.x - want["x"], near.y - want["y"]) <= 0.5, (e["model_group"], near)
        assert near.width == pytest.approx(want["width_m"], abs=0.05)
        assert near.locked and near.permanent
    # the main entrance in the outer wall is still promoted (escalators are added after that step)
    main = [o for o in r.floorPlan.objects if o.kind == "entrance" and o.source is None]
    assert any(abs(o.x - 5.5) < 0.3 and abs(o.y - 19.9) < 0.3 for o in main)
    assert not any("No entrance" in w for w in r.warnings)
    # the bodies stay in the shell: no furniture made of them
    assert not any(o.mesh is not None and 10.5 < o.x < 20.5 and 8 < o.y < 12 for o in r.floorPlan.objects)


def test_s1_escalator_runs_are_blocked_but_not_their_landings():
    r = s1()
    b = blocks(r)
    assert len(b) == 2
    for x in np.arange(11.6, 19.4, 0.5):  # along both runs
        assert any(inside(o, x, 9.0) for o in b) and any(inside(o, x, 11.0) for o in b), x
    for e in landings(r):
        assert not any(inside(o, e.x, e.y) for o in b)


def test_escalator_found_by_shape_alone_and_a_stair_is_not():
    # Group14 with its material renamed: still found by its shape
    r = s1(S1.replace("Group14 Model\nusemtl Escalator_Stripes", "Group14 Model\nusemtl Metal"))
    assert len(landings(r)) == 2
    # a group named "Stair" stays shell with no landing, whatever its material
    assert len(landings(s1(S1.replace("Group14 Model", "Stair_01 Model")))) == 1


def materials(root):
    return set().union(*(n.materials for n in root.walk()))


def test_loaders_keep_material_names():
    root, _ = load_open.load_obj(S1.encode())  # SketchUp OBJ path tree
    g14 = next(n for n in root.walk() if n.name == "Group14")
    assert g14.materials == {"Escalator_Stripes"}
    assert {"mat3", "mat8"} <= materials(load_open.load_dae(shop.dae())[0])
    m = trimesh.creation.box((1, 1, 1))
    m.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(name="Escalator_Stripes"))
    glb = trimesh.Scene([m]).export(file_type="glb")
    assert "Escalator_Stripes" in materials(load_open.load_gltf(glb, binary=True)[0])
    plain = b"mtllib x.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nusemtl Escalator_Stripes\nf 1 2 3\nf 1 2 4\n"
    assert "Escalator_Stripes" in materials(load_open.load_obj(plain)[0])  # any other OBJ, read by trimesh


OBJ = os.environ.get("RETAILTWIN_TEST_OBJ", "")


@pytest.mark.skipif(not (OBJ and Path(OBJ).is_file()), reason="no local client OBJ")
def test_client_obj_gives_four_escalator_entrances():
    r, _ = build(Path(OBJ).read_bytes(), OBJ)
    got = landings(r)
    assert len(got) == 4 and all(o.width == pytest.approx(1.0, abs=0.05) for o in got)
    assert sum(o.x < 25 for o in got) == 2 and sum(o.x > 32 for o in got) == 2
    assert not any("No entrance" in w for w in r.warnings)
    for e in got:
        assert not any(inside(o, e.x, e.y) for o in blocks(r))
    shape_only, _ = build(Path(OBJ).read_bytes().replace(b"usemtl Escalator_Stripes", b"usemtl Metal"), OBJ)
    assert [(o.x, o.y) for o in landings(shape_only)] == [(o.x, o.y) for o in got]


SKP = os.environ.get("RETAILTWIN_TEST_SKP", "")


@pytest.mark.skipif(not (SKP and Path(SKP).is_file()), reason="no local SketchUp model")
def test_skp_keeps_material_names_and_finds_the_escalators():
    from app.model3d import load_skp

    if load_skp.library() is None:
        pytest.skip("SketchUp SDK not available")
    root, _ = load_skp.load_skp(Path(SKP).read_bytes())
    assert any("escalat" in m.lower() for m in materials(root))
    r, _ = build(Path(SKP).read_bytes(), SKP)
    assert len(landings(r)) == 4
