from __future__ import annotations

import json
import time
from contextlib import aclosing
from typing import AsyncGenerator

from fastapi import FastAPI, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from prometheus_client import make_asgi_app
from pydantic import BaseModel

from api.dispatcher import persisted_workflow
from graph.state import RunOptions
from config.settings import settings
from api.jobs import router as jobs_router
from api.rag_routes import router as rag_router
from api.history import router as history_router
from db.session import init_db
from observability.telemetry import setup_telemetry
from observability.langsmith_tracer import setup_langsmith

app = FastAPI(
    title="MultiAgent Orchestrator",
    description="LangGraph multi-agent pipeline — Phase 6 persistence",
    version="6.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

metrics_app = make_asgi_app()
app.mount("/metrics", metrics_app)

# ── Observability (must run before app starts) ────────────────────────────────
setup_telemetry(app)
setup_langsmith()

app.include_router(jobs_router)
app.include_router(rag_router)
app.include_router(history_router)


# ── Startup ───────────────────────────────────────────────────────────────────

@app.on_event("startup")
async def startup():
    await init_db()


# ── Models ────────────────────────────────────────────────────────────────────

class QueryRequest(RunOptions):
    query: str


class QueryResponse(BaseModel):
    query: str
    final_answer: str
    hallucination_score: int
    retry_count: int
    token_usage: dict
    latency_ms: dict
    wall_time_ms: float
    run_id: str | None = None
    sources: list[dict] = []
    citation_ids: list[str] = []
    rag_status: str = "disabled"
    cost_estimate: float | None = None


# ── Routes ────────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {"status": "ok", "service": "multiagent-orchestrator", "phase": 6}


@app.get("/run/options")
async def run_options():
    return {**RunOptions().model_dump(), "model": settings.primary_model}


@app.post("/run", response_model=QueryResponse)
async def run_endpoint(req: QueryRequest):
    options = RunOptions.model_validate(req.model_dump())
    async with aclosing(persisted_workflow(req.query, options, "api")) as events:
        async for event in events:
            if event["event"] == "error":
                return JSONResponse(status_code=500, content={"detail": event["data"]})
            if event["event"] == "final":
                return QueryResponse(query=req.query, final_answer=event["data"],
                                     run_id=event["run_id"], **event["meta"])
    return JSONResponse(status_code=500, content={"detail": "Run ended without an answer"})


@app.get("/stream")
async def stream_endpoint(
    query: str, rag_enabled: bool = True,
    rag_collection: str | None = Query(None, min_length=1, max_length=128),
    hallucination_threshold: int | None = Query(None, ge=1, le=10),
    max_retry_loops: int | None = Query(None, ge=0, le=3),
):
    options = RunOptions(**{key: value for key, value in {
        "rag_enabled": rag_enabled, "rag_collection": rag_collection,
        "hallucination_threshold": hallucination_threshold, "max_retry_loops": max_retry_loops,
    }.items() if value is not None})
    async def event_generator() -> AsyncGenerator[str, None]:
        async with aclosing(persisted_workflow(query, options, "stream")) as events:
            async for event in events:
                yield f"data: {json.dumps(event)}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(
        event_generator(), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"},
    )


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                data = json.loads(raw)
                req = QueryRequest.model_validate(data)
            except json.JSONDecodeError:
                req = QueryRequest(query=raw)
            except ValueError as exc:
                await websocket.send_json({"event": "error", "data": str(exc)})
                continue
            if not req.query.strip():
                await websocket.send_json({"event": "error", "data": "Empty query"})
                continue
            async with aclosing(persisted_workflow(req.query, RunOptions.model_validate(req.model_dump()), "websocket")) as events:
                async for event in events:
                    await websocket.send_json(event)
            await websocket.send_json({"event": "done", "timestamp": time.time()})
    except WebSocketDisconnect:
        pass
