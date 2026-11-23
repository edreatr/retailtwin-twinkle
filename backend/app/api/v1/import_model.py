"""POST /api/v1/import/model: a 3D model (.skp, .dae, .glb, .gltf, .obj) → GLB of the real geometry.

The response body is a GLB file. Its scene extras hold the ImportResult under "retailTwin" (the same plan objects the
2D importers return, plus `mesh` references to the GLB's nodes), so the browser gets plan and geometry in one download.
GET /api/v1/import/model/capabilities says whether native .skp reading is available on this server.
"""
import logging

from fastapi import APIRouter, HTTPException, Response, UploadFile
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
