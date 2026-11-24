"""AI suggestions for custom inputs (app/context/suggest.py). Both routes always answer 200: on any AI failure the
body is the labelled default-fallback suggestion.

POST /api/v1/context/suggest-weights  — category weights when the store has custom categories.
POST /api/v1/context/suggest-categories — every category's demand and behaviour (Design page), using the designer's own information when given.
POST /api/v1/scenario/suggest-mix     — mission mix for a custom scenario (location is applied separately).
"""
from fastapi import APIRouter

from app.context.suggest import (CategoriesRequest, CategoriesSuggestion, ContextRequest, ContextSuggestion, MixRequest, MixSuggestion, WeightsRequest, WeightSuggestion,
                                 suggest_categories, suggest_context, suggest_mix, suggest_weights)

router = APIRouter()


@router.post("/context/suggest-weights", response_model=WeightSuggestion)
def weights_route(req: WeightsRequest) -> WeightSuggestion:
    return suggest_weights(req)


@router.post("/scenario/suggest-mix", response_model=MixSuggestion)
def mix_route(req: MixRequest) -> MixSuggestion:
    return suggest_mix(req)


@router.post("/context/suggest", response_model=ContextSuggestion)
def context_route(req: ContextRequest) -> ContextSuggestion:
    """The Context section's Suggest action: mix, category properties and arrival rate in one call."""
    return suggest_context(req)


@router.post("/context/suggest-categories", response_model=CategoriesSuggestion)
def categories_route(req: CategoriesRequest) -> CategoriesSuggestion:
    """Design page: every category's popularity, browse time and stop multiplier, estimated once and then frozen."""
    return suggest_categories(req)
