"""A small synthetic shop, written as GLB (trimesh) and as a SketchUp-style COLLADA file (Z up, inches, nested
groups, component instances) and as a SketchUp-style OBJ (each `g` named by its full path, leaf first, ending in
"Model"). 12 × 8 m room, walls 0.2 m thick and 3 m tall with a 1.8 m gap for the entrance. An unnamed collection
group, far bigger than one piece of furniture, holds two unnamed component instances (furniture to find inside it)."""
import io

import numpy as np
import trimesh

W, D, H, T = 12.0, 8.0, 3.0, 0.2


def box(sx, sy, sz, x, y, z=0.0):
    b = trimesh.creation.box((sx, sy, sz))
    b.apply_translation([x, y, z + sz / 2])
    return b


def parts():
    """(name, mesh in metres, Z up, colour) — names as an architect would give them."""
    walls = trimesh.util.concatenate([
        box(W, T, H, W / 2, D),                     # north
        box(T, D, H, 0, D / 2), box(T, D, H, W, D / 2),  # west, east
        box(5.1, T, H, 2.55, 0), box(5.1, T, H, W - 2.55, 0),  # south, with a 1.8 m gap at x 5.1-6.9
    ])
    return [
        ("Walls", walls, (240, 240, 236, 255)),
        ("Floor", box(W, D, 0.05, W / 2, D / 2, -0.05), (200, 190, 170, 255)),
        ("Ceiling", box(W, D, 0.05, W / 2, D / 2, H), (250, 250, 250, 255)),
        ("Gondola_01", box(2.4, 0.9, 1.5, 4, 4), (120, 120, 125, 255)),
        ("Gondola_02", box(2.4, 0.9, 1.5, 8, 4), (120, 120, 125, 255)),
        ("Cashier Counter", box(1.8, 0.7, 1.0, 10, 1.5), (90, 60, 40, 255)),
        ("Entrance Door", box(1.8, 0.1, 2.4, 6, 0), (150, 200, 230, 128)),
        ("Laura", box(0.5, 0.3, 1.7, 3, 2), (200, 100, 100, 255)),
        ("Group#12", box(1.2, 0.8, 0.9, 2.5, 6.5), (180, 180, 180, 255)),  # unnamed display table
    ]


COLLECTION = "Group#20"


def collection():
    """(name, mesh, colour) of the unnamed components inside the unnamed collection group."""
    return [("Component#3", box(1.0, 0.6, 1.2, 1.2, 4.0), (170, 150, 120, 255)),
            ("Component#4", box(1.0, 0.6, 1.2, 10.8, 6.5), (170, 150, 120, 255))]


def glb() -> bytes:
    s = trimesh.Scene()
    s.graph.update(frame_to=COLLECTION, frame_from=s.graph.base_frame)
    for name, m, c in parts() + collection():
        m = m.copy()
        m.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(baseColorFactor=c))
        m.apply_transform(trimesh.transformations.rotation_matrix(-np.pi / 2, [1, 0, 0]))  # Z up → glTF Y up
        inside = COLLECTION if name.startswith("Component") else None
        s.add_geometry(m, node_name=name, geom_name=name + "-g", parent_node_name=inside)
    return s.export(file_type="glb")


def obj() -> bytes:
    """SketchUp's OBJ export: Y up, spaces and # in names as underscores, `g MeshN <group> … <parent> Model`."""
    paths = {"Gondola_01": "Gondola_2400 Gondola_01 Fixtures", "Gondola_02": "Gondola_2400_1 Gondola_02 Fixtures",
             "Cashier Counter": "Cashier_Counter Fixtures", "Group#12": "Group_12 Fixtures",
             "Component#3": "Component_3_1 Group_20", "Component#4": "Component_4_1 Group_20"}
    lines, nv = ["# SketchUp-style OBJ", "mtllib shop.mtl"], 0
    for k, (name, m, _) in enumerate(parts() + collection()):
        lines.append(f"g Mesh{k + 1} {paths.get(name, name.replace(' ', '_'))} Model")
        lines.append(f"usemtl mat{k}")
        lines += [f"v {x:.6f} {z:.6f} {-y:.6f}" for x, y, z in np.asarray(m.vertices)]  # Z up → Y up
        lines += ["f " + " ".join(f"{nv + i + 1}//{nv + i + 1}" for i in f) for f in np.asarray(m.faces)]
        nv += len(m.vertices)
    return ("\n".join(lines) + "\n").encode()


def dae() -> bytes:
    import collada
    from collada import geometry, material, scene as cs, source

    doc = collada.Collada()
    doc.assetInfo.unitmeter = 0.0254
    doc.assetInfo.unitname = "inch"
    doc.assetInfo.upaxis = collada.asset.UP_AXIS.Z_UP
    to_in = 1 / 0.0254
    fixtures = cs.Node("ID1", children=[], name="Fixtures")
    group = cs.Node("ID2", children=[], name=COLLECTION)
    top: list = [fixtures, group]
    for i, (name, m, c) in enumerate(parts() + collection()):
        eff = material.Effect(f"e{i}", [], "phong", diffuse=tuple(v / 255 for v in c))
        mat = material.Material(f"m{i}", f"mat{i}", eff)
        doc.effects.append(eff)
        doc.materials.append(mat)
        v = source.FloatSource(f"g{i}-v", (np.asarray(m.vertices) * to_in).ravel(), ("X", "Y", "Z"))
        g = geometry.Geometry(doc, f"g{i}", f"ID{100 + i}", [v])
        il = source.InputList()
        il.addInput(0, "VERTEX", f"#g{i}-v")
        g.primitives.append(g.createTriangleSet(np.asarray(m.faces, np.int32).ravel(), il, "sym"))
        doc.geometries.append(g)
        gn = cs.GeometryNode(g, [cs.MaterialNode("sym", mat, inputs=[])])
        if name.startswith("Gondola"):
            # a component: library node + instance_node, like SketchUp's export
            lib = cs.Node(f"comp{i}", children=[gn], name=f"Gondola 2400")
            doc.nodes.append(lib)
            fixtures.children.append(cs.Node(f"ID{200 + i}", children=[cs.NodeNode(lib)], name=name))
        elif name.startswith("Component"):  # an unnamed component instance inside the collection group
            lib = cs.Node(f"comp{i}", children=[gn], name=name)
            doc.nodes.append(lib)
            group.children.append(cs.Node(f"ID{200 + i}", children=[cs.NodeNode(lib)], name=name))
        elif name in ("Cashier Counter", "Group#12"):
            fixtures.children.append(cs.Node(f"ID{200 + i}", children=[gn], name=name))
        else:
            top.append(cs.Node(f"ID{200 + i}", children=[gn], name=name))
    sc = cs.Scene("scene", [cs.Node("ID0", children=top, name="SketchUp")])
    doc.scenes.append(sc)
    doc.scene = sc
    buf = io.BytesIO()
    doc.write(buf)
    return buf.getvalue()
