"""Translate graph updates into ordered events; persist interactive executions."""
from __future__ import annotations

import asyncio
import logging
from contextlib import aclosing
import time
from typing import AsyncGenerator, Any

import anyio

from graph.state import AgentState, RunOptions
from graph.workflow import workflow
from db.models import PipelineRun
from db.session import get_session
from db.repository import create_run, record_stage, complete_run, fail_run
from observability.metrics import record_pipeline_result, record_pipeline_error

logger = logging.getLogger(__name__)

_AGENT_LABELS = {
    "planner": "Planner", "researcher": "Researcher", "critic": "Critic",
    "cost_monitor": "Cost Monitor", "router_node": "Router",
    "increment_retry": "Retry Counter", "executor": "Executor",
}


async def run_workflow_sync(query: str, options: RunOptions | None = None) -> dict[str, Any]:
    initial = AgentState(query=query, options=options or RunOptions())
    return await asyncio.to_thread(workflow.invoke, initial)


async def stream_workflow(query: str, options: RunOptions | None = None) -> AsyncGenerator[dict, None]:
    initial = AgentState(query=query, options=options or RunOptions())
    last_state: dict = initial.model_dump()
    attempt = 1
    async for chunk in workflow.astream(initial, stream_mode="updates"):
        for node, update in chunk.items():
            update = update or {}
            for key in ("latency_ms", "token_usage", "cost_breakdown"):
                if key in update:
                    last_state[key] = {**last_state[key], **update[key]}
            last_state.update({key: value for key, value in update.items()
                               if key not in ("latency_ms", "token_usage", "cost_breakdown", "messages")})
            if node == "increment_retry":
                attempt = update["retry_count"] + 1
            meta = _extract_meta(node, update)
            meta["attempt"] = attempt
            yield {"event": "agent_complete", "agent": _AGENT_LABELS.get(node, node),
                   "node": node, "data": _extract_output(node, update), "meta": meta,
                   "timestamp": time.time()}
    yield {"event": "final", "agent": "orchestrator", "data": last_state["final_answer"],
           "meta": {key: last_state[key] for key in ("hallucination_score", "retry_count",
                    "token_usage", "latency_ms", "cost_estimate", "sources", "rag_status", "citation_ids")},
           "timestamp": time.time()}


async def persisted_workflow(query: str, options: RunOptions, trigger_source: str) -> AsyncGenerator[dict, None]:
    started = time.monotonic()
    run_id = None
    finalized = False

    async def finish_failure(message: str, interrupted: bool = False):
        async with get_session() as session:
            run = await session.get(PipelineRun, run_id)
            if run and run.status == "running":
                await fail_run(session, run, message, interrupted=interrupted)
                run.wall_time_ms = round((time.monotonic() - started) * 1000, 2)

    try:
        async with get_session() as session:
            run = await create_run(session, query, trigger_source=trigger_source)
            run.raw_state = {"options": options.model_dump(), "events": []}
            run_id = run.id
        yield {"event": "start", "agent": "orchestrator", "run_id": str(run_id),
               "data": query, "meta": {"options": options.model_dump()}, "timestamp": time.time()}
        async with aclosing(stream_workflow(query, options)) as events:
            async for event in events:
                event["run_id"] = str(run_id)
                async with get_session() as session:
                    run = await session.get(PipelineRun, run_id)
                    if run is None:
                        raise RuntimeError("Run record missing")
                    if event["event"] == "final":
                        event["meta"]["wall_time_ms"] = round((time.monotonic() - started) * 1000, 2)
                        await complete_run(session, run, {**event["meta"], "final_answer": event["data"]})
                    else:
                        await record_stage(session, run, event)
                if event["event"] == "final":
                    finalized = True
                    record_pipeline_result(event["meta"])
                yield event
        if not finalized:
            raise RuntimeError("Workflow ended without a final result")
    except Exception as exc:
        if run_id is not None and not finalized:
            try:
                await finish_failure(str(exc))
            except Exception:
                logger.exception("Could not save failed run %s", run_id)
            finalized = True
        record_pipeline_error(trigger_source)
        yield {"event": "error", "agent": "orchestrator", "data": str(exc),
               "run_id": str(run_id) if run_id else None, "meta": {}, "timestamp": time.time()}
    finally:
        if run_id is not None and not finalized:
            # The ASGI disconnect cancel scope must not cancel the final DB write.
            with anyio.CancelScope(shield=True):
                try:
                    await finish_failure("Client disconnected before completion", interrupted=True)
                except Exception:
                    logger.exception("Could not save interrupted run %s", run_id)


def _extract_output(node: str, update: dict) -> str:
    if node == "planner":
        return "\n".join(f"{i+1}. {value}" for i, value in enumerate(update.get("plan", [])))
    if node == "increment_retry":
        return f"Retry #{update.get('retry_count', '?')} triggered"
    if node == "router_node":
        return "Routing decision..."
    messages = update.get("messages", [])
    return messages[-1].get("content", "") if messages else ""


def _extract_meta(node: str, update: dict) -> dict:
    meta = {}
    latency = update.get("latency_ms", {}).get(node)
    if latency is not None:
        meta["latency_ms"] = latency
    if "token_usage" in update:
        meta["tokens"] = update["token_usage"]
    messages = update.get("messages", [])
    if messages:
        message = messages[-1]
        if "usage" in message:
            meta["usage"] = message["usage"]
            meta["model"] = message.get("model")
    for key in ("hallucination_score", "cost_estimate", "sources", "rag_status", "citation_ids"):
        if key in update:
            meta[key] = update[key]
    return meta
