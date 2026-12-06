"""Outils de l'agent : arguments validés, permissions vérifiées, périmètre limité au client de la conversation.

Ni le LLM ni le texte du client ne fournissent jamais l'identité : le client concerné vient de la conversation
(contexte serveur). Un outil ne peut donc pas lire ou modifier les données d'un autre client (BR-001, BR-002)."""
from dataclasses import dataclass, field
from datetime import datetime
from typing import Callable, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.security import utcnow
from app.modules.auth.models import Customer
from app.modules.conversations import service as conversations
from app.modules.conversations.models import Conversation
from app.modules.conversations.schemas import EscalationReason
from app.modules.tickets import service as tickets
from app.modules.tickets.models import Ticket, TicketCategory
from app.modules.tickets.rules import ACTIVE_STATUSES, Priority
from app.modules.tickets.schemas import TicketCreateIn
from app.rag.retrieval import Retriever


class ToolError(Exception):
    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


@dataclass
class ToolContext:
    db: Session
    customer: Customer
    conversation: Conversation
    retriever: Callable[[], Retriever]
    now: datetime = field(default_factory=utcnow)
    actor_role: str = "customer"                  # rôle au nom duquel l'agent agit
    extras: dict = field(default_factory=dict)    # analyse, résultats RAG et actions du tour, pour le dossier d'escalade


# ------------------------------------------------------------------ arguments
class SearchArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    query: str = Field(min_length=1, max_length=500)
    top_k: int = Field(default=5, ge=1, le=10)


class TicketStatusArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reference: str = Field(pattern=r"^TCK-\d{4}-\d{6}$")


class TicketHistoryArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    limit: int = Field(default=3, ge=1, le=5)


class CreateTicketArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    subject: str = Field(min_length=3, max_length=200)
    description: str = Field(min_length=1, max_length=2000)
    category: str = Field(default="Other", max_length=50)
    priority_suggested: Literal["low", "medium", "high", "critical"] = "medium"


class EscalateArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: EscalationReason
    priority: Literal["low", "medium", "high", "critical"] = "medium"
    summary: str = Field(min_length=1, max_length=1000)


# ------------------------------------------------------------------ implémentations
def _search(ctx: ToolContext, args: SearchArgs) -> dict:
    return {"retrieval": ctx.retriever().search(args.query, top_k=args.top_k)}


def _ticket_dict(ticket: Ticket) -> dict:
    return {"reference": ticket.reference, "subject": ticket.subject, "status": ticket.status,
            "priority": ticket.priority, "resolution_note": ticket.resolution_note}


def _ticket_status(ctx: ToolContext, args: TicketStatusArgs) -> dict:
    ticket = ctx.db.scalar(select(Ticket).where(Ticket.reference == args.reference.upper(),
                                                Ticket.customer_id == ctx.customer.id))  # jamais d'autres clients
    if ticket is None:
        raise ToolError("TICKET_NOT_FOUND", "Ticket introuvable pour ce client")
    return _ticket_dict(ticket)


def _ticket_history(ctx: ToolContext, args: TicketHistoryArgs) -> dict:
    rows = ctx.db.scalars(select(Ticket).where(Ticket.customer_id == ctx.customer.id)
                          .order_by(Ticket.created_at.desc(), Ticket.reference.desc()).limit(args.limit))
    return {"tickets": [_ticket_dict(t) for t in rows]}


