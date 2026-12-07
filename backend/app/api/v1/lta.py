"""LTA station passenger volumes (app/lta/station_volume.py).

GET  /api/v1/lta/station-volume — the cached months: average tap-outs per day by hour, per station. 404 when there is
                                   no cache yet (no LTA_ACCOUNT_KEY, or nothing downloaded); the app then uses its
                                   bundled snapshot.
POST /api/v1/lta/refresh         — check LTA for a newer month now and download it if there is one.
"""
from fastapi import APIRouter, HTTPException

from app.lta import station_volume

router = APIRouter(prefix="/lta")


@router.get("/station-volume")
def station_volume_route() -> dict:
    data = station_volume.read_cache()
    if not data:
        raise HTTPException(404, "No LTA station data downloaded yet (set LTA_ACCOUNT_KEY in backend/.env).")
    return data


@router.post("/refresh")
def refresh_route(force: bool = False) -> dict:
    try:
        return station_volume.refresh(force=force)
    except Exception as e:  # network or format trouble: report it, keep the cache as it was
        raise HTTPException(502, f"LTA refresh failed: {e}") from e
