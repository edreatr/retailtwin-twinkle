from fastapi import APIRouter

from . import context_suggest, import_map, import_model, import_parse, layout_plan

router = APIRouter(prefix="/api/v1")
router.include_router(import_parse.router)
router.include_router(import_map.router)
router.include_router(import_model.router)
router.include_router(context_suggest.router)
router.include_router(layout_plan.router)


@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
