"""Point d'extension : l'indexation vectorielle (embeddings + Qdrant) se branchera ici.

Tant qu'elle n'existe pas, l'indexeur par défaut ne fait rien : les chunks sont stockés en base
et le document passe à `indexed` (« découpé et prêt à être indexé »)."""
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
              category: str | None, chunks: list[ChunkData]) -> None: ...

    def delete(self, vector_ids: list[uuid.UUID]) -> None: ...


class NoopIndexer:
    def index(self, **kwargs) -> None:
        return None

    def delete(self, vector_ids: list[uuid.UUID]) -> None:
        return None


def get_indexer() -> Indexer:
    return NoopIndexer()
