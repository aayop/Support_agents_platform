"""Recherche sémantique et évaluation de la confiance (cahier des charges 6.4, hypothèse H9)."""
import uuid
from dataclasses import dataclass

from app.rag.embeddings import Embedder
from app.rag.vectorstore import RawHit, VectorStore


@dataclass
class Hit:
    score: float
    text: str
    title: str | None
    document_id: str
    knowledge_base_id: str
    chunk_index: int
    page: int | None
    section: str | None
    category: str | None
    version: int | None


@dataclass
class Retrieval:
    query: str
    hits: list[Hit]
    confidence: str          # high | medium | low
    answerable: bool         # faux : l'agent ne doit PAS répondre, mais proposer une escalade
    thresholds: tuple[float, float]
    embedder: str


def assess_confidence(hits: list[Hit], high: float, low: float) -> str:
    """Confiance fondée sur le meilleur score. Les seuils dépendent de l'embeddeur : à calibrer sur un jeu annoté."""
    if not hits:
        return "low"
    best = hits[0].score
    if best >= high:
        return "high"
    if best >= low:
        return "medium"
    return "low"


def _to_hit(raw: RawHit) -> Hit:
    p = raw.payload
    return Hit(score=round(raw.score, 4), text=p.get("text", ""), title=p.get("title"), document_id=p.get("document_id", ""),
               knowledge_base_id=p.get("knowledge_base_id", ""), chunk_index=p.get("chunk_index", 0), page=p.get("page"),
               section=p.get("section"), category=p.get("category"), version=p.get("version"))


class Retriever:
    def __init__(self, store: VectorStore, embedder: Embedder, *, high: float | None = None, low: float | None = None):
        default_high, default_low = embedder.default_thresholds
        self.store, self.embedder = store, embedder
        self.high = default_high if high is None else high
        self.low = default_low if low is None else low

    def search(self, query: str, *, knowledge_base_ids: list[uuid.UUID] | None = None, category: str | None = None,
               top_k: int = 5) -> Retrieval:
        raw = self.store.search(self.embedder.embed_query(query), limit=top_k,
                                knowledge_base_ids=knowledge_base_ids, category=category)
        hits = [_to_hit(r) for r in raw]
        confidence = assess_confidence(hits, self.high, self.low)
        return Retrieval(query=query, hits=hits, confidence=confidence, answerable=confidence != "low",
                         thresholds=(self.high, self.low), embedder=self.embedder.name)
