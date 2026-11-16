"""POST /api/v1/import/map. Owner: Mapping. Stub until the mapper lands."""
from fastapi import APIRouter, HTTPException

from app.models import ImportResult, MapRequest

router = APIRouter(prefix="/import")


@router.post("/map", response_model=ImportResult)
def map_route(req: MapRequest) -> ImportResult:
    raise HTTPException(501, "Mapping is not implemented yet.")
