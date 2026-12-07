"""AI help for layout generation: given the designer's brief and the safe moves the app found, rank the moves worth
testing first, and turn a goal typed in plain words into one of the goals the app can measure.

The AI never decides what goes into the layout: the app simulates every move it tries and keeps only the ones that
help the brief. Any failure answers with an empty ranking (the app then uses its own order).
"""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

from app.context.suggest import MODEL, ClientFactory, _Failed, _call, _now

GoalKind = Literal["more-footfall", "less-crowding", "faster-quick", "more-spontaneous", "more-seen"]


class PlanZone(BaseModel):
    id: str
    name: str = Field(max_length=120)
    categoryId: str | None = None
    metresFromEntrance: float


class PlanItem(BaseModel):
    id: str
    text: str = Field(max_length=300)


class PlanRequest(BaseModel):
    storeType: str = Field(default="", max_length=120)
    brief: list[PlanItem] = Field(default_factory=list, max_length=40)
    customGoal: str | None = Field(default=None, max_length=400)
    categories: list[PlanItem] = Field(default_factory=list, max_length=40)
    zones: list[PlanZone] = Field(default_factory=list, max_length=60)
    moves: list[PlanItem] = Field(default_factory=list, max_length=200)


class PlanGoal(BaseModel):
    kind: GoalKind
    categoryId: str | None = None


class PlanReason(BaseModel):
    id: str
    why: str


class PlanResponse(BaseModel):
    status: Literal["ai-suggested", "default-fallback"]
    order: list[str]
    reasons: list[PlanReason] = Field(default_factory=list)
    goals: list[PlanGoal] = Field(default_factory=list)
    model: str | None = None
    generatedAt: str
    error: str | None = None


SYSTEM = """You help a store designer improve a store layout. The app has a brief (problems to fix and goals) and a
list of safe moves it can test (swap two fixtures in a zone, turn or nudge a fixture, swap two zones' categories).
It will simulate shoppers for each move you rank and keep only moves that help. Your job:
1. Rank up to 15 move ids most likely to help the brief, best first. Prefer moves that act on the brief's fixtures,
   zones and categories. Use only ids from the list.
2. For each ranked move, one short plain reason (max 15 words).
3. If the designer typed their own goal, map it to the goals the app can measure: 'more-footfall' (more shoppers
   walk past a category; give its categoryId), 'less-crowding', 'faster-quick' (quick trips take less time),
   'more-spontaneous' (more unplanned stops), 'more-seen' (fixtures seen by more shoppers). Return none if no goal fits.
Never invent ids."""

SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "order": {"type": "array", "items": {"type": "string"}},
        "reasons": {"type": "array", "items": {"type": "object", "additionalProperties": False, "properties": {"id": {"type": "string"}, "why": {"type": "string"}}, "required": ["id", "why"]}},
        "goals": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {"kind": {"type": "string", "enum": ["more-footfall", "less-crowding", "faster-quick", "more-spontaneous", "more-seen"]}, "categoryId": {"type": ["string", "null"]}},
                "required": ["kind", "categoryId"],
            },
        },
    },
    "required": ["order", "reasons", "goals"],
}


def _user(req: PlanRequest) -> str:
    lines = [f"Store type: {req.storeType or 'retail store'}", "", "Brief:"]
    lines += [f"- {b.text}" for b in req.brief] or ["- (none)"]
    if req.customGoal:
        lines += ["", f"Designer's own goal: {req.customGoal}"]
    lines += ["", "Categories:"] + [f"- {c.id}: {c.text}" for c in req.categories]
    lines += ["", "Zones (distance from the entrance):"] + [f"- {z.name} ({z.categoryId or 'no category'}): {z.metresFromEntrance:.0f} m" for z in req.zones]
    lines += ["", "Safe moves:"] + [f"- {m.id}: {m.text}" for m in req.moves]
    return "\n".join(lines)


def plan_moves(req: PlanRequest, client_factory: ClientFactory | None = None) -> PlanResponse:
    ids = {m.id for m in req.moves}
    cats = {c.id for c in req.categories}
    try:
        raw, model = _call(SYSTEM, SCHEMA, _user(req), client_factory)
    except _Failed as e:
        return PlanResponse(status="default-fallback", order=[], generatedAt=_now(), error=str(e))
    order = [i for i in dict.fromkeys(str(x) for x in raw.get("order", [])) if i in ids][:15]
    reasons = [PlanReason(id=str(r["id"]), why=str(r["why"])[:160]) for r in raw.get("reasons", []) if str(r.get("id")) in ids]
    goals = []
    for g in raw.get("goals", []):
        kind = g.get("kind")
        cat = g.get("categoryId")
        if kind == "more-footfall" and cat not in cats:
            continue
        goals.append(PlanGoal(kind=kind, categoryId=cat if kind == "more-footfall" else None))
    return PlanResponse(status="ai-suggested", order=order, reasons=reasons, goals=goals, model=model or MODEL, generatedAt=_now())


