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


# --------------------------------------------------------------------------------------------------------------------
# A whole new layout: design concepts the app builds and simulates
# --------------------------------------------------------------------------------------------------------------------

Style = Literal["grid", "loop", "angled", "boutique"]


class ConceptCategory(BaseModel):
    id: str
    name: str = Field(max_length=120)
    demandPct: float
    floorPct: float
    role: str | None = None


class ConceptRequest(BaseModel):
    storeType: str = Field(default="", max_length=120)
    widthM: float
    depthM: float
    entranceSide: str = Field(default="", max_length=20)
    brief: list[PlanItem] = Field(default_factory=list, max_length=40)
    customGoal: str | None = Field(default=None, max_length=400)
    categories: list[ConceptCategory] = Field(default_factory=list, max_length=40)
    findings: list[str] = Field(default_factory=list, max_length=20)
    fixtures: list[str] = Field(default_factory=list, max_length=40)
    """The store's own fixtures per category, e.g. "Skincare: 3 gondolas, 1 discovery table"."""
    ideas: bool = True
    """Also propose up to 2 new fixture ideas."""
    principles: list[str] = Field(default_factory=list, max_length=20)
    """The designer's design principles: followed over the usual retail rules."""


Finish = Literal["body", "top", "product", "glass", "light", "dark"]


class IdeaPart(BaseModel):
    shape: Literal["box", "cylinder"]
    x: float
    """Centre, metres from the fixture's centre: x along its width, y along its depth, z the part's bottom."""
    y: float
    z: float
    w: float
    d: float
    h: float
    finish: Finish


class Idea(BaseModel):
    name: str
    why: str
    categoryId: str
    widthM: float
    depthM: float
    heightM: float
    parts: list[IdeaPart]


class Concept(BaseModel):
    name: str
    style: Style
    angle: float = 0
    aisleM: float = 1.5
    order: list[str]
    """Category ids from the entrance (first) to the back of the store (last)."""
    floorPct: dict[str, float]
    why: str
    ideas: list[Idea] = Field(default_factory=list)


class ConceptResponse(BaseModel):
    status: Literal["ai-suggested", "default-fallback"]
    concepts: list[Concept] = Field(default_factory=list)
    model: str | None = None
    generatedAt: str
    error: str | None = None


CONCEPT_SYSTEM = """You are a retail store planner. Propose ONE whole-store layout concept for this store: the
one you judge best serves the brief. The app keeps the walls, doors, pillars and checkout, and builds it: zones for every
category (sized by the floor share you give), fixtures in the style you pick, and a main walkway. Then it simulates
shoppers in it and fine-tunes it. The store keeps its OWN fixtures (listed below): the app moves each one into its
category's new zone, gondolas in rows in your style, feature fixtures (tables, stages, counters) by the main walkway.
Give exactly one concept with:
- name: 2-4 words.
- style: 'grid' (straight parallel aisles), 'loop' (a racetrack walkway round a central block), 'angled' (aisles at an
  angle, open to the entrance), or 'boutique' (free-standing tables and islands, wide spaces).
- angle: aisle angle in degrees for 'angled' (15-60) or 'boutique' (0-45); 0 otherwise.
- aisleM: aisle width in metres (1.2-2.4).
- order: EVERY category id, from the entrance to the back. Use retail practice: destination (planned, high-demand)
  categories deeper so shoppers pass others; impulse and new or promoted categories near the entrance and main path;
  the brief's categories where it wants them. Services that need privacy (spa, treatment, consultation, fitting
  rooms) go last: the app always puts them at the back, off the main walkway.
- floorPct: the floor share per category id (sums to about 100). Start from demand; a category may get more floor than
  its demand when the brief wants it seen, less when it is over-spaced. No category below 3.
- why: one plain sentence on the idea (max 25 words), naming the retail principle (or the designer's principle it follows).
- ideas: 0-2 NEW fixtures the store does not have, each one a concrete retail idea that serves the brief or a finding
  (e.g. a tester bar, a sampling island, a display plinth) - not a generic gondola or shelf. Leave it empty when told to,
  or when nothing would clearly help. For each: name (2-4 words), why (one sentence, max 25 words), categoryId (the
  category whose zone it goes in), widthM (0.6-4), depthM (0.4-3), heightM (0.3-2.6), and parts: 3-12 simple shapes
  that build it, so it reads as that fixture in 3D. Each part: shape 'box' or 'cylinder' (w = diameter, d = w), centre
  x (along the width) and y (along the depth) in metres from the fixture's centre, z the part's bottom above the floor,
  size w, d, h, and finish: 'body' (main carcass), 'top' (worktop), 'product' (goods on display), 'glass' (mirror,
  screen, vitrine), 'light' (light box, sign), 'dark' (base, stool seat, frame). Keep every part inside the footprint.
Use only the given ids."""

