"""3D model import: SketchUp-style COLLADA, GLB, glTF and OBJ give the same plan, meshes line up with their objects,
people and ceilings are left out, and .skp without the SDK fails with a clear message."""
import io
import math
import struct

import numpy as np
import pytest
import trimesh
from fastapi.testclient import TestClient

from app.main import app
from app.model3d import build
from app.model3d.build import classify, merge_segments
from app.model3d.glb import read_glb_json

from . import shop

client = TestClient(app)


def kinds(r):
    out: dict[str, int] = {}
    for o in r.floorPlan.objects:
        out[o.kind] = out.get(o.kind, 0) + 1
    return out


def by_name(r, name):
    return next(o for o in r.floorPlan.objects if o.name == name)


@pytest.mark.parametrize("fmt", ["glb", "dae"])
def test_shop_becomes_walls_and_named_furniture(fmt):
    data = shop.glb() if fmt == "glb" else shop.dae()
    r, glb = build(data, f"shop.{fmt}")
    # the unnamed display table is named by its shape, and the two unnamed 1.2 m units inside the unnamed collection
    # group are gondolas by theirs
    assert kinds(r) == {"wall": 5, "gondola": 4, "counter": 1, "entrance": 1, "table": 1}
    assert r.model.format == fmt
    assert r.floorPlan.widthM == pytest.approx(12.2, abs=0.05) and r.floorPlan.depthM == pytest.approx(8.2, abs=0.05)
    g = by_name(r, "Gondola_01")
    assert (g.width, g.depth, g.height) == pytest.approx((2.4, 0.9, 1.5), abs=0.01)
    walls = [o for o in r.floorPlan.objects if o.kind == "wall"]
    assert all(w.height == pytest.approx(3.0, abs=0.01) for w in walls)  # measured, not the 3.2 m default
    assert sorted(round(w.width, 1) for w in walls) == [5.1, 5.1, 8.0, 8.0, 12.0]
    # the entrance sits in the south gap, at the bottom of the plan (y down)
    e = by_name(r, "Entrance Door")
    assert e.y == pytest.approx(max(w.y for w in walls), abs=0.05) and e.x == pytest.approx(6.1, abs=0.05)
    # the unnamed display table is named by its shape, so it needs no "(check)"; people and the ceiling are gone
    assert by_name(r, "Display table 1").confidence >= 0.6
    assert any("Left out 2" in w for w in r.warnings)
    assert not any("Laura" in o.name for o in r.floorPlan.objects)


def test_glb_holds_backdrop_and_one_node_per_mesh_object():
    r, glb = build(shop.glb(), "shop.glb")
    doc = read_glb_json(glb)
    names = [n["name"] for n in doc["nodes"]]
    assert names[0] == "backdrop"
    assert {o.mesh.node for o in r.floorPlan.objects if o.mesh} == set(names[1:])
    embedded = doc["scenes"][0]["extras"]["retailTwin"]
    assert embedded["model"]["format"] == "glb" and len(embedded["floorPlan"]["objects"]) == len(r.floorPlan.objects)
    # the backdrop has no ceiling: nothing in it is higher than the 3 m walls
    acc = doc["accessors"][doc["meshes"][0]["primitives"][0]["attributes"]["POSITION"]]
    assert max(max(doc["accessors"][p["attributes"]["POSITION"]]["max"][1] for p in doc["meshes"][0]["primitives"]), acc["max"][1]) <= 3.0 + 1e-6


def _mesh_points(glb: bytes, node: str) -> np.ndarray:
    doc = read_glb_json(glb)
    n_json = struct.unpack_from("<I", glb, 12)[0]
    bin_start = 20 + n_json + 8
    mi = next(n["mesh"] for n in doc["nodes"] if n["name"] == node)
    pts = []
    for p in doc["meshes"][mi]["primitives"]:
        a = doc["accessors"][p["attributes"]["POSITION"]]
        v = doc["bufferViews"][a["bufferView"]]
        pts.append(np.frombuffer(glb, np.float32, a["count"] * 3, bin_start + v["byteOffset"]).reshape(-1, 3))
    return np.concatenate(pts)


