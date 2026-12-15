import uuid
from dataclasses import asdict

from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.db.session import get_db
from app.modules.ai.models import AgentExecution, AIInteraction, Feedback
from app.modules.ai.schemas import FeedbackIn, FeedbackOut, InteractionOut, SearchIn, SearchOut, Thresholds
from app.modules.auth.deps import require_roles
from app.modules.auth.models import User
from app.modules.conversations.models import Conversation
from app.rag.embeddings import EmbeddingUnavailable
from app.rag.factory import get_retriever
from app.rag.retrieval import Retriever

router = APIRouter(prefix="/api/v1/ai", tags=["ai"])
staff = require_roles("support_agent", "admin")


@router.post("/search", response_model=SearchOut)
def search(data: SearchIn, _: User = Depends(staff), retriever: Retriever = Depends(get_retriever)) -> SearchOut:
    """Outil de diagnostic pour agents et admins : montre ce que l'assistant retrouverait, avec ses scores."""
    try:
        result = retriever.search(data.query, knowledge_base_ids=data.knowledge_base_ids, category=data.category,
                                  top_k=data.top_k)
    except EmbeddingUnavailable as exc:
        raise ApiError(503, "EMBEDDINGS_UNAVAILABLE", str(exc))
    return SearchOut(query=result.query, confidence=result.confidence, answerable=result.answerable,
                     hits=[asdict(h) for h in result.hits],  # type: ignore[arg-type]
                     thresholds=Thresholds(high=result.thresholds[0], low=result.thresholds[1]), embedder=result.embedder)


def _interaction(db: Session, interaction_id: uuid.UUID) -> AIInteraction:
    interaction = db.get(AIInteraction, interaction_id)
    if interaction is None:
        raise ApiError(404, "INTERACTION_NOT_FOUND", "Réponse introuvable")
    return interaction


@router.get("/interactions/{interaction_id}", response_model=InteractionOut)
def get_interaction(interaction_id: uuid.UUID, _: User = Depends(staff), db: Session = Depends(get_db)) -> InteractionOut:
    """Trace complète d'une réponse de l'agent : analyse, décision, outils appelés, scores, tokens, latence."""
    i = _interaction(db, interaction_id)
    execution = db.scalar(select(AgentExecution).where(AgentExecution.interaction_id == i.id))
    feedbacks = db.scalars(select(Feedback).where(Feedback.interaction_id == i.id).order_by(Feedback.created_at))
    return InteractionOut(
        id=i.id, conversation_id=i.conversation_id, intent=i.intent, category=i.category, sentiment=i.sentiment,
        urgency=i.urgency, confidence=i.confidence, outcome=i.outcome, model=i.model, prompt_version=i.prompt_version,
        tokens_in=i.tokens_in, tokens_out=i.tokens_out, latency_ms=i.latency_ms,
        steps=execution.steps if execution else [],
        feedbacks=[FeedbackOut(interaction_id=f.interaction_id, rating=f.rating, comment=f.comment) for f in feedbacks])


@router.post("/interactions/{interaction_id}/feedback", response_model=FeedbackOut)
def give_feedback(interaction_id: uuid.UUID, data: FeedbackIn, response: Response,
                  user: User = Depends(require_roles("customer")), db: Session = Depends(get_db)) -> FeedbackOut:
    """Pouce haut ou bas d'un client sur une réponse de l'assistant (FR-014). Un seul retour par réponse, modifiable."""
    interaction = _interaction(db, interaction_id)
    conversation = db.get(Conversation, interaction.conversation_id)
    if conversation is None or user.customer is None or conversation.customer_id != user.customer.id:
        raise ApiError(404, "INTERACTION_NOT_FOUND", "Réponse introuvable")  # pas d'accès aux conversations d'autrui
    existing = db.scalar(select(Feedback).where(Feedback.interaction_id == interaction.id, Feedback.user_id == user.id))
    if existing is None:
        existing = Feedback(interaction_id=interaction.id, user_id=user.id, rating=data.rating, comment=data.comment)
        db.add(existing)
        response.status_code = 201
    else:
        existing.rating, existing.comment = data.rating, data.comment
    db.commit()
    return FeedbackOut(interaction_id=interaction.id, rating=existing.rating, comment=existing.comment)
