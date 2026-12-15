from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.agent.factory import llm_mode
from app.core.config import get_settings
from app.core.errors import register_error_handlers
from app.db.session import Base, SessionLocal, engine
from app.modules.ai.router import router as ai_router
from app.modules.auth import models as auth_models  # noqa: F401  (enregistre les tables)
from app.modules.auth.router import router as auth_router
from app.modules.auth.service import seed_roles
from app.modules.ai import models as ai_models  # noqa: F401
from app.modules.conversations import models as conversation_models  # noqa: F401
from app.modules.conversations.router import router as conversations_router
from app.modules.knowledge import models as knowledge_models  # noqa: F401
from app.modules.knowledge.router import documents_router, kb_router
from app.modules.tickets import models as ticket_models  # noqa: F401
from app.modules.tickets.agents_router import router as agents_router
from app.modules.tickets.router import categories_router, router as tickets_router
from app.modules.tickets.service import seed_categories

settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Dev : création des tables au démarrage. Alembic prendra le relais pour PostgreSQL.
    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        seed_roles(db)
        seed_categories(db)
    yield


app = FastAPI(
    title="Support AI Platform",
    version="0.1.0",
    description="Plateforme de support client : RAG, agent à outils, tickets.",
    lifespan=lifespan,
)
register_error_handlers(app)
app.include_router(auth_router)
app.include_router(ai_router)
app.include_router(conversations_router)
app.include_router(kb_router)
app.include_router(documents_router)
app.include_router(tickets_router)
app.include_router(categories_router)
app.include_router(agents_router)


@app.get("/health", tags=["system"])
def health() -> dict:
    return {
        "status": "ok",
        "env": settings.app_env,
        "database": settings.database_url.split(":")[0],
        "vector_backend": settings.vector_backend,
        "embedding_provider": settings.embedding_provider,
        "agent": llm_mode(settings),
    }
