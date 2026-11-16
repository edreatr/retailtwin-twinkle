"""POST /api/v1/import/map. Owner: Mapping."""
from fastapi import APIRouter

from app.mapping import map_primitives
from app.models import ImportResult, MapRequest

router = APIRouter(prefix="/import")


@router.post("/map", response_model=ImportResult)
def map_route(req: MapRequest) -> ImportResult:
    return map_primitives(req.raw, req.metresPerUnit)
