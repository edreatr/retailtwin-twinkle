"""AI suggestions for inputs the lookup tables do not cover (docs/MODEL.md, "Context and AI suggestions").

Built-in scenarios and built-in categories take their numbers from lookup tables in the front end, each with a short
written justification. The AI is called only for what those tables cannot cover:

- suggest_mix:     the mission mix for a CUSTOM scenario, from the user's description of it. Location is NOT sent: the
                   area lookup table applies location on top, so location is counted once.
- suggest_weights: relative category weights when the store has CUSTOM categories.
- suggest_context: the Context section's one "Suggest" action, from store type, location and categories: the mission
                   mix, per-category properties (weight, destination / impulse, dwell range, stop multiplier, sources,
                   confidence) and an arrival rate per hour, each with low / base / high.

The AI never suggests mission behaviour values (speed, stop chance per mission, crowd tolerance): those come from the
model in frontend/src/domain/model.ts. Per-category dwell and a relative stop multiplier are category properties and may
be suggested (bounded; neutral defaults are 30 s and 1). Answers are hypotheses to edit and replace with measured counts. The API key is read from
the backend's environment (ANTHROPIC_API_KEY) and never reaches the front end. Any failure returns documented defaults,
labelled 'default-fallback', so the workflow never depends on the AI.
"""
from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone
from typing import Any, Callable, Literal

import anthropic
from pydantic import BaseModel, Field, ValidationError, field_validator

MISSIONS = ("quick", "considered", "exploratory", "social")
DEFAULT_MIX = {"quick": 32, "considered": 43, "exploratory": 14, "social": 11}
FALLBACK_RANGE = 0.25  # ± around each default; a labelled assumption
DWELL_DEFAULT_SEC = 30.0  # placeholder baseline, as in the front end
DWELL_MIN_SEC, DWELL_MAX_SEC = 5.0, 600.0
STOP_MULT_MIN, STOP_MULT_MAX = 0.5, 2.0
ARRIVALS_DEFAULT = 90.0  # the Normal scenario's moderate level (assumption)
ARRIVALS_MIN, ARRIVALS_MAX = 1.0, 5000.0
MODEL = os.environ.get("RETAILTWIN_SUGGEST_MODEL", "claude-opus-5-5")
logger = logging.getLogger(__name__)

ClientFactory = Callable[[], Any]


def default_client() -> anthropic.Anthropic:
    # Reads ANTHROPIC_API_KEY (or another configured credential) from the backend environment.
    return anthropic.Anthropic(timeout=180.0, max_retries=1)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# --------------------------------------------------------------------------------------------------------------------
# Request / response models
# --------------------------------------------------------------------------------------------------------------------

class WeightsRequest(BaseModel):
    location: str | None = Field(default=None, max_length=200)
    storeType: str = Field(min_length=1, max_length=100)
    categories: list[str] = Field(min_length=1, max_length=30)

    @field_validator("categories")
    @classmethod
    def _names(cls, v: list[str]) -> list[str]:
        out = [c.strip() for c in v]
        if any(not c or len(c) > 80 for c in out):
            raise ValueError("each category name must be 1-80 characters")
        if len({c.lower() for c in out}) != len(out):
            raise ValueError("category names must be unique")
        return out


class MixRequest(BaseModel):
    storeType: str = Field(min_length=1, max_length=100)
    scenarioName: str = Field(min_length=1, max_length=120)
    description: str = Field(min_length=3, max_length=1000)
    dayType: Literal["weekday", "weekend", "custom"] = "weekday"


class MixRange(BaseModel):
    base: float
    low: float
    high: float


class CategorySuggestion(BaseModel):
    name: str
    weight: float
    low: float
    high: float
    type: Literal["destination", "impulse"]
    rationale: str
    sources: list[str]
    confidence: Literal["low", "medium", "high"]


class ContextRequest(BaseModel):
    location: str | None = Field(default=None, max_length=200)
    storeSetting: str | None = Field(default=None, max_length=100)
    storeType: str = Field(min_length=1, max_length=100)
    categories: list[str] = Field(min_length=1, max_length=30)
    openingHours: str | None = Field(default=None, max_length=40)
    # A CUSTOM scenario: what is happening (e.g. a pop-up event) and which kind of day. Built-in scenarios never call the AI.
    scenarioDescription: str | None = Field(default=None, max_length=1000)
    dayType: Literal["weekday", "weekend", "custom"] | None = None
    # What each zone (category) holds, in the same order as `categories`; context for who the scenario brings.
    categoryDescriptions: list[str | None] | None = Field(default=None, max_length=30)
    # What the client told the designer about the store (brands, kind of store, location, shoppers), from the set-up flow.
    storeNotes: str | None = Field(default=None, max_length=1500)

    _names = field_validator("categories")(WeightsRequest._names.__func__)


class Reference(BaseModel):
    """A web page the AI found and cited while researching the zones: a real search result, never written by the model."""
    id: int
    title: str
    url: str
    # The passage of the page that speaks to this zone (up to ~150 characters, as the search tool returns it).
    quote: str | None = None
    # Every passage the research cited from this page (up to 3); `quote` is picked from these per zone.
    quotes: list[str] = Field(default=[], exclude=True)


class CategoryProps(CategorySuggestion):
    dwellSec: MixRange
    stopMultiplier: float
    # The researched pages that support this zone's values (zone estimates only; empty elsewhere).
    references: list[Reference] = []


class GroupEstimate(BaseModel):
    """One mission's people who come with someone (percent) and the average size of those groups (2-4)."""
    inGroupsPct: float
    avgSize: float


class ContextSuggestion(BaseModel):
    status: Literal["ai-suggested", "default-fallback"]
    missionMix: dict[str, MixRange]
    mixRationale: str
    categories: list[CategoryProps]
    arrivalsPerHour: MixRange
    arrivalsRationale: str
    # Who shoppers come with, per mission; None when the AI was unavailable (the app then uses its built-in values).
    groups: dict[str, GroupEstimate] | None = None
    groupsRationale: str = ""
    model: str | None
    generatedAt: str
    inputs: ContextRequest
    error: str | None = None


