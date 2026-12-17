import uuid
from datetime import datetime, timedelta

from sqlalchemy import case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.core.security import as_utc, utcnow
from app.modules.auth.models import Customer, SupportAgent, User
from app.modules.conversations.models import Conversation
from app.modules.tickets import rules
from app.modules.tickets.models import Ticket, TicketCategory, TicketComment, TicketHistory
from app.modules.tickets.rules import Priority, TicketStatus, actor_kinds
from app.modules.tickets.schemas import (AssignIn, CategoryOut, CommentOut, HistoryOut, SlaOut,
                                         TicketCreateIn, TicketDetailOut, TicketOut, TicketPatchIn)

DEFAULT_CATEGORIES = [
    ("Technical Issue", "Support technique"),
    ("Account Problem", "Compte"),
    ("Billing", "Facturation"),
    ("Order and Delivery", "Logistique"),
    ("Product Information", "Général"),
    ("Complaint", "Général"),
    ("Refund Request", "Facturation"),
    ("Other", "Général"),
]


def seed_categories(db: Session) -> None:
    existing = set(db.scalars(select(TicketCategory.name)))
    for name, department in DEFAULT_CATEGORIES:
        if name not in existing:
            db.add(TicketCategory(name=name, department=department))
    db.commit()


# ------------------------------------------------------------------ acteurs et visibilité
def _is_staff(user: User) -> bool:
    return user.role.name in ("support_agent", "admin")


def _actor_type(user: User | None, ai: bool = False) -> str:
    if ai:
        return "ai"
    if user is None:
        return "system"
    return "customer" if user.role.name == "customer" else "agent"


def _log(db: Session, ticket: Ticket, field: str, old, new, user: User | None, *, ai: bool = False) -> None:
    db.add(TicketHistory(
        ticket_id=ticket.id,
        changed_by=user.id if user else None,
        actor_type=_actor_type(user, ai),
        field=field,
        old_value=None if old is None else str(old),
        new_value=None if new is None else str(new),
    ))


def _visibility_clause(user: User):
    role = user.role.name
    if role == "admin":
        return None
    if role == "customer":
        if user.customer is None:
            raise ApiError(403, "PROFILE_MISSING", "Profil client introuvable")
        return Ticket.customer_id == user.customer.id
    if user.agent is None:
        raise ApiError(403, "PROFILE_MISSING", "Profil agent introuvable")
    return or_(Ticket.assigned_agent_id == user.agent.id, Ticket.assigned_agent_id.is_(None))


def get_ticket(db: Session, user: User, ticket_id: uuid.UUID) -> Ticket:
    stmt = select(Ticket).where(Ticket.id == ticket_id)
    clause = _visibility_clause(user)
    if clause is not None:
        stmt = stmt.where(clause)
    ticket = db.scalar(stmt)
    if ticket is None:  # 404 aussi pour un ticket d'autrui : on ne révèle pas son existence
        raise ApiError(404, "TICKET_NOT_FOUND", "Ticket introuvable")
    return ticket


# ------------------------------------------------------------------ SLA et sorties
def _sla_state(ticket: Ticket, now: datetime) -> str:
    due, created = as_utc(ticket.resolution_due_at), as_utc(ticket.created_at)
    if due is None:
        return "ok"
    if ticket.status in ("resolved", "closed"):
        end = as_utc(ticket.resolved_at) or as_utc(ticket.closed_at)
        return "met" if end is not None and end <= due else "breached"
    if now >= due:
        return "breached"
    total = (due - created).total_seconds()
    elapsed = (now - created).total_seconds()
    return "at_risk" if total > 0 and elapsed / total >= rules.AT_RISK_RATIO else "ok"


def to_ticket_out(ticket: Ticket, viewer: User, now: datetime | None = None) -> TicketOut:
    """Vue d'un ticket. L'identité de l'agent (son email) n'est jamais montrée à un client."""
    now = now or utcnow()
    agent_name = ticket.assigned_agent.user.email if ticket.assigned_agent and _is_staff(viewer) else None
    return TicketOut(
        id=ticket.id, reference=ticket.reference, subject=ticket.subject, description=ticket.description,
        status=ticket.status, priority=ticket.priority,
        category=CategoryOut(id=ticket.category.id, name=ticket.category.name, department=ticket.category.department),
        customer_id=ticket.customer_id, customer_name=ticket.customer.full_name if ticket.customer else None,
        assigned_agent_id=ticket.assigned_agent_id,
        assigned_agent_name=agent_name,
        conversation_id=ticket.conversation_id, created_by_ai=ticket.created_by_ai,
        resolution_note=ticket.resolution_note,
        sla=SlaOut(first_response_due_at=ticket.first_response_due_at,
                   resolution_due_at=ticket.resolution_due_at,
                   first_response_at=ticket.first_response_at, state=_sla_state(ticket, now)),
        created_at=ticket.created_at, updated_at=ticket.updated_at,
        resolved_at=ticket.resolved_at, closed_at=ticket.closed_at,
    )


