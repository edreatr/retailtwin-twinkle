import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI


def _load_env_file(path: Path) -> None:
    """Read KEY=value lines from backend/.env (git-ignored) into the environment, e.g. ANTHROPIC_API_KEY.
    A variable already set in the shell wins over the file."""
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.removeprefix("export ").split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip("'\""))


_load_env_file(Path(__file__).resolve().parent.parent / ".env")

from app.api import v1  # noqa: E402  (after .env, so modules that read the environment at import see it)

from app.lta.station_volume import start_scheduler  # noqa: E402


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Keeps the LTA station data current: checks for a newly published month at startup and every 12 hours.
    task = start_scheduler()
    yield
    if task:
        task.cancel()


app = FastAPI(title="Retail Twin API", lifespan=lifespan)
app.include_router(v1.router)
