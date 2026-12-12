"""A new design's extras go into the .skp: zones as floor areas, AI ideas as solids, unplaced fixtures on a hidden tag."""
from pathlib import Path

import pytest

from app.model3d.load_skp import available

SAMPLE = Path(__file__).resolve().parents[1] / "vendor/sketchup-sdk/samples/GenerateLayOutFromSkp/SimpleHouse.skp"
pytestmark = pytest.mark.skipif(not available() or not SAMPLE.exists(), reason="needs the SketchUp SDK and its sample model")


def test_extras_are_added_and_unplaced_fixtures_hidden():
    from app.model3d.export_skp import Area, Extras, Part, Piece, export_skp
    from app.model3d.load_skp import load_skp

    data = SAMPLE.read_bytes()
    root, _ = load_skp(data)
    src = root.children[0].src
    ex = Extras(
        hide=[[src]],
        pieces=[Piece(name="Tester bar (AI idea)", tag="Retail Twin - AI ideas", x=1, y=1, rotation=30,
                      parts=[Part("box", 0, 0, 0, 1.6, 0.6, 0.9, "#e9e7e1"), Part("cylinder", 0.5, 0, 0.9, 0.2, 0.2, 0.3, "#bcd3e0", 0.55)])],
        areas=[Area(name="Skincare zone", tag="Retail Twin - zones", points=[(0, 0), (3, 0), (3, 2), (0, 2)], color="#7fa7d9")],
    )
    out, rep = export_skp(data, [], ex)
    assert (rep.added, rep.hidden) == (2, 1)
    names = {(c.name, c.tag) for c in load_skp(out)[0].children}
    assert ("Tester bar (AI idea)", "Retail Twin - AI ideas") in names
    assert ("Skincare zone", "Retail Twin - zones") in names
    assert not any(c.src == src and c.tag is None for c in load_skp(out)[0].children)  # hidden tag: not read back
