from fastapi import APIRouter

from . import import_map, import_parse

router = APIRouter(prefix="/api/v1")
router.include_router(import_parse.router)
router.include_router(import_map.router)


@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