class WeightSuggestion(BaseModel):
    status: Literal["ai-suggested", "default-fallback"]
    categories: list[CategorySuggestion]
    model: str | None
    generatedAt: str
    inputs: WeightsRequest
    error: str | None = None


class CategoryInput(BaseModel):
    """One zone of the store: its name and the designer's description of what it holds."""
    name: str = Field(min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=600)
    # What the designer knows about this category (sales share, counts, "best seller"...). Outranks general knowledge.
    notes: str | None = Field(default=None, max_length=500)
    # Brands sold in the zone (client form), so the research and the estimate know what it really holds.
    brands: list[str] | None = Field(default=None, max_length=40)


class CategoriesRequest(BaseModel):
    """Design page: every category's demand and behaviour, from the category itself plus anything the designer knows."""
    location: str | None = Field(default=None, max_length=200)
    storeSetting: str | None = Field(default=None, max_length=100)
    storeType: str = Field(min_length=1, max_length=100)
    categories: list[CategoryInput] = Field(min_length=1, max_length=30)
    # Store-wide information from the designer (e.g. a sales summary).
    notes: str | None = Field(default=None, max_length=1500)

    @field_validator("categories")
    @classmethod
    def _unique(cls, v: list[CategoryInput]) -> list[CategoryInput]:
        names = [c.name.strip() for c in v]
        if any(not n for n in names):
            raise ValueError("each category name must be 1-80 characters")
        if len({n.lower() for n in names}) != len(names):
            raise ValueError("category names must be unique")
        return [CategoryInput(name=n, description=(c.description or "").strip() or None, notes=(c.notes or "").strip() or None,
                              brands=[b.strip()[:80] for b in c.brands or [] if b.strip()] or None) for n, c in zip(names, v)]


class CategoriesSuggestion(BaseModel):
    status: Literal["ai-suggested", "default-fallback"]
    categories: list[CategoryProps]
    model: str | None
    generatedAt: str
    inputs: CategoriesRequest
    # Consistency checks the answer still failed after one retry; shown to the designer to review.
    warnings: list[str] = []
    error: str | None = None
    # Share of shoppers who buy (walk to a checkout), percent, and why. Used by the app for a custom store type only:
    # it decides who walks to the checkout counter, never sales.
    checkoutPct: int | None = None
    checkoutRationale: str | None = None


class MixSuggestion(BaseModel):
    status: Literal["ai-suggested", "default-fallback"]
    missionMix: dict[str, MixRange]
    rationale: str
    model: str | None
    generatedAt: str
    inputs: MixRequest
    error: str | None = None


# --------------------------------------------------------------------------------------------------------------------
# Prompts and output schemas
# --------------------------------------------------------------------------------------------------------------------

_RULES = """Rules:
- For every number give a base value and a plausible low and high, with low <= base <= high.
- Keep rationales to one short sentence, specific to the input.
- Never estimate behaviour values (walking speed, stop probability, dwell time, crowd tolerance).
- Never invent a source, a statistic or a URL."""

MIX_SYSTEM = """You help a store designer set up a shopper simulation. Estimate the mission mix (share of shoppers on
each of four shopping missions) for a custom scenario the designer describes. Shoppers differ by mission only:
- quick: a quick trip for a known item. High goal orientation, low engagement.
- considered: a considered purchase, comparing options. High goal orientation, high engagement.
- exploratory: browsing without a fixed goal, open to discovery. Low goal orientation, moderate engagement.
- social: shopping as a social or leisure outing, often in a group. Low goal orientation, high engagement.
A generic baseline is 32 / 43 / 14 / 11 (weak evidence from a hypermarket survey). Shift it for what the scenario
describes (an event, a promotion, a season...) and say why. Do NOT adjust for the store's location: the simulation
applies location separately, and doing it here would count it twice.
""" + _RULES

WEIGHTS_SYSTEM = """You help a store designer set up a shopper simulation. Estimate the relative demand weight of each
product category in the store, on a 0-100 scale (they will be normalised to sum to 100). Classify each category as
'destination' (shoppers come in for it) or 'impulse' (mostly bought when seen).
- Return every given category exactly once, spelled exactly as given.
- In 'sources', list only real publications or datasets you are confident exist; otherwise return an empty list.
- Use 'low' confidence unless you have specific evidence for this store type and market.
""" + _RULES

CONTEXT_SYSTEM = """You help a store designer set up a shopper simulation from the store's context: its type, location
(Singapore), setting and product categories. Suggest three things, each with a base value and a plausible low and high:
1. The mission mix (share of shoppers on each of four missions, summing to about 100):
   - quick: a quick trip for a known item. High goal orientation, low engagement.
   - considered: a considered purchase, comparing options. High goal orientation, high engagement.
   - exploratory: browsing without a fixed goal. Low goal orientation, moderate engagement.
   - social: a social or leisure outing, often in a group. Low goal orientation, high engagement.
   A generic baseline is 32 / 43 / 14 / 11 (weak proxy). Shift it for this store type and location and say why.
   If a scenario description is given, the mix and the arrival rate are for that scenario (e.g. an event or a quiet
   day), on the given kind of day. A secluded location or setting means fewer arrivals than a busy one.
   If storeNotes are given, they are what the client told the designer (brands carried, the kind of store, where it
   is, who shops there): treat them as stronger evidence than general knowledge, and say where they shaped a value.
2. For every category: a relative demand weight (0-100; normalised later), 'destination' or 'impulse', a typical dwell
   per stop in seconds (5-600; the placeholder is 30), and a stop multiplier (0.5-2, default 1) for how much more or less
   often shoppers stop on passing this category than average. Return every category exactly once, spelled as given.
3. Shoppers arriving per open hour, on average, for one store of this type and setting. Count people, not groups.
4. Who they come with, per mission: the percentage of that mission's people who come with someone (0-95) and the
   average size of those groups (2-4). Anchors: in a shopping street 55% of people walked with others on a working-day
   afternoon and 70% on a Saturday (Moussaïd et al. 2010); mall groups average about 2.5 people, mostly pairs. Errand
   stores (grocery, pharmacy) get far fewer groups, leisure shopping and events more; social outings are nearly always
   groups, quick trips mostly alone. Say why in groupsRationale (one or two sentences).
In 'sources' list only real publications or datasets you are confident exist; otherwise an empty list. Use 'low'
confidence unless you have specific evidence for this store type and market.
""" + _RULES.replace("- Never estimate behaviour values (walking speed, stop probability, dwell time, crowd tolerance).",
                     "- Never estimate per-mission behaviour (walking speed, stop chance per mission, crowd tolerance).")

