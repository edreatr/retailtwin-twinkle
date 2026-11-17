"""POST /api/v1/import/parse. Owner: Parsing."""
import json

from fastapi import APIRouter, HTTPException, Response, UploadFile
from pydantic import TypeAdapter

from app.importers import ImportFailure, parse
from app.importers.common import MAX_BYTES
from app.models import Primitive, RawPrimitives

router = APIRouter(prefix="/import")
_PRIMS = TypeAdapter(list[Primitive])


@router.post("/parse", response_model=RawPrimitives)
def parse_route(file: UploadFile) -> Response:
    data = file.file.read(MAX_BYTES + 1)
    try:
        raw = parse(data, file.filename or "upload")
    except ImportFailure as exc:
        raise HTTPException(exc.status, exc.detail)
    # Primitives drop their null fields (most of them): the BASE MODEL payload is about half the size.
    head = json.dumps(raw.model_dump(mode="json", exclude={"primitives"}), separators=(",", ":"))
    body = head[:-1].encode() + b',"primitives":' + _PRIMS.dump_json(raw.primitives, exclude_none=True) + b"}"
    return Response(body, media_type="application/json")