def test_rotated_part_mesh_lines_up_with_its_object():
    s = trimesh.Scene()
    walls = trimesh.util.concatenate([shop.box(10, 0.2, 3, 5, 0), shop.box(10, 0.2, 3, 5, 8), shop.box(0.2, 8, 3, 0, 4), shop.box(0.2, 8, 3, 10, 4)])
    g = shop.box(2.4, 0.9, 1.5, 0, 0)
    g.apply_transform(trimesh.transformations.rotation_matrix(math.radians(30), [0, 0, 1]))  # 30° anticlockwise seen from above
    g.apply_translation([5, 4, 0])
    up = trimesh.transformations.rotation_matrix(-np.pi / 2, [1, 0, 0])
    for name, m in (("Walls", walls), ("Gondola", g)):
        m = m.copy()
        m.apply_transform(up)
        s.add_geometry(m, node_name=name)
    r, glb = build(s.export(file_type="glb"), "rot.glb")
    o = by_name(r, "Gondola")
    assert (o.width, o.depth) == pytest.approx((2.4, 0.9), abs=0.01)
    assert o.rotation == pytest.approx(-30, abs=0.1)  # anticlockwise seen from above, as drawn
    # local mesh, placed like the 3D view does (group at x,y rotated by -rotation about the vertical), lands back on its footprint
    local = _mesh_points(glb, o.mesh.node)
    rr = math.radians(o.rotation)
    wx = o.x + local[:, 0] * math.cos(rr) - local[:, 2] * math.sin(rr)
    wz = o.y + local[:, 0] * math.sin(rr) + local[:, 2] * math.cos(rr)
    assert abs(np.abs(local[:, 0]).max() - 1.2) < 0.01 and abs(np.abs(local[:, 2]).max() - 0.45) < 0.01
    assert abs(wx.mean() - o.x) < 0.01 and abs(wz.mean() - o.y) < 0.01


def test_obj_and_gltf_read_the_same_model():
    s = trimesh.load(io.BytesIO(shop.glb()), file_type="glb", force="scene")
    gltf = s.export(file_type="gltf", embed_buffers=True) if "embed_buffers" in s.export.__code__.co_varnames else None
    r_glb, _ = build(shop.glb(), "shop.glb")
    if gltf is not None:
        data = gltf["model.gltf"] if isinstance(gltf, dict) else gltf
        r, _ = build(data if isinstance(data, bytes) else data.encode(), "shop.gltf")
        assert kinds(r) == kinds(r_glb)
    obj = s.export(file_type="obj")
    r_obj, _ = build(obj.encode() if isinstance(obj, str) else obj, "shop.obj")
    assert r_obj.model.format == "obj"
    assert r_obj.floorPlan.widthM == pytest.approx(12.2, abs=0.1)
    # SketchUp's own OBJ export (full-path `g` names): the same groups and components, so the same objects
    def objects(r):
        return sorted((o.kind, round(o.x, 2), round(o.y, 2), round(o.width, 2), round(o.depth, 2), round(o.height, 2), o.mesh is not None)
                      for o in r.floorPlan.objects)
    r_su, _ = build(shop.obj(), "shop.obj")
    r_dae, _ = build(shop.dae(), "shop.dae")
    assert objects(r_su) == objects(r_dae) == objects(r_glb)
    assert kinds(r_su)["gondola"] == 4 and kinds(r_su)["table"] == 1 and by_name(r_su, "Gondola_01").kind == "gondola"


def test_sketchup_obj_paths_become_a_tree():
    from app.model3d.load_open import load_obj

    root, _ = load_obj(shop.obj())
    top = {c.name: c for c in root.children}
    assert "Model" not in top and {"Fixtures", "Group_20", "Walls", "Laura"} <= set(top)
    assert [c.name for c in top["Group_20"].children] == ["Component_3_1", "Component_4_1"]
    gondola = next(c for c in top["Fixtures"].children if c.name == "Gondola_01")
    assert [c.name for c in gondola.children] == ["Gondola_2400"] and len(gondola.children[0].tris) == 12  # MeshN folds into its group