_RANGE = {"type": "object", "properties": {"base": {"type": "number"}, "low": {"type": "number"}, "high": {"type": "number"}}, "required": ["base", "low", "high"], "additionalProperties": False}

MIX_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "missionMix": {"type": "object", "properties": {m: _RANGE for m in MISSIONS}, "required": list(MISSIONS), "additionalProperties": False},
        "rationale": {"type": "string"},
    },
    "required": ["missionMix", "rationale"],
    "additionalProperties": False,
}

WEIGHTS_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "categories": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "weight": {"type": "number"},
                    "low": {"type": "number"},
                    "high": {"type": "number"},
                    "type": {"type": "string", "enum": ["destination", "impulse"]},
                    "rationale": {"type": "string"},
                    "sources": {"type": "array", "items": {"type": "string"}},
                    "confidence": {"type": "string", "enum": ["low", "medium", "high"]},
                },
                "required": ["name", "weight", "low", "high", "type", "rationale", "sources", "confidence"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["categories"],
    "additionalProperties": False,
}


CONTEXT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "missionMix": MIX_SCHEMA["properties"]["missionMix"],
        "mixRationale": {"type": "string"},
        "categories": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    **WEIGHTS_SCHEMA["properties"]["categories"]["items"]["properties"],
                    "dwellSec": _RANGE,
                    "stopMultiplier": {"type": "number"},
                },
                "required": [*WEIGHTS_SCHEMA["properties"]["categories"]["items"]["required"], "dwellSec", "stopMultiplier"],
                "additionalProperties": False,
            },
        },
        "arrivalsPerHour": _RANGE,
        "arrivalsRationale": {"type": "string"},
        "groups": {
            "type": "object",
            "properties": {m: {"type": "object", "properties": {"inGroupsPct": {"type": "number"}, "avgSize": {"type": "number"}}, "required": ["inGroupsPct", "avgSize"], "additionalProperties": False} for m in MISSIONS},
            "required": list(MISSIONS),
            "additionalProperties": False,
        },
        "groupsRationale": {"type": "string"},
    },
    "required": ["missionMix", "mixRationale", "categories", "arrivalsPerHour", "arrivalsRationale", "groups", "groupsRationale"],
    "additionalProperties": False,
}


CATEGORIES_SYSTEM = """You help a store designer set up a shopper simulation. The store is divided into zones; each entry in
'categories' is one zone, given by its name and, when the designer wrote one, a description of what it holds (e.g.
"Discovery zone" - "new arrivals, new equipment") and the brands it sells. Read them together as the zone's context.
Judge the GENERAL demand for each zone in this type of store, wherever the store is: do not consider any particular
location, neighbourhood or day (those are applied separately, later). For every zone give:
- pull: how strongly the zone draws shoppers who come into this store, on a 1-10 scale judged on its own (not shared
  out between zones): 1-3 low (people rarely come in for it), 4-6 typical, 7-8 high, 9-10 the main reason people walk
  in. Use whole numbers.
- type: 'destination' (people come to the store for it) or 'impulse' (picked up in passing).
- dwellSec: typical time a shopper spends at one stop browsing it, in seconds (5-600). Products people compare, try or
  sample take longer; grab-and-go items are quick.
- stopMultiplier: how much more or less often than average a passing shopper stops at it (0.5-2; 1 is average).
  Eye-catching, giftable or sampled products are above 1; plain staples below.
The designer may give their own information, per zone ('notes') or for the whole store. It is real knowledge of their
shop and outranks general knowledge: use it (e.g. a best seller gets a high pull) and say in the rationale that the
designer's information was used. Where nothing is given, judge from the zone itself and the store type.
The values must make sense together: an impulse zone is usually browsed more briefly than a destination one, and the
zones should not all get the same pull unless they really are alike.
Also give, for the whole store:
- checkoutPct: the typical share of people who walk into this type of store and buy something (the in-store conversion
  rate), as a whole number of percent (2-95). Published ranges: grocery and convenience about 40-75%, fashion and
  apparel about 15-35%, electronics and furniture about 8-20%, luxury and jewellery about 5-12%. Place this store type
  within or between them; use the designer's information if it gives a figure.
- checkoutRationale: one short sentence on why.
The payload includes 'research': notes from a web search on these zones, where [n] marks a claim taken from source n,
and 'sources': the numbered pages found. Use that evidence alongside the zone itself and the store type. In 'sourceIds'
give the numbers of the sources that support this zone's values: every zone the research covers must cite at least one,
and a source may support several zones. Cite only numbers from 'sources', and only for what the source actually says.
Set 'usedDesignerInfo' to true when the designer's information shaped the value.
Return every zone exactly once, spelled as given. Confidence: 'medium' when a cited source speaks directly to this kind
of zone in this kind of store; 'high' only when the designer's own data sets the value; otherwise 'low'.
Rules:
- For dwellSec give a base value and a plausible low and high, with low <= base <= high.
- Keep rationales to one short sentence, specific to the zone.
- Never invent a source, a statistic or a URL."""

PULL_MIN, PULL_MAX, PULL_DEFAULT = 1, 10, 5

