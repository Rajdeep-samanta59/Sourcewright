"""Knowledge base ingestion, search and collection endpoints."""
from __future__ import annotations

import asyncio
import re
from pathlib import PurePath

import httpx
from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel
from qdrant_client import QdrantClient

from config.settings import settings
from rag.documents import MAX_BYTES, MAX_CHARS, SUPPORTED, extract_document
from rag.ingest import ingest_sections
from rag.retriever import retrieve

router = APIRouter(prefix="/rag", tags=["rag"])


class IngestTextRequest(BaseModel):
    text: str
    source: str = "manual"
    collection: str | None = None


class IngestUrlRequest(BaseModel):
    url: str
    collection: str | None = None


class IngestResponse(BaseModel):
    vectors_added: int
    collection: str


class ChunkResult(BaseModel):
    text: str
    score: float
    rerank_score: float | None
    source: str
    chunk_index: int
    point_id: str = ""
    page: int | None = None
    vector_score: float | None = None


class SearchResponse(BaseModel):
    query: str
    results: list[ChunkResult]
    total: int


async def _ingest(sections: list[tuple[str, dict]], source: str, collection: str | None) -> IngestResponse:
    col = (collection or "").strip() or settings.qdrant_collection
    if not any(text.strip() for text, _ in sections):
        raise HTTPException(422, "No readable text")
    if sum(len(text) for text, _ in sections) > MAX_CHARS:
        raise HTTPException(422, "Text exceeds 100,000 characters")
    try:
        count = await asyncio.to_thread(ingest_sections, sections, source, col)
    except Exception as exc:
        raise HTTPException(503, f"Ingestion unavailable: {exc}") from exc
    return IngestResponse(vectors_added=count, collection=col)


@router.post("/ingest/text", response_model=IngestResponse)
async def ingest_text(req: IngestTextRequest):
    return await _ingest([(req.text, {})], req.source.strip() or "manual", req.collection)


@router.post("/ingest/url", response_model=IngestResponse)
async def ingest_url(req: IngestUrlRequest):
    try:
        url = httpx.URL(req.url)
        if url.scheme not in ("http", "https") or not url.host:
            raise ValueError("Enter an HTTP or HTTPS URL")
        async with httpx.AsyncClient(timeout=15, follow_redirects=True) as client:
            async with client.stream("GET", url) as response:
                response.raise_for_status()
                data = bytearray()
                async for chunk in response.aiter_bytes():
                    data.extend(chunk)
                    if len(data) > MAX_BYTES:
                        raise HTTPException(413, "Webpage exceeds 5 MB")
                raw_text = data.decode(response.encoding or "utf-8", errors="replace")
        text = re.sub(r"<[^>]+>", " ", raw_text)
        text = re.sub(r"\s+", " ", text).strip()
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(400, f"Fetch failed: {exc}") from exc
    return await _ingest([(text, {})], req.url, req.collection)


@router.post("/ingest/file", response_model=IngestResponse)
async def ingest_file(file: UploadFile = File(...), collection: str | None = Form(None)):
    filename = PurePath((file.filename or "").replace("\\", "/")).name
    try:
        if PurePath(filename).suffix.lower() not in SUPPORTED:
            raise HTTPException(415, "Use a PDF, DOCX, TXT or Markdown file")
        data = await file.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise HTTPException(413, "File exceeds 5 MB")
        try:
            sections = await asyncio.to_thread(extract_document, filename, data)
        except Exception as exc:
            raise HTTPException(422, f"Could not extract text: {exc}") from exc
        return await _ingest(sections, filename, collection)
    finally:
        await file.close()


@router.get("/search", response_model=SearchResponse)
async def search_rag(query: str, top_k: int = Query(5, ge=1, le=20),
                     rerank: bool = True, collection: str | None = None):
    if not query.strip():
        raise HTTPException(422, "Enter a search query")
    try:
        chunks = await asyncio.to_thread(retrieve, query, top_k, rerank, collection)
        results = [ChunkResult.model_validate(c, from_attributes=True) for c in chunks]
        return SearchResponse(query=query, results=results, total=len(results))
    except Exception as exc:
        raise HTTPException(503, f"Retrieval unavailable: {exc}") from exc


def _collections():
    client = QdrantClient(url=settings.qdrant_url)
    result = []
    for col in client.get_collections().collections:
        info = client.get_collection(col.name)
        result.append({"name": col.name, "vectors_count": getattr(info, "points_count", getattr(info, "vectors_count", None)), "status": str(info.status)})
    return {"collections": result, "default_collection": settings.qdrant_collection}


@router.get("/collections")
async def list_collections():
    try:
        return await asyncio.to_thread(_collections)
    except Exception as exc:
        raise HTTPException(503, f"Collections unavailable: {exc}") from exc


@router.delete("/collection")
async def delete_collection(name: str):
    try:
        client = QdrantClient(url=settings.qdrant_url)
        await asyncio.to_thread(client.delete_collection, name)
        return {"deleted": name}
    except Exception as exc:
        raise HTTPException(503, f"Deletion failed: {exc}") from exc
