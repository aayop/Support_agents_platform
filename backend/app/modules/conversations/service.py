import uuid

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.core.security import utcnow
from app.modules.auth.models import User
from app.modules.conversations.models import Conversation, Message
from app.modules.conversations.responder import Responder
from app.modules.conversations.schemas import ConversationOut, MessageOut

MAX_OPEN_CONVERSATIONS = 50
CLOSED_STATUSES = ("closed", "archived")

ESCALATION_NOTICE = ("Votre demande a été transmise à un conseiller. "
                     "Vous serez contacté dès qu'un agent prend en charge la conversation.")


def to_conversation_out(conv: Conversation) -> ConversationOut:
    return ConversationOut(
        id=conv.id, customer_id=conv.customer_id, customer_name=conv.customer.full_name if conv.customer else None,
        status=conv.status, title=conv.title,
        assigned_agent_id=conv.assigned_agent_id, escalation_reason=conv.escalation_reason,
        escalated_at=conv.escalated_at, created_at=conv.created_at, updated_at=conv.updated_at,
    )


def to_message_out(msg: Message) -> MessageOut:
    meta = msg.meta or {}
    return MessageOut(id=msg.id, conversation_id=msg.conversation_id, sender_type=msg.sender_type,
                      content=msg.content, sources=meta.get("sources", []), confidence=meta.get("confidence"),
                      actions=meta.get("actions", []), interaction_id=meta.get("interaction_id"), created_at=msg.created_at)


# ------------------------------------------------------------------ visibilité
def _visibility_clause(user: User):
    role = user.role.name
    if role == "admin":
        return None
    if role == "customer":
        if user.customer is None:
            raise ApiError(403, "PROFILE_MISSING", "Profil client introuvable")
        return Conversation.customer_id == user.customer.id
    if user.agent is None:
        raise ApiError(403, "PROFILE_MISSING", "Profil agent introuvable")
    # Un agent voit la file des escalades non prises et les conversations dont il a le contrôle.
    return or_(Conversation.assigned_agent_id == user.agent.id,
               and_(Conversation.status == "escalated", Conversation.assigned_agent_id.is_(None)))


def get_conversation(db: Session, user: User, conversation_id: uuid.UUID) -> Conversation:
    stmt = select(Conversation).where(Conversation.id == conversation_id)
    clause = _visibility_clause(user)
    if clause is not None:
        stmt = stmt.where(clause)
    conv = db.scalar(stmt)
    if conv is None:
        raise ApiError(404, "CONVERSATION_NOT_FOUND", "Conversation introuvable")
    return conv


def _add_system_message(db: Session, conv: Conversation, content: str) -> None:
    db.add(Message(conversation_id=conv.id, sender_type="system", content=content))


# ------------------------------------------------------------------ conversations
def create_conversation(db: Session, user: User, title: str | None) -> Conversation:
    if user.customer is None:
        raise ApiError(403, "FORBIDDEN", "Seuls les clients peuvent ouvrir une conversation")
    open_count = db.scalar(select(func.count()).select_from(Conversation).where(
        Conversation.customer_id == user.customer.id,
        Conversation.status.in_(["active", "escalated"]))) or 0
    if open_count >= MAX_OPEN_CONVERSATIONS:
        raise ApiError(409, "CONVERSATION_LIMIT_REACHED",
                       f"Limite de {MAX_OPEN_CONVERSATIONS} conversations ouvertes atteinte : archivez-en une")
    conv = Conversation(customer_id=user.customer.id, title=title.strip() if title and title.strip() else None)
    db.add(conv)
    db.commit()
    db.refresh(conv)
    return conv


def list_conversations(db: Session, user: User, *, status: str | None, page: int, page_size: int):
    conditions = []
    clause = _visibility_clause(user)
    if clause is not None:
        conditions.append(clause)
    if status:
        conditions.append(Conversation.status == status)
    total = db.scalar(select(func.count()).select_from(Conversation).where(*conditions)) or 0
    items = list(db.scalars(select(Conversation).where(*conditions)
                            .order_by(Conversation.updated_at.desc(), Conversation.created_at.desc())
                            .limit(page_size).offset((page - 1) * page_size)))
    return items, total


def get_messages(db: Session, conv: Conversation, page: int, page_size: int):
    total = db.scalar(select(func.count()).select_from(Message).where(Message.conversation_id == conv.id)) or 0
    items = list(db.scalars(select(Message).where(Message.conversation_id == conv.id)
                            .order_by(Message.id).limit(page_size).offset((page - 1) * page_size)))
    return items, total


def recent_messages(db: Session, conversation_id: uuid.UUID, limit: int = 20) -> list[Message]:
    """Fenêtre glissante pour le contexte de l'agent (FR-015) : les `limit` derniers messages, du plus ancien au plus récent."""
    rows = list(db.scalars(select(Message).where(Message.conversation_id == conversation_id)
                           .order_by(Message.id.desc()).limit(limit)))
    return list(reversed(rows))


