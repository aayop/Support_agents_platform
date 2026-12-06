"""Accès à Qdrant : une collection par embeddeur (dimensions et espaces vectoriels incompatibles entre modèles)."""
import logging
import re
import uuid
from dataclasses import dataclass, field

from qdrant_client import QdrantClient
from qdrant_client import models as qm

log = logging.getLogger(__name__)
UPSERT_BATCH = 64
INDEXED_FIELDS = ("knowledge_base_id", "document_id", "category")


@dataclass
class VectorPoint:
    id: uuid.UUID
    vector: list[float]
    payload: dict = field(default_factory=dict)


@dataclass
class RawHit:
    id: str
    score: float
    payload: dict


def collection_name(embedder_name: str) -> str:
    return "chunks_" + re.sub(r"[^a-zA-Z0-9_-]+", "_", embedder_name)


class VectorStore:
    def __init__(self, client: QdrantClient, collection: str, dim: int, *, remote: bool = False):
        self.client, self.collection, self.dim, self._remote = client, collection, dim, remote
        self._ready = False

    def ensure_collection(self) -> None:
        if self._ready:
            return
        if not self.client.collection_exists(self.collection):
            self.client.create_collection(
                self.collection, vectors_config=qm.VectorParams(size=self.dim, distance=qm.Distance.COSINE))
        if self._remote:  # les index de payload n'ont d'effet que sur un serveur Qdrant
            for name in INDEXED_FIELDS:
                self.client.create_payload_index(self.collection, field_name=name, field_schema=qm.PayloadSchemaType.KEYWORD)
        self._ready = True

    def upsert(self, points: list[VectorPoint]) -> int:
        """Retourne le nombre de points écrits. Les vecteurs nuls (texte sans mot utile) sont ignorés."""
        self.ensure_collection()
        usable = [p for p in points if any(p.vector)]
        if len(usable) < len(points):
            log.warning("%d vecteur(s) nul(s) ignoré(s)", len(points) - len(usable))
        for i in range(0, len(usable), UPSERT_BATCH):
            batch = usable[i : i + UPSERT_BATCH]
            self.client.upsert(
                self.collection, wait=True,
                points=[qm.PointStruct(id=str(p.id), vector=p.vector, payload=p.payload) for p in batch])
        return len(usable)

    def delete(self, ids: list[uuid.UUID]) -> None:
        if not ids:
            return
        self.ensure_collection()
        self.client.delete(self.collection, wait=True, points_selector=qm.PointIdsList(points=[str(i) for i in ids]))

    def search(self, vector: list[float], *, limit: int, knowledge_base_ids: list[uuid.UUID] | None = None,
               category: str | None = None) -> list[RawHit]:
        if not any(vector):
            return []
        self.ensure_collection()
        must: list[qm.Condition] = []
        if knowledge_base_ids is not None:
            must.append(qm.FieldCondition(key="knowledge_base_id", match=qm.MatchAny(any=[str(i) for i in knowledge_base_ids])))
        if category:
            must.append(qm.FieldCondition(key="category", match=qm.MatchValue(value=category)))
        response = self.client.query_points(
            self.collection, query=vector, limit=limit, with_payload=True,
            query_filter=qm.Filter(must=must) if must else None)
        return [RawHit(id=str(p.id), score=float(p.score), payload=dict(p.payload or {})) for p in response.points]

    def count(self) -> int:
        self.ensure_collection()
        return self.client.count(self.collection, exact=True).count
