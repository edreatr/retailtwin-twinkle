"""AI suggestions for custom inputs (app/context/suggest.py). Both routes always answer 200: on any AI failure the
body is the labelled default-fallback suggestion.

POST /api/v1/context/suggest-weights  — category weights when the store has custom categories.
POST /api/v1/context/suggest-categories — every category's demand and behaviour (Design page), using the designer's own information when given.
POST /api/v1/context/suggest-categories/stream — the same, streamed as NDJSON: progress events (stage, each web search
     query, each page it found) while it works, then {"type": "result", "data": <the suggestion>} as the last line.
POST /api/v1/scenario/suggest-mix     — mission mix for a custom scenario (location is applied separately).
"""
import json
import logging
import queue
import threading
from typing import Any, Iterator

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from app.context.suggest import (CategoriesRequest, CategoriesSuggestion, ContextRequest, ContextSuggestion, MixRequest, MixSuggestion, WeightsRequest, WeightSuggestion,
                                 fallback_categories, suggest_categories, suggest_context, suggest_mix, suggest_weights)

logger = logging.getLogger(__name__)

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


@router.post("/context/suggest-categories/stream")
def categories_stream_route(req: CategoriesRequest) -> StreamingResponse:
    """The zone estimate with live progress, so the designer sees the real searches and pages while it works.

    The estimate runs in a worker thread and hands its progress events to this response through a queue; the last line
    is always the result (the labelled fallback if anything failed), as on the non-streamed route."""
    events: "queue.Queue[dict[str, Any] | None]" = queue.Queue()

    def work() -> None:
        try:
            result = suggest_categories(req, on_event=events.put)
        except Exception:  # suggest_categories never raises by design; keep the stream's promise regardless
            logger.exception("categories_stream_route: unexpected error")
            result = fallback_categories(req, "the estimate failed unexpectedly")
        events.put({"type": "result", "data": json.loads(result.model_dump_json())})
        events.put(None)

    threading.Thread(target=work, daemon=True, name="zone-estimate").start()

    def lines() -> Iterator[str]:
        while (event := events.get()) is not None:
            yield json.dumps(event, ensure_ascii=False) + "\n"

    return StreamingResponse(lines(), media_type="application/x-ndjson", headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})