def to_ticket_detail(ticket: Ticket, user: User) -> TicketDetailOut:
    staff = _is_staff(user)
    comments = [c for c in ticket.comments if staff or not c.is_internal]  # BR : notes internes jamais visibles du client
    return TicketDetailOut(
        **to_ticket_out(ticket, user).model_dump(),
        comments=[CommentOut(id=c.id, author_id=c.author_id, author_role=c.author_role,
                             is_internal=c.is_internal, content=c.content, created_at=c.created_at)
                  for c in comments],
        history=[HistoryOut(id=h.id, actor_type=h.actor_type, changed_by=h.changed_by, field=h.field,
                            old_value=h.old_value, new_value=h.new_value, created_at=h.created_at)
                 for h in ticket.history] if staff else [],
    )


# ------------------------------------------------------------------ création
def _next_reference(db: Session, now: datetime) -> str:
    prefix = f"TCK-{now.year}-"
    last = db.scalar(select(Ticket.reference).where(Ticket.reference.like(prefix + "%"))
                     .order_by(Ticket.reference.desc()).limit(1))
    number = int(last.rsplit("-", 1)[1]) + 1 if last else 1
    return f"{prefix}{number:06d}"


def create_ticket(db: Session, user: User | None, data: TicketCreateIn, *, created_by_ai: bool = False,
                  customer: Customer | None = None) -> Ticket:
    """Création manuelle (client, agent, admin) ou automatique (agent IA, avec created_by_ai=True)."""
    if customer is None:
        if user is None:
            raise ApiError(422, "CUSTOMER_REQUIRED", "Un client est obligatoire")
        if user.role.name == "customer":
            if data.priority is not None:
                raise ApiError(403, "FORBIDDEN", "Un client ne peut pas choisir la priorité")
            if data.customer_id is not None and (user.customer is None or data.customer_id != user.customer.id):
                raise ApiError(403, "FORBIDDEN", "Un client ne peut créer un ticket que pour lui-même")
            customer = user.customer
        else:
            if data.customer_id is None:
                raise ApiError(422, "CUSTOMER_REQUIRED", "customer_id est obligatoire")
            customer = db.get(Customer, data.customer_id)
            if customer is None:
                raise ApiError(422, "CUSTOMER_NOT_FOUND", "Client introuvable")
    if customer is None:
        raise ApiError(403, "PROFILE_MISSING", "Profil client introuvable")

    category = db.get(TicketCategory, data.category_id)
    if category is None:
        raise ApiError(422, "CATEGORY_NOT_FOUND", "Catégorie inconnue")

    if data.conversation_id is not None:
        conversation = db.get(Conversation, data.conversation_id)
        if conversation is None or conversation.customer_id != customer.id:
            raise ApiError(422, "CONVERSATION_NOT_FOUND", "Conversation introuvable pour ce client")

    now = utcnow()
    if not data.allow_duplicate:
        duplicate = db.scalar(
            select(Ticket).where(
                Ticket.customer_id == customer.id,
                func.lower(Ticket.subject) == data.subject.strip().lower(),
                Ticket.status.in_([s.value for s in rules.ACTIVE_STATUSES]),
                Ticket.created_at >= now - timedelta(hours=24),
            )
        )
        if duplicate is not None:
            raise ApiError(409, "TICKET_DUPLICATE_SUSPECTED",
                           f"Un ticket similaire existe déjà ({duplicate.reference}). "
                           "Ajoutez un commentaire ou renvoyez avec allow_duplicate=true.")

    priority = data.priority or Priority.MEDIUM
    for _ in range(3):  # la référence est unique : on réessaie en cas de collision
        ticket_id = uuid.uuid4()
        first_due, resolution_due = rules.sla_deadlines(now, priority)
        ticket = Ticket(
            id=ticket_id, reference=_next_reference(db, now), customer_id=customer.id,
            conversation_id=data.conversation_id, category_id=category.id,
            subject=data.subject.strip(), description=data.description, status="open",
            priority=priority.value, created_by_ai=created_by_ai,
            first_response_due_at=first_due, resolution_due_at=resolution_due,
            created_at=now, updated_at=now,
        )
        db.add(ticket)
        _log(db, ticket, "created", None, "open", user, ai=created_by_ai)
        try:
            db.commit()
            db.refresh(ticket)
            return ticket
        except IntegrityError:
            db.rollback()
    raise ApiError(500, "TICKET_REFERENCE_CONFLICT", "Impossible de générer la référence du ticket")