RESEARCH_SYSTEM = """You research evidence for a store designer's shopper simulation. You are given a type of store and
its zones (each a name and, sometimes, a description of what it holds and the brands it sells). Search the web for published evidence on how
strongly shoppers are drawn to each zone's products in this type of store: category sales shares, shopper surveys,
footfall, dwell or conversion studies, industry reports. Prefer industry bodies, research firms, academic work and
established trade press over blogs and vendor marketing. One search can cover several zones.
Then, for each zone in turn, write one to three sentences on what the evidence says, citing the pages you found. If
you found nothing that speaks to a zone, say so plainly rather than stretching a source to fit."""
RESEARCH_MAX_SEARCHES = 6
RESEARCH_MAX_REFERENCES = 20
RESEARCH_MAX_CONTINUATIONS = 3  # pause_turn: the server paused a long search turn; resend to let it finish

CATEGORIES_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "categories": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "pull": {"type": "integer"},
                    "type": {"type": "string", "enum": ["destination", "impulse"]},
                    "dwellSec": _RANGE,
                    "stopMultiplier": {"type": "number"},
                    "rationale": {"type": "string"},
                    "sourceIds": {"type": "array", "items": {"type": "integer"}},
                    "usedDesignerInfo": {"type": "boolean"},
                    "confidence": {"type": "string", "enum": ["low", "medium", "high"]},
                },
                "required": ["name", "pull", "type", "dwellSec", "stopMultiplier", "rationale", "sourceIds", "usedDesignerInfo", "confidence"],
                "additionalProperties": False,
            },
        },
        "checkoutPct": {"type": "integer"},
        "checkoutRationale": {"type": "string"},
    },
    "required": ["categories", "checkoutPct", "checkoutRationale"],
    "additionalProperties": False,
}

CHECKOUT_MIN, CHECKOUT_MAX = 2, 95


def _checkout(raw: dict[str, Any]) -> tuple[int | None, str | None]:
    """The store's checkout share, clamped to 2-95%; None when missing or not a number."""
    v = raw.get("checkoutPct")
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None, None
    why = raw.get("checkoutRationale")
    return int(round(_clamp(float(v), CHECKOUT_MIN, CHECKOUT_MAX))), (why.strip() if isinstance(why, str) and why.strip() else None)


# --------------------------------------------------------------------------------------------------------------------
# Normalisation of the model's answers
# --------------------------------------------------------------------------------------------------------------------

def _ordered(low: float, base: float, high: float, lo: float = 0.0, hi: float = float("inf")) -> tuple[float, float, float]:
    """Clamp to [lo, hi] and force low <= base <= high."""
    base = min(hi, max(lo, base))
    low = min(base, max(lo, low))
    high = max(base, min(hi, high))
    return low, base, high


