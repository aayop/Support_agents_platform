from dataclasses import asdict

from fastapi import APIRouter, Depends

from app.core.errors import ApiError
from app.modules.ai.schemas import SearchIn, SearchOut, Thresholds
from app.modules.auth.deps import require_roles
from app.modules.auth.models import User
from app.rag.embeddings import EmbeddingUnavailable
from app.rag.factory import get_retriever
from app.rag.retrieval import Retriever

router = APIRouter(prefix="/api/v1/ai", tags=["ai"])


@router.post("/search", response_model=SearchOut)
def search(data: SearchIn, _: User = Depends(require_roles("support_agent", "admin")),
           retriever: Retriever = Depends(get_retriever)) -> SearchOut:
    """Outil de diagnostic pour agents et admins : montre ce que l'assistant retrouverait, avec ses scores."""
    try:
        result = retriever.search(data.query, knowledge_base_ids=data.knowledge_base_ids, category=data.category,
                                  top_k=data.top_k)
    except EmbeddingUnavailable as exc:
        raise ApiError(503, "EMBEDDINGS_UNAVAILABLE", str(exc))
    return SearchOut(query=result.query, confidence=result.confidence, answerable=result.answerable,
                     hits=[asdict(h) for h in result.hits],  # type: ignore[arg-type]
                     thresholds=Thresholds(high=result.thresholds[0], low=result.thresholds[1]), embedder=result.embedder)