# ------------------------------------------------------------------ liste
def _ordering(sort: str):
    if sort == "oldest":
        return (Ticket.created_at.asc(), Ticket.reference.asc())
    if sort == "due":  # les tickets actifs d'abord, par échéance de résolution la plus proche
        finished = case((Ticket.status.in_(["resolved", "closed"]), 1), else_=0)
        return (finished.asc(), Ticket.resolution_due_at.asc(), Ticket.created_at.asc())
    return (Ticket.created_at.desc(), Ticket.reference.desc())


def list_tickets(db: Session, user: User, *, status=None, priority=None, category_id=None, agent_id=None,
                 unassigned=False, sort="newest", q=None, date_from=None, date_to=None, page=1, page_size=20):
    conditions = []
    clause = _visibility_clause(user)
    if clause is not None:
        conditions.append(clause)
    if status:
        conditions.append(Ticket.status == status.value)
    if priority:
        conditions.append(Ticket.priority == priority.value)
    if category_id:
        conditions.append(Ticket.category_id == category_id)
    if agent_id:
        conditions.append(Ticket.assigned_agent_id == agent_id)
    if unassigned:
        conditions.append(Ticket.assigned_agent_id.is_(None))
    if q:
        like = f"%{q.strip()}%"
        conditions.append(or_(Ticket.subject.ilike(like), Ticket.description.ilike(like), Ticket.reference.ilike(like)))
    if date_from:
        conditions.append(Ticket.created_at >= date_from)
    if date_to:
        conditions.append(Ticket.created_at <= date_to)

    total = db.scalar(select(func.count()).select_from(Ticket).where(*conditions)) or 0
    items = list(db.scalars(select(Ticket).where(*conditions).order_by(*_ordering(sort))
                            .limit(page_size).offset((page - 1) * page_size)))
    return items, total


# ------------------------------------------------------------------ transitions
def _assign(db: Session, ticket: Ticket, agent: SupportAgent | None, user: User | None) -> None:
    old = ticket.assigned_agent_id
    new = agent.id if agent else None
    if old == new:
        return
    ticket.assigned_agent_id = new
    _log(db, ticket, "assigned_agent_id", old, new, user)


def change_status(db: Session, ticket: Ticket, target: TicketStatus, *, user: User | None,
                  note: str | None = None, now: datetime | None = None) -> None:
    now = now or utcnow()
    kinds = actor_kinds(user.role.name if user else None)
    current = TicketStatus(ticket.status)
    if not rules.can_transition(current, target, kinds):
        raise ApiError(409, "TICKET_INVALID_TRANSITION", f"Transition {current.value} -> {target.value} non autorisée")

    if target == TicketStatus.IN_PROGRESS:
        if current == TicketStatus.CLOSED:
            closed_at = as_utc(ticket.closed_at)
            if closed_at is None or now - closed_at > timedelta(days=rules.REOPEN_WINDOW_DAYS):
                raise ApiError(409, "REOPEN_WINDOW_EXPIRED",
                               f"La réouverture n'est possible que sous {rules.REOPEN_WINDOW_DAYS} jours")
        if ticket.assigned_agent_id is None:
            if user is not None and user.agent is not None:
                _assign(db, ticket, user.agent, user)
            else:
                raise ApiError(409, "TICKET_NEEDS_AGENT", "Un agent doit être assigné avant de passer en cours de traitement")
        ticket.resolved_at = None
        ticket.closed_at = None
    elif target == TicketStatus.RESOLVED:
        if not note or len(note.strip()) < 3:
            raise ApiError(422, "RESOLUTION_NOTE_REQUIRED", "Une note de résolution est obligatoire")
        ticket.resolution_note = note.strip()
        ticket.resolved_at = now
    elif target == TicketStatus.CLOSED:
        ticket.closed_at = now

    _log(db, ticket, "status", current.value, target.value, user)
    ticket.status = target.value
    ticket.updated_at = now


def patch_ticket(db: Session, user: User, ticket: Ticket, data: TicketPatchIn) -> Ticket:
    if data.category_id is not None and data.category_id != ticket.category_id:
        category = db.get(TicketCategory, data.category_id)
        if category is None:
            raise ApiError(422, "CATEGORY_NOT_FOUND", "Catégorie inconnue")
        _log(db, ticket, "category_id", ticket.category_id, category.id, user)
        ticket.category_id = category.id
        ticket.category = category

    if data.priority is not None and data.priority.value != ticket.priority:
        _log(db, ticket, "priority", ticket.priority, data.priority.value, user)
        ticket.priority = data.priority.value
        ticket.first_response_due_at, ticket.resolution_due_at = rules.sla_deadlines(as_utc(ticket.created_at), data.priority)

    if data.status is not None and data.status.value != ticket.status:
        change_status(db, ticket, data.status, user=user, note=data.resolution_note)

    ticket.updated_at = utcnow()
    db.commit()
    db.refresh(ticket)
    return ticket