def _largest_remainder(values: dict[str, float], total: int = 100) -> dict[str, int]:
    s = sum(values.values())
    if s <= 0:
        even = {k: total // len(values) for k in values}
        even[next(iter(values))] += total - sum(even.values())
        return even
    exact = {k: v / s * total for k, v in values.items()}
    out = {k: int(v) for k, v in exact.items()}
    for k in sorted(exact, key=lambda k: exact[k] - out[k], reverse=True)[: total - sum(out.values())]:
        out[k] += 1
    return out


def normalise_mix(raw: dict[str, Any], req: MixRequest, model: str) -> MixSuggestion:
    """Mix bases become integers summing to 100; every range is ordered and within 0-100."""
    mix_raw = raw["missionMix"]
    bases = {m: max(0.0, float(mix_raw[m]["base"])) for m in MISSIONS}
    scale = 100 / sum(bases.values()) if sum(bases.values()) > 0 else 0
    ints = _largest_remainder(bases)
    mix: dict[str, MixRange] = {}
    for m in MISSIONS:
        lo, b, hi = _ordered(float(mix_raw[m]["low"]) * scale, ints[m], float(mix_raw[m]["high"]) * scale, 0, 100)
        mix[m] = MixRange(base=b, low=round(lo), high=round(hi))
    return MixSuggestion(status="ai-suggested", missionMix=mix, rationale=str(raw.get("rationale", ""))[:400], model=model, generatedAt=_now(), inputs=req)


def normalise_weights(raw: dict[str, Any], req: WeightsRequest, model: str) -> WeightSuggestion:
    """Weights sum to 100, ranges are ordered, and exactly the requested categories come back (a missing one gets the
    mean weight, labelled; extras are dropped)."""
    by_name = {str(c["name"]).strip().lower(): c for c in raw["categories"]}
    found = [by_name.get(n.lower()) for n in req.categories]
    known = [float(c["weight"]) for c in found if c is not None]
    mean_w = (sum(known) / len(known)) if known else 1.0
    weights = [max(0.0, float(c["weight"])) if c is not None else mean_w for c in found]
    total = sum(weights)
    k = 100 / total if total > 0 else 0
    cats: list[CategorySuggestion] = []
    for name, c, w in zip(req.categories, found, weights):
        base = w * k if total > 0 else 100 / len(req.categories)
        if c is None:
            cats.append(CategorySuggestion(name=name, weight=round(base, 1), low=round(base * (1 - FALLBACK_RANGE), 1), high=round(base * (1 + FALLBACK_RANGE), 1),
                                           type="destination", rationale="Not returned by the model; mean weight used.", sources=[], confidence="low"))
            continue
        lo, b, hi = _ordered(float(c["low"]) * k, base, float(c["high"]) * k, 0, 100)
        cats.append(CategorySuggestion(name=name, weight=round(b, 1), low=round(lo, 1), high=round(hi, 1), type=c["type"], rationale=str(c["rationale"])[:300],
                                       sources=[str(s)[:300] for s in c.get("sources", [])][:5], confidence=c["confidence"]))
    return WeightSuggestion(status="ai-suggested", categories=cats, model=model, generatedAt=_now(), inputs=req)


def _clamp(v: float, lo: float, hi: float) -> float:
    return min(hi, max(lo, v))


def _category_props(raw_cats: list[dict[str, Any]], names: list[str], location: str | None, store_type: str, model: str) -> list[CategoryProps]:
    """Weights as normalise_weights (sum to 100, exactly the requested categories), plus dwell (5-600 s, ordered) and
    stop multiplier (0.5-2); a category the model left out gets the placeholders."""
    w = normalise_weights({"categories": raw_cats}, WeightsRequest(location=location, storeType=store_type, categories=names), model)
    by_name = {str(c["name"]).strip().lower(): c for c in raw_cats}
    cats: list[CategoryProps] = []
    for c in w.categories:
        r = by_name.get(c.name.lower())
        if r is None:
            dwell, mult = MixRange(base=DWELL_DEFAULT_SEC, low=DWELL_DEFAULT_SEC, high=DWELL_DEFAULT_SEC), 1.0
        else:
            lo, b, hi = _ordered(float(r["dwellSec"]["low"]), float(r["dwellSec"]["base"]), float(r["dwellSec"]["high"]), DWELL_MIN_SEC, DWELL_MAX_SEC)
            dwell, mult = MixRange(base=round(b), low=round(lo), high=round(hi)), round(_clamp(float(r["stopMultiplier"]), STOP_MULT_MIN, STOP_MULT_MAX), 2)
        cats.append(CategoryProps(**c.model_dump(), dwellSec=dwell, stopMultiplier=mult))
    return cats


def _pull_props(raw_cats: list[dict[str, Any]], names: list[str], model: str, refs: list[Reference] | None = None) -> list[CategoryProps]:
    """Each zone's 1-10 pull (whole number, clamped) as its weight, with dwell (5-600 s, ordered) and stop multiplier
    (0.5-2). A zone the model left out gets the placeholders. Pulls are each zone's own score: never shared out.
    Sources are the researched pages the zone cites by number; a number that is not in the list is dropped."""
    by_id = {r.id: r for r in refs or []}
    by_name = {str(c["name"]).strip().lower(): c for c in raw_cats}
    out: list[CategoryProps] = []
    for name in names:
        r = by_name.get(name.lower())
        if r is None:
            d = MixRange(base=DWELL_DEFAULT_SEC, low=DWELL_DEFAULT_SEC, high=DWELL_DEFAULT_SEC)
            out.append(CategoryProps(name=name, weight=PULL_DEFAULT, low=PULL_DEFAULT, high=PULL_DEFAULT, type="destination",
                                     rationale="Not returned by the model; a typical pull used.", sources=[], confidence="low", dwellSec=d, stopMultiplier=1.0))
            continue
        pull = int(round(_clamp(float(r["pull"]), PULL_MIN, PULL_MAX)))
        lo, b, hi = _ordered(float(r["dwellSec"]["low"]), float(r["dwellSec"]["base"]), float(r["dwellSec"]["high"]), DWELL_MIN_SEC, DWELL_MAX_SEC)
        out.append(CategoryProps(name=name, weight=pull, low=max(PULL_MIN, pull - 1), high=min(PULL_MAX, pull + 1), type=r["type"],
                                 rationale=str(r["rationale"])[:300], confidence=r["confidence"], **_cited(r, by_id),
                                 dwellSec=MixRange(base=round(b), low=round(lo), high=round(hi)),
                                 stopMultiplier=round(_clamp(float(r["stopMultiplier"]), STOP_MULT_MIN, STOP_MULT_MAX), 2)))
    return out


_ZONE_FILLER = {"zone", "area", "section", "corner", "bar", "the", "and", "of", "&"}


def _for_zone(ref: Reference, zone: str) -> Reference:
    """The page with the quoted passage that names this zone (e.g. 'Makeup zone' -> a passage saying 'makeup'),
    falling back to the first passage cited from it."""
    words = [w for w in "".join(ch if ch.isalnum() else " " for ch in zone.lower()).split() if w not in _ZONE_FILLER and len(w) > 2]
    pick = next((q for q in ref.quotes if any(w.rstrip("s") in q.lower() for w in words)), ref.quotes[0] if ref.quotes else ref.quote)
    return ref.model_copy(update={"quote": pick})


def _clean_quote(text: str) -> str | None:
    """A cited passage without markdown table bars, emphasis or heading marks."""
    t = " ".join(str(text or "").replace("|", " ").replace("**", "").replace("#", "").split())
    return t[:300] or None


def _cited(r: dict[str, Any], by_id: dict[int, Reference]) -> dict[str, Any]:
    """The zone's references (cited ids that exist, in order, no repeats) and its source labels for older clients."""
    ids: list[int] = []
    for x in r.get("sourceIds", []):
        try:
            i = int(x)
        except (TypeError, ValueError):
            continue
        if i in by_id and i not in ids:
            ids.append(i)
    refs = [_for_zone(by_id[i], str(r.get("name", ""))) for i in ids][:6]
    labels = (["Designer's information"] if r.get("usedDesignerInfo") else []) + [f"{x.title} ({x.url})" for x in refs]
    return {"references": refs, "sources": labels}


def category_checks(cats: list[CategoryProps], req: "CategoriesRequest", researched: bool = False) -> list[str]:
    """Does the estimate make sense? Plain checks a reviewer would make; each failure is one sentence."""
    issues: list[str] = []
    dest = [c for c in cats if c.type == "destination"]
    imp = [c for c in cats if c.type == "impulse"]
    if dest and imp:
        slow = [c.name for c in imp if c.dwellSec.base > max(d.dwellSec.base for d in dest)]
        if slow:
            issues.append(f"Impulse categories ({', '.join(slow)}) have a longer browse time than every destination category; impulse buys are usually quick.")
    if len(cats) >= 3 and len({round(c.weight) for c in cats}) == 1 and len({c.dwellSec.base for c in cats}) == 1:
        issues.append("Every zone got the same pull and browse time; the estimate should tell them apart.")
    if researched:
        bare = [c.name for c in cats if not c.references]
        if bare:
            issues.append(f"No source cited for {', '.join(bare)}: cite the research sources that support each zone (any that speak to it, even for the store type in general).")
    return issues


def normalise_context(raw: dict[str, Any], req: ContextRequest, model: str) -> ContextSuggestion:
    """Mix as normalise_mix; categories as normalise_weights plus dwell (5-600 s, ordered) and stop multiplier (0.5-2);
    arrivals clamped to 1-5000 per hour and ordered."""
    mix = normalise_mix({"missionMix": raw["missionMix"], "rationale": raw.get("mixRationale", "")},
                        MixRequest(storeType=req.storeType, scenarioName="Context", description="from context"), model)
    cats = _category_props(raw["categories"], req.categories, req.location, req.storeType, model)
    a = raw["arrivalsPerHour"]
    lo, b, hi = _ordered(float(a["low"]), float(a["base"]), float(a["high"]), ARRIVALS_MIN, ARRIVALS_MAX)
    return ContextSuggestion(status="ai-suggested", missionMix=mix.missionMix, mixRationale=mix.rationale, categories=cats,
                             arrivalsPerHour=MixRange(base=round(b), low=round(lo), high=round(hi)), arrivalsRationale=str(raw.get("arrivalsRationale", ""))[:400],
                             groups=_groups(raw.get("groups")), groupsRationale=str(raw.get("groupsRationale", ""))[:400],
                             model=model, generatedAt=_now(), inputs=req)


def _groups(raw: Any) -> dict[str, GroupEstimate] | None:
    """Per-mission group share (0-95%) and average group size (2-4), clamped; None if missing or malformed."""
    if not isinstance(raw, dict) or not all(isinstance(raw.get(m), dict) for m in MISSIONS):
        return None
    try:
        return {m: GroupEstimate(inGroupsPct=round(min(95.0, max(0.0, float(raw[m]["inGroupsPct"]))), 1),
                                 avgSize=round(min(4.0, max(2.0, float(raw[m]["avgSize"]))), 2)) for m in MISSIONS}
    except (KeyError, TypeError, ValueError):
        return None


def fallback_context(req: ContextRequest, error: str) -> ContextSuggestion:
    """Neutral defaults: the proxy mix, equal weights, 30 s dwell with no range, multiplier 1, 90 arrivals per hour."""
    m = fallback_mix(MixRequest(storeType=req.storeType, scenarioName="Context", description="from context"), error)
    w = fallback_weights(WeightsRequest(location=req.location, storeType=req.storeType, categories=req.categories), error)
    d = MixRange(base=DWELL_DEFAULT_SEC, low=DWELL_DEFAULT_SEC, high=DWELL_DEFAULT_SEC)
    return ContextSuggestion(
        status="default-fallback", missionMix=m.missionMix, mixRationale=m.rationale,
        categories=[CategoryProps(**c.model_dump(), dwellSec=d, stopMultiplier=1.0) for c in w.categories],
        arrivalsPerHour=MixRange(base=ARRIVALS_DEFAULT, low=round(ARRIVALS_DEFAULT * (1 - FALLBACK_RANGE)), high=round(ARRIVALS_DEFAULT * (1 + FALLBACK_RANGE))),
        arrivalsRationale="Default: the Normal scenario's moderate level (assumption).",
        model=None, generatedAt=_now(), inputs=req, error=error,
    )


def fallback_mix(req: MixRequest, error: str) -> MixSuggestion:
    """Documented default: the survey-proxy mix (32/43/14/11) with ±25% ranges."""
    return MixSuggestion(
        status="default-fallback",
        missionMix={m: MixRange(base=v, low=round(v * (1 - FALLBACK_RANGE)), high=round(v * (1 + FALLBACK_RANGE))) for m, v in DEFAULT_MIX.items()},
        rationale="Default mix: survey-weight proxy (Anić, Radas & Miller 2008). Weak evidence.",
        model=None, generatedAt=_now(), inputs=req, error=error,
    )


def fallback_weights(req: WeightsRequest, error: str) -> WeightSuggestion:
    """Documented default: equal category weights with ±25% ranges."""
    eq = 100 / len(req.categories)
    return WeightSuggestion(
        status="default-fallback",
        categories=[CategorySuggestion(name=n, weight=round(eq, 1), low=round(eq * (1 - FALLBACK_RANGE), 1), high=round(eq * (1 + FALLBACK_RANGE), 1), type="destination",
                                       rationale="Equal weights: no evidence available.", sources=[], confidence="low") for n in req.categories],
        model=None, generatedAt=_now(), inputs=req, error=error,
    )


# --------------------------------------------------------------------------------------------------------------------
# The call
# --------------------------------------------------------------------------------------------------------------------

class _Failed(Exception):
    """A call that should fall back; the message is shown to the user."""


def _api_reason(e: anthropic.APIStatusError) -> str:
    """The service's own error message (from the error body when it has one)."""
    body = e.body if isinstance(e.body, dict) else {}
    err = body.get("error") if isinstance(body.get("error"), dict) else {}
    return str(err.get("message") or e.message or "no details").strip()


def _call(system: str, schema: dict[str, Any], user: str, client_factory: ClientFactory | None) -> tuple[dict[str, Any], str]:
    """One structured Claude call. Returns (parsed JSON, serving model) or raises _Failed with a user-facing reason."""
    try:
        client = (client_factory or default_client)()
        response = client.beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",  # on a policy decline the API retries on a fallback model inside the same call
            output_config={"effort": "medium", "format": {"type": "json_schema", "schema": schema}},
            system=system,
            messages=[{"role": "user", "content": user}],
        )
    except anthropic.AuthenticationError:
        raise _Failed("The backend has no valid API key (set ANTHROPIC_API_KEY where the backend runs).")
    except anthropic.RateLimitError:
        raise _Failed("The AI service is rate-limited; try again in a minute.")
    except anthropic.APIStatusError as e:
        # Say what the service said (a bad request and a billing problem are both a 400), and log it in full.
        logger.warning("suggest: AI service error %s: %s", e.status_code, _api_reason(e))
        raise _Failed(f"The AI service returned an error ({e.status_code}): {_api_reason(e)}"[:300])
    except anthropic.APIConnectionError:
        raise _Failed("Could not reach the AI service.")
    except anthropic.AnthropicError as e:
        raise _Failed(f"AI client not configured: {e}"[:300])
    except TypeError as e:
        # The SDK raises a plain TypeError ("Could not resolve authentication method") when no credential is set.
        if "authentication" in str(e).lower():
            raise _Failed("AI client not configured: no API key (set ANTHROPIC_API_KEY where the backend runs).")
        logger.exception("suggest: unexpected client error")
        raise _Failed("Unexpected error calling the AI service.")
    except Exception:  # the endpoints must always answer with the labelled fallback, never a 500
        logger.exception("suggest: unexpected error")
        raise _Failed("Unexpected error calling the AI service.")

    if response.stop_reason == "refusal":
        raise _Failed("The AI model declined the request.")
    if response.stop_reason == "max_tokens":
        raise _Failed("The AI answer was cut off.")
    text = next((b.text for b in response.content if getattr(b, "type", None) == "text"), None)
    if not text:
        raise _Failed("The AI answer had no content.")
    try:
        return json.loads(text), getattr(response, "model", MODEL) or MODEL
    except json.JSONDecodeError:
        raise _Failed("The AI answer did not match the expected format (JSONDecodeError).")


