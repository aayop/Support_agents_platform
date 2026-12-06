"""Interface d'indexation vectorielle. L'implémentation réelle (embeddings + Qdrant) est dans app/rag."""
import uuid
from dataclasses import dataclass
from typing import Protocol


@dataclass
class ChunkData:
    vector_id: uuid.UUID
    index: int
    text: str
    page: int | None
    section: str | None


class Indexer(Protocol):
    def index(self, *, document_id: uuid.UUID, knowledge_base_id: uuid.UUID, version: int, language: str,
              category: str | None, chunks: list[ChunkData], title: str | None = None) -> None: ...

    def delete(self, vector_ids: list[uuid.UUID]) -> None: ...


class NoopIndexer:
    def index(self, **kwargs) -> None:
        return None

    def delete(self, vector_ids: list[uuid.UUID]) -> None:
        return None


def get_indexer() -> Indexer:
    """Indexeur vectoriel réel (embeddings + Qdrant), construit une seule fois. Remplaçable dans les tests."""
    from app.rag.factory import get_vector_indexer

    return get_vector_indexer()
