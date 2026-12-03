"""Round 11: a zoning plan read to go with a 3D model (PLAN-11 §3). Only named zones count."""
from typing import Optional

from app.mapping import SCAN_MESSAGE, map_primitives
from app.models import ImportResult, RawPrimitives

NO_ZONES_MESSAGE = "No zones were found in this plan"


def read_zoning(raw: RawPrimitives, metresPerUnit: Optional[float] = None) -> tuple[ImportResult, Optional[str]]:
    """The plan mapped as usual, keeping only the zones with a drawn name, and the message to show when none is left."""
    result = map_primitives(raw, metresPerUnit)
    zones = [z for z in result.floorPlan.zones if z.suggestedCategory]
    result.floorPlan.zones = zones
    return result, None if zones else SCAN_MESSAGE if raw.raster else NO_ZONES_MESSAGE