ProgressEvent = dict[str, Any]
ProgressSink = Callable[[ProgressEvent], None]


def _report_block(block: Any, emit: ProgressSink) -> None:
    """Progress from one finished research block: the query of a web search as it is sent, then the pages it found.
    Both come from the search tool itself (not from text the model writes), so what the designer sees is real."""
    kind = getattr(block, "type", None)
    if kind == "server_tool_use" and getattr(block, "name", None) == "web_search":
        query = str((getattr(block, "input", None) or {}).get("query", "")).strip()
        if query:
            emit({"type": "search", "query": query[:200]})
    elif kind == "web_search_tool_result":
        results = getattr(block, "content", None)
        if not isinstance(results, list):  # an error object, not a list of results
            return
        for r in results[:6]:
            url = str(getattr(r, "url", "") or "")
            if url:
                emit({"type": "source", "title": (str(getattr(r, "title", "") or "").strip() or url)[:160], "url": url[:500]})


def research_zones(req: "CategoriesRequest", client_factory: ClientFactory | None = None, on_event: ProgressSink | None = None) -> tuple[str, list[Reference], str | None]:
    """Web research for the zone estimate: (notes with [n] markers, the cited pages numbered from 1, error or None).

    Sources are taken only from the search tool's citations (each carries the real page's URL, title and the passage
    used), never from text the model writes, so a source cannot be invented. With `on_event`, the call is streamed and
    each search query and the pages it returned are reported as they happen. Never raises."""
    zones = [{"name": c.name, **({"description": c.description} if c.description else {}), **({"brands": c.brands} if c.brands else {})}
             for c in req.categories]
    messages: list[dict[str, Any]] = [{"role": "user", "content": json.dumps({"storeType": req.storeType, "zones": zones}, ensure_ascii=False)}]
    responses = []
    try:
        client = (client_factory or default_client)()
        for _ in range(1 + RESEARCH_MAX_CONTINUATIONS):
            params: dict[str, Any] = dict(
                model=MODEL,
                max_tokens=16000,
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
                output_config={"effort": "medium"},
                system=RESEARCH_SYSTEM,
                # Direct calls, not dynamic filtering: only results Claude reads itself come back as citations.
                tools=[{"type": "web_search_20260209", "name": "web_search", "max_uses": RESEARCH_MAX_SEARCHES, "allowed_callers": ["direct"]}],
                messages=messages,
                timeout=300.0,
            )
            if on_event is None:
                response = client.beta.messages.create(**params)
            else:
                # Streamed, so each search and its pages reach the designer while the research is still going.
                with client.beta.messages.stream(**params) as stream:
                    for event in stream:
                        if event.type == "content_block_stop":
                            _report_block(event.content_block, on_event)
                    response = stream.get_final_message()
            responses.append(response)
            if response.stop_reason != "pause_turn":
                break
            messages = [*messages, {"role": "assistant", "content": response.content}]
    except anthropic.AuthenticationError:
        return "", [], "the backend has no valid API key"
    except anthropic.APIStatusError as e:
        logger.warning("research_zones: AI service error %s: %s", e.status_code, _api_reason(e))
        return "", [], f"the web search returned an error ({e.status_code}): {_api_reason(e)}"[:300]
    except anthropic.APIConnectionError:
        return "", [], "could not reach the AI service to search"
    except Exception:  # research is optional: the estimate goes ahead without sources
        logger.exception("research_zones: unexpected error")
        return "", [], "the web search failed"
    if responses and responses[-1].stop_reason == "refusal":
        return "", [], "the AI model declined the search"

    refs: dict[str, Reference] = {}
    parts: list[str] = []
    for response in responses:
        for block in response.content:
            if getattr(block, "type", None) != "text":
                continue
            marks = []
            for c in getattr(block, "citations", None) or []:
                url = getattr(c, "url", None)
                if getattr(c, "type", None) != "web_search_result_location" or not url:
                    continue
                quote = _clean_quote(getattr(c, "cited_text", ""))
                if url not in refs:
                    if len(refs) >= RESEARCH_MAX_REFERENCES:
                        continue
                    refs[url] = Reference(id=len(refs) + 1, title=(str(getattr(c, "title", "") or "").strip() or url)[:200], url=url[:500], quote=quote)
                ref = refs[url]
                if quote and quote not in ref.quotes and len(ref.quotes) < 3:
                    ref.quotes.append(quote)
                marks.append(f"[{ref.id}]")
            parts.append(block.text + ("".join(dict.fromkeys(marks)) if marks else ""))
    notes = "".join(parts).strip()[:8000]
    return notes, list(refs.values()), None


