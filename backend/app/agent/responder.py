"""Branche l'agent sur le chat : exécute le graphe pour un message client et enregistre la trace (BR-09)."""
import time
import uuid
from typing import Callable

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agent.graph import AgentDeps, Prior, build_graph
from app.agent.llm import LLMClient
from app.agent.prompts import PROMPT_VERSION
from app.modules.ai.models import AgentExecution, AIInteraction
from app.modules.auth.models import Customer
from app.modules.conversations.models import Conversation, Message
from app.modules.conversations.responder import AssistantReply
from app.modules.conversations.service import recent_messages
from app.rag.retrieval import Retriever

HISTORY_LIMIT = 10


def load_prior(db: Session, conversation_id: uuid.UUID) -> Prior:
    """Sentiment du tour précédent et nombre d'échecs consécutifs de l'assistant (base des règles d'escalade)."""
    rows = list(db.scalars(select(AIInteraction).where(AIInteraction.conversation_id == conversation_id)
                           .order_by(AIInteraction.created_at.desc(), AIInteraction.id.desc()).limit(5)))
    failures = 0
    for row in rows:
        if row.outcome == "fallback" and row.intent != "blocked":
            failures += 1
        elif row.intent == "blocked":
            continue  # un message bloqué n'est ni un échec ni une réussite
        else:
            break
    return Prior(sentiment=rows[0].sentiment if rows else None, consecutive_failures=failures)


class AgentResponder:
    def __init__(self, retriever: Callable[[], Retriever], llm: LLMClient | None = None, *, top_k: int = 5):
        self.retriever, self.llm, self.top_k = retriever, llm, top_k

    def __call__(self, db: Session, conversation: Conversation, message: Message) -> AssistantReply:
        started = time.perf_counter()
        customer = db.get(Customer, conversation.customer_id)
        history = [{"role": "user" if m.sender_type == "customer" else "assistant", "content": m.content}
                   for m in recent_messages(db, conversation.id, HISTORY_LIMIT)
                   if m.sender_type != "system" and m.id != message.id]
        deps = AgentDeps(db=db, conversation=conversation, message=message, customer=customer, retriever=self.retriever,
                         llm=self.llm, history=history, prior=load_prior(db, conversation.id),
                         lang=customer.language if customer and customer.language else "fr", top_k=self.top_k)

        final = build_graph(deps).invoke({"text": message.content})  # LLMUnavailable / EmbeddingUnavailable remontent
        reply, analysis = final["reply"], final.get("analysis")
        latency = int((time.perf_counter() - started) * 1000)

        interaction = AIInteraction(
            conversation_id=conversation.id, message_id=message.id, intent=analysis.intent if analysis else None,
            category=analysis.category if analysis else None, sentiment=analysis.sentiment if analysis else None,
            urgency=analysis.urgency if analysis else None, confidence=reply.confidence, outcome=reply.outcome,
            model=self.llm.model if self.llm else "extractive", prompt_version=PROMPT_VERSION,
            tokens_in=deps.prompt_tokens, tokens_out=deps.completion_tokens, latency_ms=latency)
        db.add(interaction)
        db.flush()
        db.add(AgentExecution(interaction_id=interaction.id, steps=deps.trace, duration_ms=latency))
        db.commit()
        return AssistantReply(content=reply.content, sources=reply.sources, confidence=reply.confidence,
                              actions=reply.actions, interaction_id=str(interaction.id))
