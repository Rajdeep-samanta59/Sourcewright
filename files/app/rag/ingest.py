from __future__ import annotations

import hashlib
import os

from qdrant_client import QdrantClient
from qdrant_client.models import PointStruct, VectorParams, Distance
from sentence_transformers import SentenceTransformer

from config.settings import settings

_encoder: SentenceTransformer | None = None
_client: QdrantClient | None = None


CHUNK_SIZE = 512
CHUNK_OVERLAP = 64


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


def _chunk_text(text: str, size: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP) -> list[str]:
    if not text.strip():
        return []

    chunks = []
    start = 0
    while start < len(text):
        end = start + size
        chunk = text[start:end]
        if chunk.strip():
            chunks.append(chunk.strip())
        start += size - overlap
        if start >= len(text):
            break
    return chunks


def _ensure_collection(client: QdrantClient, collection: str, vector_size: int = 384):
    collections = client.get_collections().collections
    names = [c.name for c in collections]

    if collection not in names:
        try:
            client.create_collection(
                collection_name=collection,
                vectors_config=VectorParams(size=vector_size, distance=Distance.COSINE),
            )
        except Exception:
            if not client.collection_exists(collection):
                raise


def ingest_sections(sections: list[tuple[str, dict]], source: str = "manual",
                    collection: str | None = None) -> int:
    chunks = [(chunk, {**meta, "chunk_index": index})
              for text, meta in sections for index, chunk in enumerate(_chunk_text(text))]
    if not chunks:
        return 0
    client = _get_client()
    encoder = _get_encoder()
    col = collection or settings.qdrant_collection
    vectors = encoder.encode([chunk for chunk, _ in chunks]).tolist()
    _ensure_collection(client, col, vector_size=len(vectors[0]))
    points = []
    for (chunk, meta), vector in zip(chunks, vectors):
        identity = f"{source}\0{meta.get('page')}\0{meta['chunk_index']}\0{chunk}"
        points.append(PointStruct(
            id=hashlib.sha256(identity.encode()).hexdigest()[:32],
            vector=vector, payload={"text": chunk, "source": source, "metadata": meta},
        ))
    client.upsert(collection_name=col, points=points)
    return len(points)


def ingest_raw(text: str, source: str = "manual", metadata: dict | None = None,
               collection: str | None = None) -> int:
    return ingest_sections([(text, metadata or {})], source, collection)


def ingest_file(filepath: str, source: str | None = None, collection: str | None = None) -> int:
    if not os.path.isfile(filepath):
        raise FileNotFoundError(f"File not found: {filepath}")

    with open(filepath, "r", encoding="utf-8") as f:
        text = f.read()

    doc_source = source or os.path.basename(filepath)
    return ingest_raw(text, source=doc_source, metadata={"filepath": filepath}, collection=collection)