_FORMAT_ERRORS = (KeyError, TypeError, ValueError, ValidationError)


def suggest_mix(req: MixRequest, client_factory: ClientFactory | None = None) -> MixSuggestion:
    user = json.dumps({"storeType": req.storeType, "scenario": req.scenarioName, "description": req.description, "dayType": req.dayType}, ensure_ascii=False)
    try:
        raw, model = _call(MIX_SYSTEM, MIX_SCHEMA, user, client_factory)
        return normalise_mix(raw, req, model)
    except _Failed as e:
        return fallback_mix(req, str(e))
    except _FORMAT_ERRORS as e:
        return fallback_mix(req, f"The AI answer did not match the expected format ({type(e).__name__}).")


def suggest_weights(req: WeightsRequest, client_factory: ClientFactory | None = None) -> WeightSuggestion:
    user = json.dumps({"storeType": req.storeType, "location": req.location or "Singapore", "categories": req.categories}, ensure_ascii=False)
    try:
        raw, model = _call(WEIGHTS_SYSTEM, WEIGHTS_SCHEMA, user, client_factory)
        return normalise_weights(raw, req, model)
    except _Failed as e:
        return fallback_weights(req, str(e))
    except _FORMAT_ERRORS as e:
        return fallback_weights(req, f"The AI answer did not match the expected format ({type(e).__name__}).")