# --------------------------------------------------------------------------------------------------------------------
# A note on one fixture or area: what it means in things the app can do
# --------------------------------------------------------------------------------------------------------------------

Action = Literal["lock", "seen", "stops", "less-crowded", "quieter"]


class InterpretRequest(BaseModel):
    target: Literal["fixture", "zone"]
    name: str = Field(max_length=200)
    text: str = Field(min_length=1, max_length=600)
    storeType: str = Field(default="", max_length=120)


class InterpretResponse(BaseModel):
    status: Literal["ai-suggested", "default-fallback"]
    actions: list[Action] = Field(default_factory=list)
    """What the note asks for, as things the app can do: keep it in place, or a goal for it."""
    untestable: str | None = None
    """Anything in the note the simulation cannot test (lighting, product appeal...), in one short sentence."""
    model: str | None = None
    generatedAt: str
    error: str | None = None


INTERPRET_SYSTEM = """A store designer wrote a note about one fixture or area of their store. Turn it into the things
a shopper simulation can act on:
- 'lock': keep it exactly where it is (do not move, turn or swap it, or change the area's category)
- 'seen': more shoppers should walk past it
- 'stops': more shoppers should stop at it
- 'less-crowded': it should be less crowded
- 'quieter': fewer shoppers should walk past it
Return only the actions the note clearly asks for (often one or two, sometimes none). Never return both 'seen' and
'quieter'. If part of the note is about something the simulation cannot test (lighting, signage, product appeal,
prices, staff), say so in 'untestable' in one short plain sentence; otherwise null."""

INTERPRET_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "actions": {"type": "array", "items": {"type": "string", "enum": ["lock", "seen", "stops", "less-crowded", "quieter"]}},
        "untestable": {"type": ["string", "null"]},
    },
    "required": ["actions", "untestable"],
}


def interpret_note(req: InterpretRequest, client_factory: ClientFactory | None = None) -> InterpretResponse:
    user = f"Store type: {req.storeType or 'retail store'}\n{'Fixture' if req.target == 'fixture' else 'Area'}: {req.name}\nNote: {req.text}"
    try:
        raw, model = _call(INTERPRET_SYSTEM, INTERPRET_SCHEMA, user, client_factory)
    except _Failed as e:
        return InterpretResponse(status="default-fallback", generatedAt=_now(), error=str(e))
    acts: list[str] = []
    for a in raw.get("actions", []):
        if a in ("lock", "seen", "stops", "less-crowded", "quieter") and a not in acts:
            acts.append(a)
    if "seen" in acts and "quieter" in acts:
        acts.remove("quieter")
    un = raw.get("untestable")
    return InterpretResponse(status="ai-suggested", actions=acts, untestable=(str(un)[:200] if un else None), model=model or MODEL, generatedAt=_now())


# --------------------------------------------------------------------------------------------------------------------
# The brief assistant: a message in plain words, turned into goals and locks
# --------------------------------------------------------------------------------------------------------------------

Aim = Literal["seen", "stops", "less-crowded", "quieter"]
StoreGoal = Literal["more-footfall", "less-crowding", "faster-quick", "more-spontaneous", "more-seen"]


class ChatZone(BaseModel):
    id: str
    name: str = Field(max_length=120)
    categoryId: str | None = None


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(max_length=1200)


class BriefChatRequest(BaseModel):
    storeType: str = Field(default="", max_length=120)
    message: str = Field(min_length=1, max_length=800)
    history: list[ChatTurn] = Field(default_factory=list, max_length=12)
    categories: list[PlanItem] = Field(default_factory=list, max_length=40)
    zones: list[ChatZone] = Field(default_factory=list, max_length=60)
    briefSoFar: list[str] = Field(default_factory=list, max_length=60)


class ChatStoreGoal(BaseModel):
    kind: StoreGoal
    categoryId: str | None = None


class ChatZoneGoal(BaseModel):
    zoneId: str
    aim: Aim


