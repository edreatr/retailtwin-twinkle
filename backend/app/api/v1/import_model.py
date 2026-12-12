"""POST /api/v1/import/model: a 3D model (.skp, .dae, .glb, .gltf, .obj) → GLB of the real geometry.

The response body is a GLB file. Its scene extras hold the ImportResult under "retailTwin" (the same plan objects the
2D importers return, plus `mesh` references to the GLB's nodes), so the browser gets plan and geometry in one download.
GET /api/v1/import/model/capabilities says whether native .skp reading is available on this server.
"""
import json
import logging

from fastapi import APIRouter, Form, HTTPException, Response, UploadFile
from starlette.concurrency import run_in_threadpool

from app.importers import ImportFailure
from app.model3d import MAX_MODEL_BYTES, build
from app.model3d import load_skp

log = logging.getLogger(__name__)
router = APIRouter(prefix="/import")


@router.get("/model/capabilities")
def capabilities() -> dict[str, object]:
    return {"formats": ["skp", "dae", "glb", "gltf", "obj"], "skp": load_skp.available(), "skpHelp": None if load_skp.available() else load_skp.HELP,
            "maxBytes": MAX_MODEL_BYTES}


@router.post("/model")
async def model_route(file: UploadFile) -> Response:
    data = await file.read(MAX_MODEL_BYTES + 1)
    try:
        _, glb = await run_in_threadpool(build, data, file.filename or "model")
    except ImportFailure as exc:
        raise HTTPException(exc.status, exc.detail)
    except Exception:  # noqa: BLE001 - never leak a stack trace as the error text
        log.exception("model import failed for %s", file.filename)
        raise HTTPException(422, "The model could not be read. It may be damaged, or use features this importer does not support.")
    return Response(glb, media_type="model/gltf-binary")


@router.post("/model/export-skp")
async def export_skp_route(file: UploadFile, moves: str = Form(...), extras: str = Form("")) -> Response:
    """The original .skp plus the layout's moves (JSON list of {paths, from: {x, y, rotation}, to: {...}, wx, wy}) →
    the same .skp with those groups / components moved. Counts go in X-Moved / X-Unchanged / X-Skipped headers."""
    from app.model3d.export_skp import Area, Extras, Move, Part, Piece, export_skp

    data = await file.read(MAX_MODEL_BYTES + 1)
    if len(data) > MAX_MODEL_BYTES:
        raise HTTPException(413, f"The model is larger than {MAX_MODEL_BYTES // 1048576} MB.")
    try:
        raw = json.loads(moves)
        mv = [Move(paths=list(m["paths"]), x0=m["from"]["x"], y0=m["from"]["y"], r0=m["from"]["rotation"],
                   x1=m["to"]["x"], y1=m["to"]["y"], r1=m["to"]["rotation"], wx=m["wx"], wy=m["wy"]) for m in raw]
        ex = None
        if extras:
            e = json.loads(extras)
            ex = Extras(
                hide=[list(map(str, h)) for h in e.get("hide", [])],
                pieces=[Piece(name=str(p["name"])[:80], tag=str(p.get("tag", "Retail Twin - AI ideas"))[:80], x=float(p["x"]), y=float(p["y"]), rotation=float(p.get("rotation", 0)),
                              parts=[Part(shape=str(q["shape"]), x=float(q["x"]), y=float(q["y"]), z=float(q["z"]), w=float(q["w"]), d=float(q["d"]), h=float(q["h"]),
                                          color=str(q.get("color", "#cccccc")), opacity=float(q.get("opacity", 1))) for q in p["parts"][:12]]) for p in e.get("pieces", [])[:20]],
                areas=[Area(name=str(a["name"])[:80], tag=str(a.get("tag", "Retail Twin - zones"))[:80], points=[(float(x), float(y)) for x, y in a["points"]][:400],
                            color=str(a.get("color", "#cccccc")), opacity=float(a.get("opacity", 0.4))) for a in e.get("areas", [])[:60]],
            )
    except (ValueError, KeyError, TypeError):
        raise HTTPException(422, "The layout changes could not be read.")
    try:
        out, report = await run_in_threadpool(export_skp, data, mv, ex)
    except ImportFailure as exc:
        raise HTTPException(exc.status, exc.detail)
    except Exception:  # noqa: BLE001
        log.exception("skp export failed")
        raise HTTPException(500, "The SketchUp file could not be written.")
    return Response(out, media_type="application/octet-stream", headers={
        "X-Moved": str(report.moved), "X-Unchanged": str(report.unchanged), "X-Skipped": str(report.skipped),
        "X-Added": str(report.added), "X-Hidden": str(report.hidden),
        "Access-Control-Expose-Headers": "X-Moved, X-Unchanged, X-Skipped, X-Added, X-Hidden"})
