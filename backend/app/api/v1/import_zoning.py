"""POST /api/v1/import/zoning: a zoning plan lined up with the 3D model already imported (PLAN-11 §3).

Multipart: `file` (the plan), `plan` (the model's ImportResult.floorPlan as JSON), optional `points` (two
{plan:{x,y}, model:{x,y}} pairs from the two-point fallback)."""
import json
from typing import Optional

from fastapi import APIRouter, Form, HTTPException, UploadFile
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from app.importers import ImportFailure
from app.importers.common import MAX_BYTES
from app.zoning import ModelPlan, ZoningResponse, align_zoning

router = APIRouter(prefix="/import")


@router.post("/zoning", response_model=ZoningResponse, response_model_exclude_none=True)
async def zoning_route(file: UploadFile, plan: str = Form(...), points: Optional[str] = Form(None)) -> ZoningResponse:
    try:
        model = ModelPlan.model_validate_json(plan)
        pairs = json.loads(points) if points else None
        if pairs is not None and (len(pairs) != 2 or not all({"plan", "model"} <= set(p) for p in pairs)):
            raise ValueError
    except (ValidationError, ValueError, TypeError):  # JSONDecodeError is a ValueError
        raise HTTPException(422, "The model plan or the two points could not be read.")
    data = await file.read(MAX_BYTES + 1)
    try:
        return await run_in_threadpool(align_zoning, data, file.filename or "plan", model, pairs)
    except ImportFailure as exc:
        raise HTTPException(exc.status, exc.detail)
    except ValueError as exc:  # the two points on top of each other
        raise HTTPException(422, str(exc))
