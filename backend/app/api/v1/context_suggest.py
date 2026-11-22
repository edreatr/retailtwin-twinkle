"""POST /api/v1/context/suggest. AI-suggested mission mix and category weights (app/context/suggest.py)."""
from fastapi import APIRouter

from app.context.suggest import ContextSuggestion, SuggestRequest, suggest

router = APIRouter(prefix="/context")


@router.post("/suggest", response_model=ContextSuggestion)
def suggest_route(req: SuggestRequest) -> ContextSuggestion:
    # Always 200: on any AI failure the body is the labelled default-fallback suggestion.
    return suggest(req)