def test_gltf_with_external_buffers_asks_for_glb():
    from app.importers.common import ImportFailure

    with pytest.raises(ImportFailure, match="single .glb"):
        build(b'{"asset":{"version":"2.0"},"buffers":[{"uri":"model.bin","byteLength":10}]}', "m.gltf")


def test_classify_reads_architect_names():
    assert classify("Gondola_01", None) == "gondola"
    assert classify("WallShelf02", None) == "shelf"
    assert classify("Group#4", "Shelving") == "shelf"
    assert classify("Fixtures", None) == "container"
    assert classify("Laura", None) == "ignore"
    assert classify("Main Entrance", None) == "entrance"
    assert classify("Column 3", None) == "pillar"
    assert classify("Group#12", None) is None
    # 3D Warehouse people ("<Name> Standing 007") and stairs are never furniture
    assert classify("Svetlana Standing 007", None) == "ignore" and classify("Ebony Walking 001", None) == "ignore"
    assert classify("Free standing gondola", None) == "gondola"
    assert classify("Staircase", None) == "shell" and classify("Escalator 2", None) == "shell"


def test_merge_joins_triangle_pieces_of_one_face():
    out = merge_segments([((0, 0), (2, 0)), ((2, 0), (5, 0)), ((7, 0), (9, 0)), ((0, 1), (0, 4))])
    lens = sorted(round(math.dist(a, b), 3) for a, b in out)
    assert lens == [2.0, 3.0, 5.0]


def test_api_returns_glb_and_skp_without_sdk_is_explained(monkeypatch):
    res = client.post("/api/v1/import/model", files={"file": ("shop.dae", shop.dae(), "model/vnd.collada+xml")})
    assert res.status_code == 200 and res.headers["content-type"] == "model/gltf-binary"
    assert read_glb_json(res.content)["scenes"][0]["extras"]["retailTwin"]["model"]["format"] == "dae"

    from app.model3d import load_skp
    monkeypatch.setattr(load_skp, "library", lambda: None)
    skp = b"\xff\xfe\xff\x0eS\x00k\x00e\x00t\x00c\x00h\x00U\x00p\x00 \x00M\x00o\x00d\x00e\x00l\x00" + b"\x00" * 64
    res = client.post("/api/v1/import/model", files={"file": ("store.skp", skp, "application/octet-stream")})
    assert res.status_code == 501 and "SketchUp SDK" in res.json()["detail"]
    caps = client.get("/api/v1/import/model/capabilities").json()
    assert caps["skp"] is False and "skp" in caps["formats"]


def test_not_a_model_is_rejected():
    res = client.post("/api/v1/import/model", files={"file": ("notes.txt", b"hello there", "text/plain")})
    assert res.status_code == 415


def test_door_in_the_outer_wall_becomes_the_entrance_inner_doors_stay():
    s = trimesh.Scene()
    up = trimesh.transformations.rotation_matrix(-np.pi / 2, [1, 0, 0])
    walls = trimesh.util.concatenate([
        shop.box(12, 0.2, 3, 6, 8), shop.box(0.2, 8, 3, 0, 4), shop.box(0.2, 8, 3, 12, 4),
        shop.box(5.1, 0.2, 3, 2.55, 0), shop.box(5.1, 0.2, 3, 12 - 2.55, 0),       # south wall, gap 5.1-6.9
        shop.box(0.2, 3.6, 3, 8, 6.2), shop.box(0.2, 1.4, 3, 8, 0.8),             # partition at x=8, gap y 1.5-4.4
    ])
    for name, m in (("Walls", walls), ("Door A", shop.box(1.8, 0.1, 2.1, 6, 0)), ("Door B", shop.box(0.1, 0.9, 2.1, 8, 3.0))):
        m = m.copy()
        m.apply_transform(up)
        s.add_geometry(m, node_name=name)
    r, _ = build(s.export(file_type="glb"), "doors.glb")
    ents = [o for o in r.floorPlan.objects if o.kind == "entrance"]
    assert len(ents) == 1 and ents[0].x == pytest.approx(6.1, abs=0.1)  # the shopfront door
    assert ents[0].confidence < 0.6  # shown as "(check)"
    assert any(o.kind == "door" and abs(o.x - 8.1) < 0.2 for o in r.floorPlan.objects)  # the inner door stays a door
    assert any("as the entrance" in w for w in r.warnings) and not any("No entrance" in w for w in r.warnings)


