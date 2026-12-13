"""POST /api/v1/client-form/read, GET /api/v1/client-form/blank.pdf and /blank.docx. Owner: Form builder."""
from fastapi import APIRouter, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse

from app.clientform import BLANK_PDF, blank_docx, read_form
from app.importers.common import MAX_BYTES

router = APIRouter(prefix="/client-form")
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


@router.post("/read")
def read_route(file: UploadFile) -> dict:
    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "The file is too large for a client form.")
    return read_form(data, ai=True)


@router.get("/blank.pdf")
def blank_pdf() -> FileResponse:
    return FileResponse(BLANK_PDF, media_type="application/pdf", filename="Retail_Twin_client_form.pdf")


@router.get("/blank.docx")
def blank_word() -> Response:
    return Response(blank_docx(), media_type=DOCX, headers={"Content-Disposition": 'attachment; filename="Retail_Twin_client_form.docx"'})
