"""A real SketchUp model and its own OBJ export give the same furniture. The files are never in the repo: point
RETAILTWIN_TEST_SKP and RETAILTWIN_TEST_OBJ at a local .skp and the .obj SketchUp exported from it (and
SKETCHUP_SDK_PATH at the SDK); otherwise the test is skipped."""
import os
from pathlib import Path

import pytest

from app.model3d import build, load_skp

SKP, OBJ = os.environ.get("RETAILTWIN_TEST_SKP", ""), os.environ.get("RETAILTWIN_TEST_OBJ", "")


@pytest.mark.skipif(not (SKP and OBJ and Path(SKP).is_file() and Path(OBJ).is_file()), reason="no local SketchUp model + OBJ export")
def test_skp_and_its_obj_export_give_the_same_furniture():
    if load_skp.library() is None:
        pytest.skip("SketchUp SDK not available")

    def furniture(path):
        r, _ = build(Path(path).read_bytes(), path)
        return sorted((o.kind, o.width, o.depth, o.height, o.x, o.y, o.locked) for o in r.floorPlan.objects if o.mesh is not None)

    a, b = furniture(SKP), furniture(OBJ)
    assert len(a) == len(b) and a
    for x, y in zip(a, b):
        assert x[0] == y[0] and x[6] == y[6] and all(abs(p - q) <= 0.02 for p, q in zip(x[1:6], y[1:6])), (x, y)
