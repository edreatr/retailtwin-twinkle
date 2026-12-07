"""POST /api/v1/layout/plan — rank the safe moves worth testing for a layout brief (app/layout/plan.py). Always 200:
on any AI failure the ranking is empty and the app uses its own order."""
from fastapi import APIRouter

from app.layout.plan import BriefChatRequest, BriefChatResponse, InterpretRequest, InterpretResponse, PlanRequest, PlanResponse, brief_chat, interpret_note, plan_moves

router = APIRouter()


@router.post("/layout/plan", response_model=PlanResponse)
def plan_route(req: PlanRequest) -> PlanResponse:
    return plan_moves(req)


@router.post("/layout/interpret", response_model=InterpretResponse)
def interpret_route(req: InterpretRequest) -> InterpretResponse:
    """A designer's note on one fixture or area, turned into a lock and / or goals the app can test."""
    return interpret_note(req)


@router.post("/layout/brief-chat", response_model=BriefChatResponse)
def brief_chat_route(req: BriefChatRequest) -> BriefChatResponse:
    """The brief assistant: a message in plain words, turned into goals and locks the app can test."""
    return brief_chat(req)