UP = trimesh.transformations.rotation_matrix(-np.pi / 2, [1, 0, 0])


def nested_glb(items) -> bytes:
    """The shop's walls and floor plus `items`: (name, mesh in metres Z up or None for an empty group, parent or None)."""
    s = trimesh.Scene()
    room = [(n, m, None) for n, m, _ in shop.parts() if n in ("Walls", "Floor")]
    for name, m, parent in room + list(items):
        if m is None:
            s.graph.update(frame_to=name, frame_from=parent or s.graph.base_frame)
        else:
            m = m.copy()
            m.apply_transform(UP)
            s.add_geometry(m, node_name=name, geom_name=name + "-g", parent_node_name=parent)
    return s.export(file_type="glb")


def fixtures(r):
    return [o for o in r.floorPlan.objects if o.kind == "fixture"]


def furniture(r):
    return [o for o in r.floorPlan.objects if o.mesh is not None and not o.locked]


def test_oversized_unnamed_group_is_looked_inside():
    # SketchUp nests furniture in big unnamed collection groups: the collection is too big to be one piece of furniture
    data = nested_glb([
        ("Group#50", None, None),
        ("Group#51", shop.box(1.2, 0.8, 0.9, 2, 4), "Group#50"),
        ("Group#52", shop.box(1.2, 0.8, 0.9, 9, 4), "Group#50"),
        ("Plant 2", shop.box(0.5, 0.5, 1.0, 6, 6), "Group#50"),     # decor: never a fixture
        ("Pendant Lights", shop.box(0.4, 0.4, 0.2, 6, 4, 2.5), "Group#50"),
        ("Stairs", shop.box(1.2, 2.5, 2.8, 6, 2.5), "Group#50"),         # shell: never a fixture
        ("Zhou Standing 001", shop.box(0.5, 0.3, 1.7, 4, 6.5), "Group#50"),  # a person
        # an untagged staircase of loose steps from the level below: too big, looked inside, and a step is not furniture
        ("Group#53", None, "Group#50"),
        *[(f"Component#{90 + i}", shop.box(1.0, 0.42, 0.25, 10.8, 1.2 + 0.42 * i, 0.25 * i - 0.45), "Group#53") for i in range(14)],
    ])
    r, _ = build(data, "nested.glb")
    fx = furniture(r)
    assert sorted((round(o.x, 1), round(o.y, 1)) for o in fx) == [(2.1, 4.1), (9.1, 4.1)]
    assert all(o.mesh is not None and not o.locked and o.kind == "table" for o in fx)
    walls = sorted(round(o.width, 1) for o in r.floorPlan.objects if o.kind == "wall" and o.width > 4)
    assert walls == [5.1, 5.1, 8.0, 8.0, 12.0]  # the room's walls; the stair is shell, traced like one


