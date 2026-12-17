import uuid
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.db.session import get_db
from app.modules.auth.deps import get_current_user, require_roles
from app.modules.auth.models import User
from app.modules.tickets import service
from app.modules.tickets.models import TicketCategory
from app.modules.tickets.rules import Priority, TicketStatus
from app.modules.tickets.schemas import (AssignIn, CategoryIn, CategoryOut, CommentIn, CommentOut, ResolveIn,
                                         TicketCreateIn, TicketDetailOut, TicketListOut, TicketOut, TicketPatchIn)

router = APIRouter(prefix="/api/v1/tickets", tags=["tickets"])
categories_router = APIRouter(prefix="/api/v1/ticket-categories", tags=["tickets"])
staff = require_roles("support_agent", "admin")


@categories_router.get("", response_model=list[CategoryOut])
def list_categories(_: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return [CategoryOut(id=c.id, name=c.name, department=c.department)
            for c in db.scalars(select(TicketCategory).order_by(TicketCategory.id))]


@categories_router.post("", status_code=201, response_model=CategoryOut)
def create_category(data: CategoryIn, _: User = Depends(require_roles("admin")), db: Session = Depends(get_db)):
    category = TicketCategory(name=data.name.strip(), department=data.department)
    db.add(category)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise ApiError(409, "CATEGORY_ALREADY_EXISTS", "Cette catégorie existe déjà")
    return CategoryOut(id=category.id, name=category.name, department=category.department)


@router.post("", status_code=201, response_model=TicketDetailOut)
def create_ticket(data: TicketCreateIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = service.create_ticket(db, user, data)
    return service.to_ticket_detail(ticket, user)


@router.get("", response_model=TicketListOut)
def list_tickets(
    status: TicketStatus | None = None,
    priority: Priority | None = None,
    category_id: int | None = None,
    agent_id: uuid.UUID | None = None,
    unassigned: bool = False,
    sort: Literal["newest", "oldest", "due"] = "newest",
    q: str | None = Query(default=None, max_length=100),
    date_from: datetime | None = Query(default=None, alias="from"),
    date_to: datetime | None = Query(default=None, alias="to"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    items, total = service.list_tickets(db, user, status=status, priority=priority, category_id=category_id,
                                        agent_id=agent_id, unassigned=unassigned, sort=sort, q=q, date_from=date_from, date_to=date_to,
                                        page=page, page_size=page_size)
    return TicketListOut(items=[service.to_ticket_out(t, user) for t in items], total=total, page=page, page_size=page_size)


@router.get("/{ticket_id}", response_model=TicketDetailOut)
def get_ticket(ticket_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return service.to_ticket_detail(service.get_ticket(db, user, ticket_id), user)


@router.patch("/{ticket_id}", response_model=TicketDetailOut)
def patch_ticket(ticket_id: uuid.UUID, data: TicketPatchIn, user: User = Depends(staff), db: Session = Depends(get_db)):
    ticket = service.get_ticket(db, user, ticket_id)
    return service.to_ticket_detail(service.patch_ticket(db, user, ticket, data), user)


@router.post("/{ticket_id}/assign", response_model=TicketDetailOut)
def assign(ticket_id: uuid.UUID, data: AssignIn, user: User = Depends(staff), db: Session = Depends(get_db)):
    ticket = service.get_ticket(db, user, ticket_id)
    return service.to_ticket_detail(service.assign_ticket(db, user, ticket, data), user)


@router.post("/{ticket_id}/comments", status_code=201, response_model=CommentOut)
def add_comment(ticket_id: uuid.UUID, data: CommentIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = service.get_ticket(db, user, ticket_id)
    c = service.add_comment(db, user, ticket, data.content, data.is_internal)
    return CommentOut(id=c.id, author_id=c.author_id, author_role=c.author_role, is_internal=c.is_internal,
                      content=c.content, created_at=c.created_at)


@router.post("/{ticket_id}/resolve", response_model=TicketDetailOut)
def resolve(ticket_id: uuid.UUID, data: ResolveIn, user: User = Depends(staff), db: Session = Depends(get_db)):
    ticket = service.get_ticket(db, user, ticket_id)
    return service.to_ticket_detail(service.resolve_ticket(db, user, ticket, data.resolution_note), user)


@router.post("/{ticket_id}/close", response_model=TicketDetailOut)
def close(ticket_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    # Un client peut confirmer la clôture de son propre ticket résolu ; la matrice de transitions fait le tri.
    ticket = service.get_ticket(db, user, ticket_id)
    return service.to_ticket_detail(service.close_ticket(db, user, ticket), user)


@router.post("/{ticket_id}/reopen", response_model=TicketDetailOut)
def reopen(ticket_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ticket = service.get_ticket(db, user, ticket_id)
    return service.to_ticket_detail(service.reopen_ticket(db, user, ticket), user)
