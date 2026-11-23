"""A small synthetic shop, written as GLB (trimesh) and as a SketchUp-style COLLADA file (Z up, inches, nested
groups, component instances). 12 × 8 m room, walls 0.2 m thick and 3 m tall with a 1.8 m gap for the entrance."""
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


def glb() -> bytes:
    s = trimesh.Scene()
    for name, m, c in parts():
        m = m.copy()
        m.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(baseColorFactor=c))
        m.apply_transform(trimesh.transformations.rotation_matrix(-np.pi / 2, [1, 0, 0]))  # Z up → glTF Y up
        s.add_geometry(m, node_name=name, geom_name=name + "-g")
    return s.export(file_type="glb")


def dae() -> bytes:
    import collada
    from collada import geometry, material, scene as cs, source

    doc = collada.Collada()
    doc.assetInfo.unitmeter = 0.0254
    doc.assetInfo.unitname = "inch"
    doc.assetInfo.upaxis = collada.asset.UP_AXIS.Z_UP
    to_in = 1 / 0.0254
    fixtures = cs.Node("ID1", children=[], name="Fixtures")
    top: list = [fixtures]
    for i, (name, m, c) in enumerate(parts()):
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