def test_tall_unnamed_bay_up_to_3m_is_a_fixture_and_generic_names_are_numbered():
    data = nested_glb([
        ("Group#60", shop.box(1.0, 0.6, 2.9, 3, 6.5), None),   # 2.9 m wall bay: furniture
        ("Group#61", shop.box(1.0, 0.6, 3.2, 9, 6.5), None),   # 3.2 m: not one piece of furniture
        ("Group#62", shop.box(1.5, 0.2, 2.5, 10, 2.5), None),  # thin and tall: a partition
        ("Group#63", shop.box(1.2, 0.8, 0.9, 2, 2.5), None),
        ("Component#7", shop.box(1.0, 0.6, 1.2, 5, 4), None),  # two units end to end: one run
        ("Group#71", shop.box(1.0, 0.6, 1.2, 6, 4), None),
        ("Gondola_01", shop.box(2.4, 0.9, 1.5, 8, 4), None),   # a meaningful name is kept
    ])
    r, _ = build(data, "bays.glb")
    fx = [o for o in furniture(r) if o.name != "Gondola_01"]
    assert sorted(round(o.height, 1) for o in fx) == [0.9, 1.2, 2.9]
    # named for their use from their shape, numbered per name; the two units end to end are one run
    assert sorted(o.name for o in fx) == ["Display table 1", "Gondola 1 ×2", "Wall shelving 1"]
    assert all(o.confidence >= 0.6 for o in fx)  # named for their use: no "(check)"
    assert by_name(r, "Gondola_01").kind == "gondola"


def test_clean_name_numbers_generic_names_per_kind():
    from app.model3d.build import clean_name

    counter: dict[str, int] = {}
    assert [clean_name(n, "fixture", counter) for n in ("Group#3", "", "Component_12")] == ["Display / counter 1", "Display / counter 2", "Display / counter 3"]
    assert clean_name("Mesh 4", "gondola", counter) == "Gondola 1"
    assert clean_name("Component_246_2", "gondola", counter) == "Gondola 2"  # SketchUp OBJ export's instance names
    assert clean_name("Island Unit A", "fixture", counter) == "Island Unit A"
    assert clean_name("x" * 80, "fixture", counter) == "x" * 60


def test_unnamed_furniture_is_named_for_its_use():
    # what is inside says what it is for; a piece with no clue is named by its shape; with neither, it stays a "(check)"
    data = nested_glb([
        ("Group#80", shop.box(2.0, 0.9, 1.0, 2, 2.5), None),
        ("Espresso machine", shop.box(0.6, 0.5, 0.5, 2, 2.5, 1.0), "Group#80"),
        ("Group#81", shop.box(2.4, 1.2, 0.9, 6, 2.5), None),
        ("Wash basin", shop.box(0.6, 0.5, 0.3, 6, 2.5, 0.6), "Group#81"),
        ("Group#82", shop.box(2.0, 1.8, 0.8, 9.5, 2.5), None),
        ("Lounge chair", shop.box(0.8, 0.8, 0.8, 9.5, 2.5), "Group#82"),
        ("Group#83", shop.box(1.2, 0.4, 2.1, 2, 6.5), None),       # tall and shallow: wall shelving
        ("Group#84", shop.box(0.9, 0.9, 0.8, 5, 6.5), None),       # a low cube: a plinth
        ("Group#85", shop.box(2.5, 1.5, 2.9, 8.5, 6.5), None),     # no clue: stays "(check)"
    ])
    r, _ = build(data, "use.glb")
    got = {o.name: (o.kind, o.confidence >= 0.6) for o in furniture(r)}
    assert got == {"Café counter 1": ("counter", True), "Wash station 1": ("counter", True), "Seating 1": ("fixture", True),
                   "Wall shelving 1": ("shelf", True), "Display plinth 1": ("fixture", True), "Display / counter 1": ("fixture", False)}


def test_things_on_a_counter_join_it_and_a_chandelier_is_shell():
    data = nested_glb([
        ("Group#90", None, None),                                           # the café: an unnamed group
        ("Group#91", shop.box(3.0, 0.8, 1.0, 3, 4), "Group#90"),            # the counter
        ("Group#92", shop.box(0.5, 0.4, 0.5, 2.5, 4, 1.0), "Group#90"),     # standing on it...
        ("Coffee grinder", shop.box(0.2, 0.2, 0.4, 2.5, 4, 1.0), "Group#92"),
        ("Group#93", shop.box(0.6, 0.6, 0.1, 8, 4, 0.0), None),             # a chandelier: a small base on the floor,
        ("Group#94", trimesh.creation.icosphere(3, 0.8).apply_translation((8, 4, 2.0)), "Group#93"),  # its detail hanging above 1 m
    ])
    r, _ = build(data, "cafe.glb")
    fx = furniture(r)
    assert [(o.name, o.kind) for o in fx] == [("Café counter 1", "counter")]
    assert fx[0].height == pytest.approx(1.5, abs=0.01)  # the grinder moves with the counter


