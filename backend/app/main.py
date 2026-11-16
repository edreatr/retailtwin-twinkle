from fastapi import FastAPI

from app.api import v1

app = FastAPI(title="Retail Twin API")
app.include_router(v1.router)