def suggest_context(req: ContextRequest, client_factory: ClientFactory | None = None) -> ContextSuggestion:
    descs = req.categoryDescriptions or []
    zones = [{"name": n, **({"description": d[:600]} if i < len(descs) and (d := descs[i]) else {})} for i, n in enumerate(req.categories)]
    user = json.dumps({"storeType": req.storeType, "location": req.location or "Singapore", "storeSetting": req.storeSetting,
                       "openingHours": req.openingHours, "categories": zones if any("description" in z for z in zones) else req.categories,
                       **({"scenario": req.scenarioDescription, "dayType": req.dayType} if req.scenarioDescription else {}),
                       **({"storeNotes": notes} if (notes := (req.storeNotes or "").strip()) else {})}, ensure_ascii=False)
    try:
        raw, model = _call(CONTEXT_SYSTEM, CONTEXT_SCHEMA, user, client_factory)
        return normalise_context(raw, req, model)
    except _Failed as e:
        return fallback_context(req, str(e))
    except _FORMAT_ERRORS as e:
        return fallback_context(req, f"The AI answer did not match the expected format ({type(e).__name__}).")


def fallback_categories(req: CategoriesRequest, error: str) -> CategoriesSuggestion:
    """Placeholders: a typical pull (5) for every zone, 30 s browse time, multiplier 1. Labelled as such."""
    d = MixRange(base=DWELL_DEFAULT_SEC, low=DWELL_DEFAULT_SEC, high=DWELL_DEFAULT_SEC)
    cats = [CategoryProps(name=c.name, weight=PULL_DEFAULT, low=PULL_DEFAULT, high=PULL_DEFAULT, type="destination", rationale="Placeholder: no AI estimate available.",
                          sources=[], confidence="low", dwellSec=d, stopMultiplier=1.0) for c in req.categories]
    return CategoriesSuggestion(status="default-fallback", categories=cats, model=None, generatedAt=_now(), inputs=req, error=error)


def suggest_categories(req: CategoriesRequest, client_factory: ClientFactory | None = None, on_event: ProgressSink | None = None) -> CategoriesSuggestion:
    """One structured call; if the answer fails the consistency checks, one retry that names the problems. Whatever
    still fails is returned as warnings for the designer to review."""
    # General demand only: the location and setting are applied on the Scenario page, so they are not sent.
    payload: dict[str, Any] = {"storeType": req.storeType,
                               "categories": [{"name": c.name, **({"description": c.description} if c.description else {}),
                                               **({"brands": c.brands} if c.brands else {}), **({"notes": c.notes} if c.notes else {})}
                                              for c in req.categories]}
    if req.notes:
        payload["storeNotes"] = req.notes
    names = [c.name for c in req.categories]
    # Step 1: search the web for evidence on these zones. The pages come from the search tool's own citations, so every
    # source shown to the designer is a real page; a failed search only means the estimate has no sources.
    emit: ProgressSink = on_event or (lambda _e: None)
    emit({"type": "stage", "text": "Searching the web for evidence on these zones"})
    notes, refs, research_error = research_zones(req, client_factory, on_event)
    emit({"type": "stage", "text": f"Found {len(refs)} source{'' if len(refs) == 1 else 's'} to cite" if refs
          else f"Web search unavailable: {research_error}" if research_error else "No web sources found: using general knowledge"})
    if refs:
        payload["research"] = notes
        payload["sources"] = [{"id": r.id, "title": r.title, "url": r.url} for r in refs]
    user = json.dumps(payload, ensure_ascii=False)
    try:
        # Step 2: the estimate itself (structured), citing the researched sources by number.
        emit({"type": "stage", "text": "Estimating each zone's pull from the evidence" if refs else "Estimating each zone's pull"})
        raw, model = _call(CATEGORIES_SYSTEM, CATEGORIES_SCHEMA, user, client_factory)
        cats = _pull_props(raw["categories"], names, model, refs)
        issues = category_checks(cats, req, bool(refs))
        if issues:
            emit({"type": "stage", "text": "Checking the estimate and correcting it"})
            retry = user + "\n\nYour previous answer had these problems; fix them unless the designer's information explains them:\n- " + "\n- ".join(issues)
            raw, model = _call(CATEGORIES_SYSTEM, CATEGORIES_SCHEMA, retry, client_factory)
            cats = _pull_props(raw["categories"], names, model, refs)
            issues = category_checks(cats, req, bool(refs))
        if not refs:
            issues.append(f"No web sources: {research_error or 'the search found nothing to cite for these zones'}. These values are the model's general knowledge.")
        pct, why = _checkout(raw)
        return CategoriesSuggestion(status="ai-suggested", categories=cats, model=model, generatedAt=_now(), inputs=req, warnings=issues,
                                    checkoutPct=pct, checkoutRationale=why)
    except _Failed as e:
        return fallback_categories(req, str(e))
    except _FORMAT_ERRORS as e:
        return fallback_categories(req, f"The AI answer did not match the expected format ({type(e).__name__}).")
