from __future__ import annotations

import uuid
from datetime import datetime, timezone
from unittest.mock import patch

import pytest
from httpx import AsyncClient, ASGITransport

from api.main import app


@pytest.fixture
def client():
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


@pytest.mark.asyncio
async def test_health(client: AsyncClient):
    resp = await client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["service"] == "multiagent-orchestrator"


@pytest.mark.asyncio
async def test_health_returns_phase(client: AsyncClient):
    resp = await client.get("/health")
    assert resp.json()["phase"] == 6


async def fake_stream(query, options):
    yield {"event": "agent_complete", "node": "planner", "data": "Plan",
           "meta": {"attempt": 1, "latency_ms": 120.5, "usage": {"prompt": 10, "completion": 20}}}
    yield {"event": "final", "data": "Quantum computing uses qubits." if query else "",
           "meta": {"hallucination_score": 2, "retry_count": 0,
                    "token_usage": {"prompt": 150, "completion": 300},
                    "latency_ms": {"planner": 120.5}, "cost_estimate": 0.0003,
                    "sources": [], "rag_status": "disabled", "citation_ids": []}}


@pytest.mark.asyncio
async def test_run_endpoint_success(mock_get_session, client: AsyncClient):
    with patch("api.dispatcher.stream_workflow", fake_stream):
        resp = await client.post("/run", json={"query": "What is quantum computing?"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["final_answer"] == "Quantum computing uses qubits."
    assert data["hallucination_score"] == 2
    assert data["run_id"]


@pytest.mark.asyncio
async def test_run_endpoint_empty_query(mock_get_session, client: AsyncClient):
    with patch("api.dispatcher.stream_workflow", fake_stream):
        resp = await client.post("/run", json={"query": ""})
    assert resp.status_code == 200


@pytest.mark.asyncio
async def test_run_endpoint_error(mock_get_session, client: AsyncClient):
    async def bad_stream(query, options):
        raise ValueError("LLM failure")
        yield
    with patch("api.dispatcher.stream_workflow", bad_stream):
        resp = await client.post("/run", json={"query": "test"})
    assert resp.status_code == 500


@pytest.mark.asyncio
async def test_stream_persists_before_final(mock_get_session, client: AsyncClient):
    from db.models import PipelineRun, AgentEvent
    with patch("api.dispatcher.stream_workflow", fake_stream):
        resp = await client.get("/stream", params={"query": "test", "rag_enabled": "false", "max_retry_loops": 0})
    assert resp.status_code == 200
    assert '"event": "start"' in resp.text
    assert '"event": "final"' in resp.text
    run = next(call.args[0] for call in mock_get_session.add.call_args_list if isinstance(call.args[0], PipelineRun))
    assert run.status == "success"
    assert run.raw_state["options"]["rag_enabled"] is False
    assert run.raw_state["events"][0]["data"] == "Plan"
    assert len([call for call in mock_get_session.add.call_args_list if isinstance(call.args[0], AgentEvent)]) == 1


@pytest.mark.asyncio
async def test_stream_close_marks_interrupted(mock_get_session):
    from api.dispatcher import persisted_workflow
    from db.models import PipelineRun
    from graph.state import RunOptions
    with patch("api.dispatcher.stream_workflow", fake_stream):
        events = persisted_workflow("test", RunOptions(), "stream")
        await anext(events)
        await anext(events)
        await events.aclose()
    run = next(call.args[0] for call in mock_get_session.add.call_args_list if isinstance(call.args[0], PipelineRun))
    assert run.status == "interrupted"
    assert run.raw_state["events"][0]["node"] == "planner"


@pytest.mark.asyncio
async def test_history_list_runs(mock_get_session, client: AsyncClient):
    resp = await client.get("/history")
    assert resp.status_code == 200
    assert isinstance(resp.json(), list)


@pytest.mark.asyncio
async def test_history_list_with_limit(mock_get_session, client: AsyncClient):
    resp = await client.get("/history?limit=5&status=success")
    assert resp.status_code == 200


@pytest.mark.asyncio
async def test_history_stats(mock_get_session, client: AsyncClient):
    resp = await client.get("/history/stats")
    assert resp.status_code == 200
    data = resp.json()
    assert "total_runs" in data
    assert "successful_runs" in data


@pytest.mark.asyncio
async def test_history_get_run_not_found(mock_get_session, client: AsyncClient):
    rid = uuid.uuid4()
    resp = await client.get(f"/history/{rid}")
    assert resp.status_code == 404
    assert "not found" in resp.json()["detail"]


@pytest.mark.asyncio
async def test_history_get_run_found(mock_get_session, client: AsyncClient):
    from db import repository as repo
    from db.models import PipelineRun

    rid = uuid.uuid4()
    fake_run = PipelineRun(
        id=rid,
        query="test query",
        status="success",
        created_at=datetime.now(timezone.utc),
        agent_events=[],
        retry_count=0,
        prompt_tokens=100,
        completion_tokens=200,
        trigger_source="api",
    )
    mock_get_session.execute.return_value.scalar_one_or_none.return_value = fake_run
    mock_get_session.execute.return_value.scalars.return_value.all.return_value = []

    with patch.object(repo, "get_run") as mock_get:
        mock_get.return_value = fake_run
        resp = await client.get(f"/history/{rid}")

    assert resp.status_code == 200
    assert resp.json()["id"] == str(rid)


@pytest.mark.asyncio
async def test_metrics_endpoint(client: AsyncClient):
    resp = await client.get("/metrics/")
    assert resp.status_code == 200
    body = resp.text
    assert "python_info" in body or "# HELP" in body