CONCEPT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "concepts": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "name": {"type": "string"},
                    "style": {"type": "string", "enum": ["grid", "loop", "angled", "boutique"]},
                    "angle": {"type": "number"},
                    "aisleM": {"type": "number"},
                    "order": {"type": "array", "items": {"type": "string"}},
                    "floor": {"type": "array", "items": {"type": "object", "additionalProperties": False, "properties": {"id": {"type": "string"}, "pct": {"type": "number"}}, "required": ["id", "pct"]}},
                    "why": {"type": "string"},
                    "ideas": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "additionalProperties": False,
                            "properties": {
                                "name": {"type": "string"},
                                "why": {"type": "string"},
                                "categoryId": {"type": "string"},
                                "widthM": {"type": "number"},
                                "depthM": {"type": "number"},
                                "heightM": {"type": "number"},
                                "parts": {
                                    "type": "array",
                                    "items": {
                                        "type": "object",
                                        "additionalProperties": False,
                                        "properties": {
                                            "shape": {"type": "string", "enum": ["box", "cylinder"]},
                                            "x": {"type": "number"}, "y": {"type": "number"}, "z": {"type": "number"},
                                            "w": {"type": "number"}, "d": {"type": "number"}, "h": {"type": "number"},
                                            "finish": {"type": "string", "enum": ["body", "top", "product", "glass", "light", "dark"]},
                                        },
                                        "required": ["shape", "x", "y", "z", "w", "d", "h", "finish"],
                                    },
                                },
                            },
                            "required": ["name", "why", "categoryId", "widthM", "depthM", "heightM", "parts"],
                        },
                    },
                },
                "required": ["name", "style", "angle", "aisleM", "order", "floor", "why", "ideas"],
            },
        },
    },
    "required": ["concepts"],
}


def _concept_user(req: ConceptRequest) -> str:
    lines = [f"Store type: {req.storeType or 'retail store'}", f"Floor: {req.widthM:.0f} m x {req.depthM:.0f} m, entrance on the {req.entranceSide or 'front'} side"]
    if req.principles:
        lines += ["", "The designer's design principles (follow these first; they outrank the usual retail rules):"]
        lines += [f"- {p[:600]}" for p in req.principles]
    lines += ["", "Brief:"]
    lines += [f"- {b.text}" for b in req.brief] or ["- (none)"]
    if req.customGoal:
        lines += ["", f"Designer's own goal: {req.customGoal}"]
    lines += ["", "Categories (id: name, share of demand, share of floor now, role):"]
    lines += [f"- {c.id}: {c.name}, demand {c.demandPct:.0f}%, floor {c.floorPct:.0f}%{f', {c.role}' if c.role else ''}" for c in req.categories]
    if req.fixtures:
        lines += ["", "The store's own fixtures (they all move into the new layout):"] + [f"- {f}" for f in req.fixtures]
    if req.findings:
        lines += ["", "What the simulation of the current layout found:"] + [f"- {f}" for f in req.findings]
    lines += ["", "New fixture ideas: up to 2." if req.ideas else "New fixture ideas: none (leave ideas empty)."]
    return "\n".join(lines)


