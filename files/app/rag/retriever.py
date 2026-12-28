from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any

from qdrant_client import QdrantClient
from qdrant_client.models import Filter, FieldCondition, MatchValue
from sentence_transformers import SentenceTransformer

from config.settings import settings


@dataclass
class RetrievedChunk:
    text: str
    score: float
    rerank_score: float | None
    source: str
    chunk_index: int
    point_id: str = ""
    page: int | None = None
    vector_score: float | None = None


_encoder: SentenceTransformer | None = None
_cross_encoder = None
_client: QdrantClient | None = None


def _get_client() -> QdrantClient:
    global _client
    if _client is None:
        _client = QdrantClient(url=settings.qdrant_url)
    return _client


def _get_encoder() -> SentenceTransformer:
    global _encoder
    if _encoder is None:
        _encoder = SentenceTransformer("all-MiniLM-L6-v2")
    return _encoder


def _get_cross_encoder():
    global _cross_encoder
    if _cross_encoder is None:
        from sentence_transformers import CrossEncoder
        _cross_encoder = CrossEncoder("cross-encoder/ms-marco-MiniLM-L-6-v2")
    return _cross_encoder


def retrieve(query: str, top_k: int = 5, rerank: bool = True,
             collection: str | None = None, source_filter: str | None = None) -> list[RetrievedChunk]:
    client = _get_client()
    col = collection or settings.qdrant_collection
    if not client.collection_exists(col):
        return []
    query_vector = _get_encoder().encode(query).tolist()
    query_filter = None
    if source_filter:
        query_filter = Filter(must=[FieldCondition(key="source", match=MatchValue(value=source_filter))])
    hits = client.search(
        collection_name=col, query_vector=query_vector,
        limit=top_k * 2 if rerank else top_k, query_filter=query_filter,
    )
    if not hits:
        return []
    scores = (_get_cross_encoder().predict([(query, (hit.payload or {}).get("text", "")) for hit in hits])
              if rerank else [hit.score for hit in hits])
    ranked = sorted(zip(hits, scores), key=lambda pair: float(pair[1]), reverse=True)
    chunks = []
    seen = set()
    for hit, score in ranked:
        payload = hit.payload or {}
        metadata = payload.get("metadata") or {}
        text, source, page = payload.get("text", ""), payload.get("source", "unknown"), metadata.get("page")
        key = (text, source, page)
        if not text or key in seen:
            continue
        seen.add(key)
        chunks.append(RetrievedChunk(
            text=text, source=source, score=round(float(score), 4),
            rerank_score=round(float(score), 4) if rerank else None,
            vector_score=round(float(hit.score), 4),
            chunk_index=metadata.get("chunk_index", len(chunks)), point_id=str(hit.id), page=page,
        ))
        if len(chunks) == top_k:
            break
    return chunks


def search(query: str, top_k: int = 5, source_filter: str | None = None, collection: str | None = None) -> list[dict]:
    return [asdict(chunk) for chunk in retrieve(query, top_k, collection=collection, source_filter=source_filter)]


def format_sources(sources: list[dict[str, Any]]) -> str:
    return "\n\n".join(
        f"[{doc['id']}] Source: {doc['source']}" +
        (f", page {doc['page']}" if doc.get("page") is not None else "") +
        f"\n{doc['text']}" for doc in sources
    )


def retrieve_as_context(query: str, top_k: int = 5, source_filter: str | None = None, collection: str | None = None) -> str:
    try:
        docs = search(query, top_k, source_filter, collection)
    except Exception:
        docs = []
    return format_sources([{"id": f"S{i}", **doc} for i, doc in enumerate(docs, 1)]) if docs else "[RAG unavailable — no results returned]"
