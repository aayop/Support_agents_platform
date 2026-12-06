import uuid

from app.modules.knowledge.indexer import ChunkData
from app.rag.embeddings import Embedder
from app.rag.vectorstore import VectorPoint, VectorStore

EMBED_BATCH = 32


class VectorIndexer:
    """Branche le pipeline documentaire sur les embeddings et Qdrant (étapes 5 et 6)."""

    def __init__(self, store: VectorStore, embedder: Embedder):
        self.store, self.embedder = store, embedder

    def index(self, *, document_id: uuid.UUID, knowledge_base_id: uuid.UUID, version: int, language: str,
              category: str | None, chunks: list[ChunkData], title: str | None = None) -> None:
        vectors: list[list[float]] = []
        for i in range(0, len(chunks), EMBED_BATCH):
            vectors.extend(self.embedder.embed_passages([c.text for c in chunks[i : i + EMBED_BATCH]]))
        self.store.upsert([
            VectorPoint(
                id=chunk.vector_id, vector=vector,
                payload={
                    "document_id": str(document_id), "knowledge_base_id": str(knowledge_base_id), "version": version,
                    "language": language, "category": category, "title": title, "chunk_index": chunk.index,
                    "page": chunk.page, "section": chunk.section, "text": chunk.text,
                })
            for chunk, vector in zip(chunks, vectors)
        ])

    def delete(self, vector_ids: list[uuid.UUID]) -> None:
        self.store.delete(vector_ids)