class BriefChatResponse(BaseModel):
    status: Literal["ai-suggested", "default-fallback"]
    reply: str
    storeGoals: list[ChatStoreGoal] = Field(default_factory=list)
    zoneGoals: list[ChatZoneGoal] = Field(default_factory=list)
    lockZones: list[str] = Field(default_factory=list)
    untestable: str | None = None
    model: str | None = None
    generatedAt: str
    error: str | None = None


CHAT_SYSTEM = """You are the brief assistant in a store-layout tool. The designer tells you in plain words what the
next layout should achieve. Turn each message into things a shopper simulation can test, and answer in one or two
short, friendly sentences saying what you added.
You can add:
- storeGoals: 'more-footfall' (more shoppers walk past a category; give its categoryId), 'less-crowding' (whole store),
  'faster-quick' (quick trips take less time), 'more-spontaneous' (more unplanned stops), 'more-seen' (fixtures seen
  by more shoppers overall).
- zoneGoals for one area: aim 'seen' (more shoppers walk past it), 'stops' (more stops there), 'less-crowded',
  'quieter' (fewer shoppers walk past).
- lockZones: areas that must stay as they are ("don't touch", "keep").
Use only ids from the lists. Prefer an area goal when the designer names an area. Do not repeat what is already in
the brief. If part of the message cannot be simulated (lighting, signage, prices, product appeal, staff), say so in
'untestable' in one short sentence; otherwise null. If nothing can be added, add nothing and say why in the reply.
For questions about the tool, answer briefly in the reply and add nothing."""

CHAT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "reply": {"type": "string"},
        "storeGoals": {"type": "array", "items": {"type": "object", "additionalProperties": False, "properties": {"kind": {"type": "string", "enum": ["more-footfall", "less-crowding", "faster-quick", "more-spontaneous", "more-seen"]}, "categoryId": {"type": ["string", "null"]}}, "required": ["kind", "categoryId"]}},
        "zoneGoals": {"type": "array", "items": {"type": "object", "additionalProperties": False, "properties": {"zoneId": {"type": "string"}, "aim": {"type": "string", "enum": ["seen", "stops", "less-crowded", "quieter"]}}, "required": ["zoneId", "aim"]}},
        "lockZones": {"type": "array", "items": {"type": "string"}},
        "untestable": {"type": ["string", "null"]},
    },
    "required": ["reply", "storeGoals", "zoneGoals", "lockZones", "untestable"],
}


def brief_chat(req: BriefChatRequest, client_factory: ClientFactory | None = None) -> BriefChatResponse:
    lines = [f"Store type: {req.storeType or 'retail store'}", "", "Categories:"] + [f"- {c.id}: {c.text}" for c in req.categories]
    lines += ["", "Areas:"] + [f"- {z.id}: {z.name} ({z.categoryId or 'no category'})" for z in req.zones]
    lines += ["", "Already in the brief:"] + ([f"- {b}" for b in req.briefSoFar] or ["- (nothing yet)"])
    if req.history:
        lines += ["", "Conversation so far:"] + [f"{t.role}: {t.text}" for t in req.history]
    lines += ["", f"Designer: {req.message}"]
    try:
        raw, model = _call(CHAT_SYSTEM, CHAT_SCHEMA, "\n".join(lines), client_factory)
    except _Failed as e:
        return BriefChatResponse(status="default-fallback", reply="I can't reach the AI right now. Use the map to set goals and locks.", generatedAt=_now(), error=str(e))
    cats = {c.id for c in req.categories}
    zones = {z.id for z in req.zones}
    sg = []
    for g in raw.get("storeGoals", []):
        if g.get("kind") == "more-footfall" and g.get("categoryId") not in cats:
            continue
        sg.append(ChatStoreGoal(kind=g["kind"], categoryId=g.get("categoryId") if g.get("kind") == "more-footfall" else None))
    zg = [ChatZoneGoal(zoneId=g["zoneId"], aim=g["aim"]) for g in raw.get("zoneGoals", []) if g.get("zoneId") in zones]
    lz = list(dict.fromkeys(z for z in raw.get("lockZones", []) if z in zones))
    un = raw.get("untestable")
    return BriefChatResponse(status="ai-suggested", reply=str(raw.get("reply", ""))[:600], storeGoals=sg, zoneGoals=zg, lockZones=lz, untestable=(str(un)[:200] if un else None), model=model or MODEL, generatedAt=_now())
