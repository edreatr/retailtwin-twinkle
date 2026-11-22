"""AI suggestions for custom inputs (app/context/suggest.py). Both routes always answer 200: on any AI failure the
body is the labelled default-fallback suggestion.

POST /api/v1/context/suggest-weights  — category weights when the store has custom categories.
POST /api/v1/scenario/suggest-mix     — mission mix for a custom scenario (location is applied separately).
"""
from fastapi import APIRouter

from app.context.suggest import MixRequest, MixSuggestion, WeightsRequest, WeightSuggestion, suggest_mix, suggest_weights

router = APIRouter()


@router.post("/context/suggest-weights", response_model=WeightSuggestion)
def weights_route(req: WeightsRequest) -> WeightSuggestion:
    return suggest_weights(req)


@router.post("/scenario/suggest-mix", response_model=MixSuggestion)
def mix_route(req: MixRequest) -> MixSuggestion:
    return suggest_mix(req)