def _clamp(v: Any, lo: float, hi: float, default: float) -> float:
    try:
        f = float(v)
    except (TypeError, ValueError):
        return default
    return default if f != f else max(lo, min(hi, f))


def _idea(raw: dict[str, Any], ids: list[str]) -> Idea | None:
    """An AI fixture idea, sized to sense and with every part kept inside its footprint, or None."""
    if str(raw.get("categoryId")) not in ids:
        return None
    W = _clamp(raw.get("widthM"), 0.6, 4, 1.2)
    D = _clamp(raw.get("depthM"), 0.4, 3, 0.8)
    H = _clamp(raw.get("heightM"), 0.3, 2.6, 1.0)
    parts: list[IdeaPart] = []
    for p in (raw.get("parts") or [])[:12]:
        shape = p.get("shape") if p.get("shape") in ("box", "cylinder") else "box"
        w = _clamp(p.get("w"), 0.03, W, W)
        d = w if shape == "cylinder" else _clamp(p.get("d"), 0.03, D, D)
        if shape == "cylinder":
            w = d = min(w, D)
        h = _clamp(p.get("h"), 0.02, H, 0.1)
        z = _clamp(p.get("z"), 0, H - h, 0)
        x = _clamp(p.get("x"), -(W - w) / 2, (W - w) / 2, 0)
        y = _clamp(p.get("y"), -(D - d) / 2, (D - d) / 2, 0)
        finish = p.get("finish") if p.get("finish") in ("body", "top", "product", "glass", "light", "dark") else "body"
        parts.append(IdeaPart(shape=shape, x=x, y=y, z=z, w=w, d=d, h=h, finish=finish))
    if not parts:
        return None
    return Idea(name=str(raw.get("name", "New fixture"))[:40], why=str(raw.get("why", ""))[:220], categoryId=str(raw["categoryId"]), widthM=W, depthM=D, heightM=H, parts=parts)


def propose_concepts(req: ConceptRequest, client_factory: ClientFactory | None = None) -> ConceptResponse:
    ids = [c.id for c in req.categories]
    try:
        raw, model = _call(CONCEPT_SYSTEM, CONCEPT_SCHEMA, _concept_user(req), client_factory)
    except _Failed as e:
        return ConceptResponse(status="default-fallback", generatedAt=_now(), error=str(e))
    out: list[Concept] = []
    for c in raw.get("concepts", [])[:1]:
        order = [i for i in dict.fromkeys(str(x) for x in c.get("order", [])) if i in ids]
        order += [i for i in ids if i not in order]  # every category gets a place
        floor = {str(f["id"]): max(3.0, float(f["pct"])) for f in c.get("floor", []) if str(f.get("id")) in ids}
        for c0 in req.categories:
            floor.setdefault(c0.id, max(3.0, c0.floorPct or c0.demandPct))
        total = sum(floor.values()) or 1
        style = c.get("style") if c.get("style") in ("grid", "loop", "angled", "boutique") else "grid"
        out.append(Concept(
            name=str(c.get("name", "Concept"))[:40], style=style, angle=max(0.0, min(60.0, float(c.get("angle", 0) or 0))),
            aisleM=max(1.2, min(2.4, float(c.get("aisleM", 1.5) or 1.5))), order=order,
            floorPct={k: v * 100 / total for k, v in floor.items()}, why=str(c.get("why", ""))[:220],
            ideas=[i for i in (_idea(x, ids) for x in (c.get("ideas") or [])[:2] if isinstance(x, dict)) if i] if req.ideas else [],
        ))
    if not out:
        return ConceptResponse(status="default-fallback", generatedAt=_now(), error="The AI returned no concepts.")
    return ConceptResponse(status="ai-suggested", concepts=out, model=model or MODEL, generatedAt=_now())
