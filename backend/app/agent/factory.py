"""Fabrique du responder agent : branche l'analyse, la recherche RAG et les outils sur le flux de conversation.

Le responder retourné par :func:`get_agent_responder` est appelé par
`send_message` (`app/modules/conversations/service.py`) dès qu'un client
envoie un message dans une conversation `active`. Il décide de la route
(escalade, statut de ticket, petite conversation, réponse RAG) et produit un
`AssistantReply` qui devient le message de l'assistant.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import ApiError
from app.agent.citations import renumber
from app.agent.i18n import t
from app.agent.llm import BASE_URLS, LLMUnavailable, OpenAICompatibleClient
from app.agent.policy import (
    TICKET_REFERENCE,
    decide,
    failure_decision,
    merge_safety_rules,
    parse_analysis,
    rule_analysis,
    wants_ticket,
)
import importlib.util
import os

def _load_prompts_module():
    """Charge app/agent/prompts.py directement (le package prompts/ l'ombre sinon)."""
    path = os.path.join(os.path.dirname(__file__), "prompts.py")
    spec = importlib.util.spec_from_file_location("app.agent.prompts_module", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


_prompts = _load_prompts_module()
analysis_messages = _prompts.analysis_messages
answer_messages = _prompts.answer_messages
parse_json = _prompts.parse_json
from app.modules.auth.models import Customer
from app.modules.conversations import service as conversations
from app.modules.conversations.models import Conversation, Message
from app.modules.conversations.responder import AssistantReply
from app.modules.tickets import service as tickets
from app.modules.tickets.models import Ticket, TicketCategory
from app.modules.tickets.rules import Priority
from app.modules.tickets.schemas import TicketCreateIn
from app.rag.factory import get_retriever


def _build_llm() -> OpenAICompatibleClient | None:
    """Construit le client LLM si un modèle et une clé sont configurés."""
    settings = get_settings()
    if not settings.llm_model:
        return None
    if settings.llm_provider == "groq":
        if not settings.groq_api_key:
            return None
        return OpenAICompatibleClient(
            base_url=BASE_URLS["groq"],
            api_key=settings.groq_api_key,
            model=settings.llm_model,
        )
    if settings.llm_provider == "openai":
        if not settings.openai_api_key:
            return None
        return OpenAICompatibleClient(
            base_url=BASE_URLS["openai"],
            api_key=settings.openai_api_key,
            model=settings.llm_model,
        )
    return None


def _history_to_dict(rows: list[Message]) -> list[dict]:
    out: list[dict] = []
    for m in rows:
        role = "customer" if m.sender_type == "customer" else ("agent" if m.sender_type == "agent" else "system")
        out.append({"role": role, "content": m.content})
    return out


def _customer_language(db: Session, conversation: Conversation) -> str | None:
    customer = db.get(Customer, conversation.customer_id)
    return customer.language if customer else None


def _handle_escalate(db: Session, conversation: Conversation, analysis, decision, lang: str | None) -> AssistantReply:
    reason = decision.reason or "customer_request"
    priority = decision.priority or "medium"
    summary = f"Escalade automatique : {analysis.intent} — {analysis.category}"
    try:
        conversations.escalate_conversation(db, conversation, reason, notice=False)
    except ApiError:
        raise
    except Exception:
        return AssistantReply(
            content=t(lang, "escalate_repeated_failures"),
            confidence="low",
        )
    return AssistantReply(
        content=t(lang, f"escalate_{decision.reason}") + t(lang, "escalate_suffix"),
        confidence="high",
    )


def _handle_ticket_status(db: Session, conversation: Conversation, analysis, lang: str | None) -> AssistantReply:
    match = TICKET_REFERENCE.search(analysis.standalone_query or "")
    if not match:
        return AssistantReply(content=t(lang, "ticket_unknown", reference=""), confidence="low")
    reference = match.group(0).upper()


def _handle_answer(
    db: Session,
    conversation: Conversation,
    message: Message,
    history: list[dict],
    analysis,
    lang: str | None,
) -> AssistantReply:
    """Recherche RAG, génère la réponse avec le LLM, vérifie les citations."""
    try:
        retriever = get_retriever()
    except ApiError:
        return AssistantReply(content=t(lang, "fallback"), confidence="low")

    query = analysis.standalone_query or message.content
    retrieval = retriever.search(query, top_k=5)

    if not retrieval.answerable or not retrieval.hits:
        if wants_ticket(analysis):
            try:
                result = _create_ticket_fallback(db, conversation, analysis, message.content)
                if result:
                    return AssistantReply(
                        content=t(lang, "fallback_ticket", reference=result["reference"]),
                        confidence="medium",
                    )
            except Exception:
                pass
        return AssistantReply(content=t(lang, "fallback"), confidence="low")

    llm = _build_llm()
    if llm is None:
        best = retrieval.hits[0]
        return AssistantReply(
            content=f"D'après la documentation : {best.text[:500]}…",
            sources=[{"title": best.title, "page": best.page, "score": best.score}],
            confidence=retrieval.confidence,
        )

    try:
        raw = llm.chat(answer_messages(query, retrieval.hits, history))
        parsed = parse_json(raw.content)
    except (LLMUnavailable, ValueError):
        return AssistantReply(content=t(lang, "fallback"), confidence="low")

    if not parsed.get("answerable"):
        return AssistantReply(content=t(lang, "fallback"), confidence="low")

    answer = parsed.get("answer", "")
    declared = parsed.get("citations", [])
    source_count = len(retrieval.hits)

    renumbered = renumber(answer, declared, source_count)
    if renumbered is None:
        return AssistantReply(content=t(lang, "fallback"), confidence="medium")

    answer_text, found = renumbered
    sources = []
    for old_idx in found:
        hit = retrieval.hits[old_idx - 1]
        sources.append({"title": hit.title, "page": hit.page, "score": hit.score})

    confidence = retrieval.confidence
    if confidence == "medium":
        answer_text += "\n\n" + t(lang, "partial")

    return AssistantReply(
        content=answer_text,
        sources=sources,
        confidence=confidence,
    )


def get_agent_responder():
    """Retourne un Responder prêt à l'emploi (analyse → décision → action)."""

    def responder(db: Session, conversation: Conversation, message: Message) -> AssistantReply | None:
        lang = _customer_language(db, conversation)

        history_rows = conversations.recent_messages(db, conversation.id, limit=8)
        history = _history_to_dict(history_rows)

        rules = rule_analysis(message.content)
        llm = _build_llm()
        analysis = rules
        if llm is not None:
            try:
                raw = llm.chat(analysis_messages(history, message.content))
                parsed = parse_json(raw.content)
                llm_analysis = parse_analysis(parsed, message.content)
                analysis = merge_safety_rules(llm_analysis, rules)
            except Exception:
                analysis = rules

        prior_sentiment = None
        decision = decide(analysis, prior_sentiment)

        if decision.route == "escalate":
            return _handle_escalate(db, conversation, analysis, decision, lang)
        if decision.route == "ticket_status":
            return _handle_ticket_status(db, conversation, analysis, lang)
        if decision.route == "small_talk":
            return _handle_small_talk(analysis, lang)
        return _handle_answer(db, conversation, message, history, analysis, lang)

    return responder


def failure_responder(db: Session, conversation: Conversation, message: Message) -> AssistantReply | None:
    """Responder de repli quand l'agent principal est indisponible : crée un ticket d'incident."""
    lang = _customer_language(db, conversation)
    category = db.scalar(select(TicketCategory).where(TicketCategory.name.ilike("other")))
    if category is None:
        category = db.scalar(select(TicketCategory).order_by(TicketCategory.id).limit(1))
    if category is None:
        return AssistantReply(content=t(lang, "fallback"), confidence="low")

    try:
        ticket = tickets.create_ticket(
            db,
            None,
            TicketCreateIn(
                subject=message.content[:200],
                description=message.content,
                category_id=category.id,
                priority=Priority.HIGH,
                conversation_id=conversation.id,
                allow_duplicate=True,
            ),
            created_by_ai=True,
        )
        return AssistantReply(
            content=t(lang, "fallback_ticket", reference=ticket.reference),
            confidence="medium",
        )
    except Exception:
        return AssistantReply(content=t(lang, "fallback"), confidence="low")
    ticket = db.scalar(
        select(Ticket).where(
            Ticket.reference == reference,
            Ticket.customer_id == conversation.customer_id,
        )
    )
    if ticket is None:
        return AssistantReply(content=t(lang, "ticket_unknown", reference=reference), confidence="low")
    status_label = t(lang, f"status_{ticket.status}")
    priority_label = t(lang, f"priority_{ticket.priority}")
    text = t(
        lang,
        "ticket_status",
        reference=ticket.reference,
        subject=ticket.subject,
        status=status_label,
        priority=priority_label,
    )
    if ticket.resolution_note:
        text += t(lang, "ticket_resolution", note=ticket.resolution_note)
    return AssistantReply(content=text, confidence="high")


def _handle_small_talk(analysis, lang: str | None) -> AssistantReply:
    text = (analysis.standalone_query or "").lower()
    if any(w in text for w in ("merci", "thanks", "thank you", "شكرا")):
        return AssistantReply(content=t(lang, "thanks"), confidence="high")
    return AssistantReply(content=t(lang, "greeting"), confidence="high")


def _create_ticket_fallback(db: Session, conversation: Conversation, analysis, content: str) -> dict | None:
    """Ouvre un ticket de secours quand la documentation ne permet pas de répondre."""
    category = db.scalar(
        select(TicketCategory).where(TicketCategory.name.ilike("other"))
    )
    if category is None:
        category = db.scalar(select(TicketCategory).order_by(TicketCategory.id).limit(1))
    if category is None:
        return None

    ticket = tickets.create_ticket(
        db,
        None,
        TicketCreateIn(
            subject=content[:200],
            description=content,
            category_id=category.id,
            priority=Priority.MEDIUM,
            conversation_id=conversation.id,
            allow_duplicate=True,
        ),
        created_by_ai=True,
    )
    return {"reference": ticket.reference}