def assign_ticket(db: Session, user: User, ticket: Ticket, data: AssignIn) -> Ticket:
    if ticket.status == "closed":
        raise ApiError(409, "TICKET_CLOSED", "Un ticket clos ne peut pas être réassigné")
    if data.agent_id is None:
        if user.role.name != "support_agent" or user.agent is None:
            raise ApiError(422, "AGENT_REQUIRED", "agent_id est obligatoire")
        agent = user.agent
    else:
        agent = db.get(SupportAgent, data.agent_id)
        if agent is None or not agent.user.is_active:
            raise ApiError(404, "AGENT_NOT_FOUND", "Agent introuvable")

    if agent.id != ticket.assigned_agent_id:
        load = db.scalar(select(func.count()).select_from(Ticket).where(
            Ticket.assigned_agent_id == agent.id,
            Ticket.status.in_([s.value for s in rules.ACTIVE_STATUSES]))) or 0
        if load >= agent.max_load:
            raise ApiError(409, "AGENT_OVERLOADED", "Cet agent a atteint sa charge maximale")
    _assign(db, ticket, agent, user)
    ticket.updated_at = utcnow()
    db.commit()
    db.refresh(ticket)
    return ticket


def add_comment(db: Session, user: User, ticket: Ticket, content: str, is_internal: bool) -> TicketComment:
    if ticket.status == "closed":
        raise ApiError(409, "TICKET_CLOSED", "Ce ticket est clos : réouvrez-le pour ajouter un commentaire")
    staff = _is_staff(user)
    if is_internal and not staff:
        raise ApiError(403, "FORBIDDEN", "Seuls les agents peuvent ajouter une note interne")

    now = utcnow()
    comment = TicketComment(ticket_id=ticket.id, author_id=user.id, author_role=user.role.name,
                            is_internal=is_internal, content=content.strip(), created_at=now)
    db.add(comment)
    if staff and not is_internal and ticket.first_response_at is None:
        ticket.first_response_at = now
    if not staff and ticket.status == TicketStatus.PENDING_CUSTOMER.value:
        change_status(db, ticket, TicketStatus.IN_PROGRESS, user=None, now=now)  # réponse client : reprise automatique
    ticket.updated_at = now
    db.commit()
    db.refresh(comment)
    return comment


def resolve_ticket(db: Session, user: User, ticket: Ticket, note: str) -> Ticket:
    change_status(db, ticket, TicketStatus.RESOLVED, user=user, note=note)
    db.commit()
    db.refresh(ticket)
    return ticket


def close_ticket(db: Session, user: User, ticket: Ticket) -> Ticket:
    change_status(db, ticket, TicketStatus.CLOSED, user=user)
    db.commit()
    db.refresh(ticket)
    return ticket


def reopen_ticket(db: Session, user: User, ticket: Ticket) -> Ticket:
    if ticket.status not in ("resolved", "closed"):
        raise ApiError(409, "TICKET_NOT_REOPENABLE", "Seuls les tickets résolus ou clos peuvent être réouverts")
    change_status(db, ticket, TicketStatus.IN_PROGRESS, user=user)
    db.commit()
    db.refresh(ticket)
    return ticket


def run_automatic_transitions(db: Session, now: datetime | None = None) -> dict:
    """Clôtures automatiques (BR : résolu depuis 3 jours, en attente client depuis 10 jours).
    À appeler périodiquement (tâche planifiée), par exemple une fois par heure."""
    now = now or utcnow()
    resolved = db.scalars(select(Ticket).where(
        Ticket.status == "resolved", Ticket.resolved_at <= now - timedelta(days=rules.AUTO_CLOSE_RESOLVED_DAYS)))
    pending = db.scalars(select(Ticket).where(
        Ticket.status == "pending_customer",
        Ticket.updated_at <= now - timedelta(days=rules.AUTO_CLOSE_PENDING_CUSTOMER_DAYS)))
    closed = {"resolved": 0, "pending_customer": 0}
    for ticket in list(resolved):
        change_status(db, ticket, TicketStatus.CLOSED, user=None, now=now)
        closed["resolved"] += 1
    for ticket in list(pending):
        change_status(db, ticket, TicketStatus.CLOSED, user=None, now=now)
        closed["pending_customer"] += 1
    db.commit()
    return closed
