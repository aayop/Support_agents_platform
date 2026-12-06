from types import SimpleNamespace

import pytest
from argon2 import PasswordHasher
from fastapi.testclient import TestClient
from qdrant_client import QdrantClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core import security
from app.db.session import Base, get_db, get_session_factory
from app.main import app
from app.modules.auth import models  # noqa: F401
from app.modules.auth.service import seed_roles
from app.modules.ai import models as ai_models  # noqa: F401
from app.modules.conversations import models as conversation_models  # noqa: F401
from app.modules.knowledge import models as knowledge_models  # noqa: F401
from app.modules.conversations.responder import get_responder, noop_responder
from app.modules.knowledge.indexer import get_indexer
from app.modules.tickets import models as ticket_models  # noqa: F401
from app.modules.tickets.service import seed_categories
from app.rag.embeddings import HashingEmbedder
from app.rag.factory import get_retriever
from app.rag.indexer import VectorIndexer
from app.rag.retrieval import Retriever
from app.rag.vectorstore import VectorStore, collection_name


@pytest.fixture()
def session_factory():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    with factory() as session:
        seed_roles(session)
        seed_categories(session)
    return factory


@pytest.fixture()
def db_session(session_factory):
    session = session_factory()
    yield session
    session.close()


@pytest.fixture()
def rag():
    """Pile RAG réelle mais isolée : Qdrant en mémoire et embeddeur par hachage (aucun téléchargement)."""
    embedder = HashingEmbedder()
    store = VectorStore(QdrantClient(":memory:"), collection_name(embedder.name), embedder.dim)
    return SimpleNamespace(embedder=embedder, store=store, indexer=VectorIndexer(store, embedder),
                           retriever=Retriever(store, embedder))


@pytest.fixture()
def client(db_session, session_factory, rag):
    def override():
        yield db_session

    app.dependency_overrides[get_db] = override
    app.dependency_overrides[get_session_factory] = lambda: session_factory  # tâches de fond sur la base de test
    app.dependency_overrides[get_indexer] = lambda: rag.indexer
    app.dependency_overrides[get_retriever] = lambda: rag.retriever
    app.dependency_overrides[get_responder] = lambda: noop_responder
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture(autouse=True)
def fast_password_hashing(monkeypatch):
    """Argon2 allégé pour que les tests restent rapides (les paramètres de production ne changent pas)."""
    monkeypatch.setattr(security, "_hasher", PasswordHasher(time_cost=1, memory_cost=8, parallelism=1))