def test_products_modelled_apart_join_their_shelf_and_designer_names_are_trusted():
    shelf = [("Group#100", None, None), ("Group#101", shop.box(2.0, 0.5, 2.0, 3, 6.5), "Group#100")]
    goods = [("Group#102", None, None), ("Group#103", shop.box(1.8, 0.3, 0.2, 3, 6.5, 0.9), "Group#102")]  # bottles on it, in another group
    with_goods, _ = build(nested_glb(shelf + goods), "a.glb")
    without, _ = build(nested_glb(shelf), "b.glb")
    assert [o.name for o in furniture(with_goods)] == ["Wall shelving 1"]
    assert with_goods.model.backdropTriangles == without.model.backdropTriangles  # the bottles moved with the shelf
    # a name the designer gave in SketchUp is kept and needs no "(check)"; a run joins only the same thing
    r, _ = build(nested_glb([
        ("Mirror station", shop.box(1.0, 1.0, 2.9, 3, 4), None),
        ("Group#110", shop.box(1.0, 1.0, 2.2, 4.0, 4), None),  # touching it, also a "fixture", but a kiosk: not one run
    ]), "c.glb")
    got = sorted((o.name, o.confidence >= 0.6) for o in furniture(r))
    assert got == [("Display kiosk 1", True), ("Mirror station", True)]


def test_columns_drawn_flat_on_the_floor_in_a_columns_layer_are_columns():
    """An OBJ exported from a drawing: the columns are flat squares on the floor in a "COLUMNS" group (the client's
    base model has 48 such). Each closed square is a full-height column; the floor is not."""
    v, f = [], []
    def quad(x0, z0, x1, z1, y=0.0):
        n = len(v)
        v.extend([(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)])
        f.append((n + 1, n + 2, n + 3, n + 4))
    def box(x0, z0, x1, z1, h):
        for a, b in (((x0, z0), (x1, z0)), ((x1, z0), (x1, z1)), ((x1, z1), (x0, z1)), ((x0, z1), (x0, z0))):
            n = len(v)
            v.extend([(a[0], 0, a[1]), (b[0], 0, b[1]), (b[0], h, b[1]), (a[0], h, a[1])])
            f.append((n + 1, n + 2, n + 3, n + 4))
    lines = []
    quad(0, 0, 20, 12, -0.01)
    box(0, 0, 20, 12, 3.0)  # the outer walls
    # group lines as SketchUp writes them from a DWG: "g <mesh> <component> <layer> <file> Model"
    out = ["g Mesh1 Component_1_1 A_WALL1 FOR_SKP_dwg1 Model"] + [f"v {x} {y} {z}" for x, y, z in v] + ["f " + " ".join(map(str, q)) for q in f]
    n0 = len(v)
    cols = [(4, 4), (10, 4), (16, 4), (4, 8)]
    for i, (cx, cz) in enumerate(cols):
        k = n0 + 4 * i
        out += [f"g Mesh{i + 2} Component_9_1 A_EXTG_COLUMNS1 FOR_SKP_dwg1 Model",f"v {cx - 0.3} 0 {cz - 0.3}", f"v {cx + 0.3} 0 {cz - 0.3}", f"v {cx + 0.3} 0 {cz + 0.3}", f"v {cx - 0.3} 0 {cz + 0.3}",
                f"f {k + 1} {k + 2} {k + 3}", f"f {k + 1} {k + 3} {k + 4}"]
    r, _ = build("\n".join(out).encode(), "cols.obj")
    pil = [o for o in r.floorPlan.objects if o.kind == "pillar"]
    assert len(pil) == 4 and all(abs(o.width - 0.6) < 0.02 and o.height >= 2.4 for o in pil)
