"""POST /api/v1/import/parse. Owner: Parsing."""
from fastapi import APIRouter, HTTPException, UploadFile

from app.importers import ImportFailure, parse
from app.importers.common import MAX_BYTES
from app.models import RawPrimitives

router = APIRouter(prefix="/import")


@router.post("/parse", response_model=RawPrimitives)
def parse_route(file: UploadFile) -> RawPrimitives:
    data = file.file.read(MAX_BYTES + 1)
    try:
        return parse(data, file.filename or "upload")
    except ImportFailure as exc:
        raise HTTPException(exc.status, exc.detail)