def _create_ticket(ctx: ToolContext, args: CreateTicketArgs) -> dict:
    # Un seul ticket actif par conversation : un nouvel échec ne crée pas de doublon.
    existing = ctx.db.scalar(select(Ticket).where(
        Ticket.conversation_id == ctx.conversation.id, Ticket.status.in_([s.value for s in ACTIVE_STATUSES]))
        .order_by(Ticket.created_at.desc()))
    if existing is not None:
        return {"reference": existing.reference, "ticket_id": str(existing.id), "created": False}

    category = ctx.db.scalar(select(TicketCategory).where(func.lower(TicketCategory.name) == args.category.strip().lower())) \
        or ctx.db.scalar(select(TicketCategory).where(TicketCategory.name == "Other"))
    if category is None:
        raise ToolError("CATEGORY_NOT_FOUND", "Aucune catégorie de ticket disponible")
    # Une priorité Critical forcée exige une approbation humaine (cahier des charges 6.5) : l'IA plafonne à High.
    priority = Priority.HIGH if args.priority_suggested == "critical" else Priority(args.priority_suggested)
    ticket = tickets.create_ticket(
        ctx.db, None,
        TicketCreateIn(subject=args.subject, description=args.description + "\n\n(Ticket créé automatiquement par l'assistant.)",
                       category_id=category.id, priority=priority, conversation_id=ctx.conversation.id, allow_duplicate=True),
        created_by_ai=True, customer=ctx.customer)
    return {"reference": ticket.reference, "ticket_id": str(ticket.id), "created": True, "priority": ticket.priority}


def build_dossier(ctx: ToolContext, reason: str, priority: str, summary: str) -> dict:
    dossier = conversations.build_basic_dossier(ctx.db, ctx.conversation, reason, priority, summary)
    dossier["analysis"] = ctx.extras.get("analysis")
    dossier["rag_results"] = ctx.extras.get("rag_results", [])
    dossier["actions"] = ctx.extras.get("actions", [])
    return dossier


def _escalate(ctx: ToolContext, args: EscalateArgs) -> dict:
    dossier = build_dossier(ctx, args.reason, args.priority, args.summary)
    conversations.escalate_conversation(ctx.db, ctx.conversation, args.reason, notice=False, dossier=dossier)
    return {"reason": args.reason, "priority": args.priority}


# ------------------------------------------------------------------ registre
@dataclass
class Tool:
    name: str
    description: str
    args: type[BaseModel]
    roles: frozenset[str]
    run: Callable[[ToolContext, BaseModel], dict]


ALL_ROLES = frozenset({"customer", "support_agent", "admin"})
TOOLS: dict[str, Tool] = {t.name: t for t in [
    Tool("search_knowledge_base", "Recherche dans la base de connaissances", SearchArgs, ALL_ROLES, _search),
    Tool("get_ticket_status", "Statut d'un ticket du client", TicketStatusArgs, ALL_ROLES, _ticket_status),
    Tool("get_ticket_history", "Derniers tickets du client", TicketHistoryArgs, ALL_ROLES, _ticket_history),
    Tool("create_ticket", "Créer un ticket (non financier, priorité plafonnée à High)", CreateTicketArgs,
         frozenset({"customer", "support_agent"}), _create_ticket),
    Tool("escalate_to_human", "Transférer la conversation à un agent humain", EscalateArgs, ALL_ROLES, _escalate),
]}


def execute(name: str, raw_args: dict, ctx: ToolContext) -> dict:
    """Valide, autorise, exécute. Lève ToolError (code stable) ; l'appelant décide quoi dire au client."""
    tool = TOOLS.get(name)
    if tool is None:
        raise ToolError("TOOL_UNKNOWN", f"Outil inconnu : {name}")
    if ctx.actor_role not in tool.roles:
        raise ToolError("TOOL_FORBIDDEN", f"Le rôle {ctx.actor_role} ne peut pas utiliser {name}")
    try:
        args = tool.args(**raw_args)
    except (ValidationError, TypeError) as exc:
        raise ToolError("TOOL_INVALID_ARGS", f"Arguments invalides pour {name} : {exc}") from exc
    return tool.run(ctx, args)


def summarize(result: dict) -> dict:
    """Version JSON de la sortie d'un outil, pour la trace (les résultats de recherche sont résumés)."""
    out = {}
    for key, value in result.items():
        if key == "retrieval":
            out["confidence"] = value.confidence
            out["hits"] = [{"title": h.title, "page": h.page, "score": h.score} for h in value.hits]
        else:
            out[key] = value
    return out
