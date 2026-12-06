"""Construction des composants RAG à partir de la configuration (une seule instance par processus)."""
import os
from functools import lru_cache

from qdrant_client import QdrantClient

from app.core.config import get_settings
from app.core.errors import ApiError
from app.rag.embeddings import Embedder, EmbeddingUnavailable, HashingEmbedder, SentenceTransformerEmbedder
from app.rag.indexer import VectorIndexer
from app.rag.retrieval import Retriever
from app.rag.vectorstore import VectorStore, collection_name


@lru_cache
def get_embedder() -> Embedder:
    settings = get_settings()
    if settings.embedding_provider == "sentence-transformers":
        return SentenceTransformerEmbedder(settings.embedding_model)
    return HashingEmbedder()


@lru_cache
def get_vector_store() -> VectorStore:
    settings = get_settings()
    embedder = get_embedder()
    if settings.vector_backend == "server":
        client, remote = QdrantClient(url=settings.qdrant_url), True
    else:
        os.makedirs(settings.qdrant_path, exist_ok=True)
        client, remote = QdrantClient(path=settings.qdrant_path), False  # un seul processus à la fois peut l'ouvrir
    return VectorStore(client, collection_name(embedder.name), embedder.dim, remote=remote)


@lru_cache
def get_vector_indexer() -> VectorIndexer:
    return VectorIndexer(get_vector_store(), get_embedder())


@lru_cache
def _build_retriever() -> Retriever:
    settings = get_settings()
    return Retriever(get_vector_store(), get_embedder(), high=settings.confidence_high, low=settings.confidence_low)


def get_retriever() -> Retriever:
    """Dépendance FastAPI : une panne de modèle devient une erreur 503 claire."""
    try:
        return _build_retriever()
    except EmbeddingUnavailable as exc:
        raise ApiError(503, "EMBEDDINGS_UNAVAILABLE", str(exc))
