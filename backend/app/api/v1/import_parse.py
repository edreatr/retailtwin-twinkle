"""POST /api/v1/import/parse. Owner: Parsing. Stub until the parsers land."""
from fastapi import APIRouter, HTTPException, UploadFile

from app.models import RawPrimitives

router = APIRouter(prefix="/import")


@router.post("/parse", response_model=RawPrimitives)
def parse_route(file: UploadFile) -> RawPrimitives:
    raise HTTPException(501, "Parsing is not implemented yet.")
