from unittest.mock import MagicMock, patch
from io import BytesIO

import pytest

from rag.documents import extract_document
from rag.retriever import retrieve
from graph.state import AgentState, RunOptions
from graph.routing import route_after_critic


def test_document_extraction():
    assert extract_document("policy.md", b"45 days") == [("45 days", {})]
    with pytest.raises(ValueError, match="No readable"):
        extract_document("empty.txt", b"  ")
    with pytest.raises(ValueError, match="Unsupported"):
        extract_document("image.png", b"data")


def test_docx_extraction():
    from docx import Document
    doc = Document()
    doc.add_paragraph("45 days")
    data = BytesIO()
    doc.save(data)
    assert "45 days" in extract_document("policy.docx", data.getvalue())[0][0]


def test_pdf_no_text():
    from pypdf import PdfWriter
    doc = PdfWriter()
    doc.add_blank_page(width=100, height=100)
    data = BytesIO()
    doc.write(data)
    with pytest.raises(ValueError, match="No readable"):
        extract_document("blank.pdf", data.getvalue())


def test_retrieval_reranks_once_and_preserves_page():
    client, encoder, cross = MagicMock(), MagicMock(), MagicMock()
    client.collection_exists.return_value = True
    client.search.return_value = [
        MagicMock(id="a", score=0.8, payload={"text": "policy", "source": "file.pdf",
                                              "metadata": {"page": 2, "chunk_index": 0}})
    ]
    cross.predict.return_value = [5.0]
    with patch("rag.retriever._get_client", return_value=client), \
         patch("rag.retriever._get_encoder", return_value=encoder), \
         patch("rag.retriever._get_cross_encoder", return_value=cross):
        results = retrieve("policy", collection="demo")
    assert results[0].page == 2
    assert results[0].score == 5.0
    assert results[0].vector_score == 0.8
    cross.predict.assert_called_once()


def test_per_run_router_options():
    assert route_after_critic(AgentState(hallucination_score=9, options=RunOptions(max_retry_loops=0))) == "execute"
    assert route_after_critic(AgentState(hallucination_score=7, options=RunOptions(hallucination_threshold=5))) == "retry_research"


def test_disabled_retrieval_and_citation_validation():
    from langchain_core.messages import AIMessage
    from agents.researcher import researcher_node
    from agents.executor import executor_node
    state = AgentState(query="policy", options=RunOptions(rag_enabled=False))
    with patch("agents.researcher.search") as search, patch("agents.researcher.ChatGroq") as llm:
        llm.return_value.invoke.return_value = AIMessage(content="general knowledge")
        result = researcher_node(state)
    search.assert_not_called()
    assert result["rag_status"] == "disabled"
    state.sources = [{"id": "S1", "text": "45 days", "source": "policy"}]
    with patch("agents.executor.ChatGroq") as llm:
        llm.return_value.invoke.return_value = AIMessage(content="45 days [S1], unknown [S99]")
        result = executor_node(state)
    assert result["citation_ids"] == ["S1"]
    assert "[S99]" not in result["final_answer"]


@pytest.mark.asyncio
async def test_upload_api_accepts_text_and_rejects_unsupported():
    from httpx import ASGITransport, AsyncClient
    from api.main import app
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        with patch("api.rag_routes.ingest_sections", return_value=1) as ingest:
            result = await client.post("/rag/ingest/file", files={"file": ("policy.txt", b"45 days")},
                                       data={"collection": "demo"})
            assert result.status_code == 200
            assert result.json() == {"vectors_added": 1, "collection": "demo"}
            ingest.assert_called_once_with([("45 days", {})], "policy.txt", "demo")
        failed = await client.post("/rag/ingest/file", files={"file": ("photo.png", b"image")})
        assert failed.status_code == 415