# ------------------------------------------------------------------ messages
def send_message(db: Session, user: User, conv: Conversation, content: str,
                 client_message_id: uuid.UUID | None, responder: Responder):
    """Retourne (message, réponse IA ou None, créé). `créé` est False lors d'un rejeu (retry)."""
    if conv.status in CLOSED_STATUSES:
        raise ApiError(409, "CONVERSATION_CLOSED", "Cette conversation est fermée")

    role = user.role.name
    if role == "customer":
        sender = "customer"
    else:
        if conv.status != "escalated":
            raise ApiError(409, "CONVERSATION_NOT_ESCALATED", "Seule une conversation escaladée accepte un message d'agent")
        if role == "support_agent" and (user.agent is None or conv.assigned_agent_id != user.agent.id):
            raise ApiError(403, "NOT_IN_CONTROL", "Prenez d'abord le contrôle de la conversation")
        sender = "agent"

    existing = None
    if client_message_id is not None:
        existing = db.scalar(select(Message).where(Message.conversation_id == conv.id,
                                                   Message.client_message_id == client_message_id))
    created = existing is None
    if existing is None:
        message = Message(conversation_id=conv.id, sender_type=sender, sender_user_id=user.id,
                          content=content.strip(), client_message_id=client_message_id)
        db.add(message)
        conv.updated_at = utcnow()
        if sender == "customer" and not conv.title:
            conv.title = content.strip()[:60]
        db.commit()  # le message est conservé même si l'IA échoue ensuite
        db.refresh(message)
    else:
        message = existing

    ai_message = db.scalar(select(Message).where(Message.reply_to_id == message.id))
    # Pas d'IA quand la conversation est entre les mains d'un humain (escalade).
    if sender == "customer" and ai_message is None and conv.status == "active":
        try:
            reply = responder(db, conv, message)
        except ApiError:
            raise
        except Exception:
            db.rollback()
            raise ApiError(503, "AI_UNAVAILABLE",
                           "L'assistant est momentanément indisponible. Votre message est enregistré : réessayez.")
        if reply is not None:
            ai_message = Message(
                conversation_id=conv.id, sender_type="ai", content=reply.content, reply_to_id=message.id,
                meta={"sources": reply.sources, "confidence": reply.confidence, "actions": reply.actions,
                      "interaction_id": reply.interaction_id})
            db.add(ai_message)
            conv.updated_at = utcnow()
            db.commit()
            db.refresh(ai_message)
    return message, ai_message, created


# ------------------------------------------------------------------ escalade et prise de contrôle
def build_basic_dossier(db: Session, conv: Conversation, reason: str, priority: str = "medium",
                        summary: str | None = None) -> dict:
    """Dossier minimal (sans analyse de l'agent) : derniers messages et client."""
    from app.modules.auth.models import Customer

    customer = db.get(Customer, conv.customer_id)
    recent = [m for m in recent_messages(db, conv.id, limit=8) if m.sender_type != "system"]
    return {
        "reason": reason, "priority_suggested": priority,
        "summary": summary or "Escalade demandée sur la conversation « " + (conv.title or "sans titre") + " ».",
        "customer": {"id": str(conv.customer_id), "name": customer.full_name if customer else None,
                     "language": customer.language if customer else None},
        "analysis": None, "rag_results": [], "actions": [],
        "recent_messages": [{"sender": m.sender_type, "content": m.content[:300]} for m in recent],
        "created_at": utcnow().isoformat(),
    }


def escalate_conversation(db: Session, conv: Conversation, reason: str, *, notice: bool = True,
                          dossier: dict | None = None) -> Conversation:
    """Réutilisable par l'outil `escalate_to_human` de l'agent IA (qui fournit son dossier et son propre message)."""
    if conv.status == "escalated":
        raise ApiError(409, "CONVERSATION_ALREADY_ESCALATED", "Cette conversation est déjà escaladée")
    if conv.status in CLOSED_STATUSES:
        raise ApiError(409, "CONVERSATION_CLOSED", "Cette conversation est fermée")
    now = utcnow()
    conv.status = "escalated"
    conv.escalation_reason = reason
    conv.escalated_at = now
    conv.assigned_agent_id = None
    conv.updated_at = now
    conv.escalation_dossier = dossier or build_basic_dossier(db, conv, reason)
    if notice:
        _add_system_message(db, conv, ESCALATION_NOTICE)
    db.commit()
    db.refresh(conv)
    return conv


def escalate_by_user(db: Session, user: User, conv: Conversation, reason: str) -> Conversation:
    if user.role.name == "customer" and reason != "customer_request":
        raise ApiError(403, "FORBIDDEN", "Un client ne peut escalader que sur sa propre demande")
    return escalate_conversation(db, conv, reason)


def takeover(db: Session, user: User, conv: Conversation) -> Conversation:
    if conv.status != "escalated":
        raise ApiError(409, "CONVERSATION_NOT_ESCALATED", "Seule une conversation escaladée peut être prise en charge")
    if conv.assigned_agent_id is not None and conv.assigned_agent_id != user.agent.id:
        raise ApiError(409, "CONVERSATION_ALREADY_TAKEN", "Un autre agent a déjà pris cette conversation")
    if conv.assigned_agent_id is None:
        conv.assigned_agent_id = user.agent.id
        conv.updated_at = utcnow()
        _add_system_message(db, conv, "Un conseiller a rejoint la conversation.")
        db.commit()
        db.refresh(conv)
    return conv


def release(db: Session, user: User, conv: Conversation) -> Conversation:
    if conv.status != "escalated":
        raise ApiError(409, "CONVERSATION_NOT_ESCALATED", "Cette conversation n'est pas escaladée")
    if user.role.name == "support_agent" and conv.assigned_agent_id != user.agent.id:
        raise ApiError(403, "NOT_IN_CONTROL", "Vous n'avez pas le contrôle de cette conversation")
    conv.status = "active"
    conv.assigned_agent_id = None
    conv.updated_at = utcnow()
    _add_system_message(db, conv, "La conversation est reprise par l'assistant.")
    db.commit()
    db.refresh(conv)
    return conv


def archive(db: Session, conv: Conversation) -> Conversation:
    if conv.status == "escalated":
        raise ApiError(409, "CONVERSATION_ESCALATED", "Une conversation escaladée ne peut pas être archivée")
    conv.status = "archived"
    conv.updated_at = utcnow()
    db.commit()
    db.refresh(conv)
    return conv
