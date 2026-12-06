import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.auth.deps import get_current_user, require_roles
from app.modules.auth.models import User
from app.modules.conversations import service
from app.modules.conversations.responder import Responder, get_responder
from app.modules.conversations.schemas import (ConversationCreateIn, ConversationDetailOut, ConversationListOut,
                                               ConversationOut, EscalateIn, MessageIn, SendMessageOut)

router = APIRouter(prefix="/api/v1/conversations", tags=["conversations"])
Status = Literal["active", "escalated", "closed", "archived"]


@router.post("", status_code=201, response_model=ConversationOut)
def create_conversation(data: ConversationCreateIn | None = None, user: User = Depends(require_roles("customer")),
                        db: Session = Depends(get_db)):
    conv = service.create_conversation(db, user, data.title if data else None)
    return service.to_conversation_out(conv)


@router.get("", response_model=ConversationListOut)
def list_conversations(status: Status | None = None, page: int = Query(1, ge=1),
                       page_size: int = Query(20, ge=1, le=100),
                       user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    items, total = service.list_conversations(db, user, status=status, page=page, page_size=page_size)
    return ConversationListOut(items=[service.to_conversation_out(c) for c in items], total=total,
                               page=page, page_size=page_size)


@router.get("/{conversation_id}", response_model=ConversationDetailOut)
def get_conversation(conversation_id: uuid.UUID, page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=200),
                     user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    conv = service.get_conversation(db, user, conversation_id)
    messages, total = service.get_messages(db, conv, page, page_size)
    return ConversationDetailOut(**service.to_conversation_out(conv).model_dump(),
                                 dossier=conv.escalation_dossier if user.role.name != "customer" else None,
                                 messages=[service.to_message_out(m) for m in messages],
                                 total_messages=total, page=page, page_size=page_size)


@router.post("/{conversation_id}/messages", response_model=SendMessageOut, status_code=201)
def send_message(conversation_id: uuid.UUID, data: MessageIn, response: Response,
                 user: User = Depends(require_roles("customer", "support_agent", "admin")),
                 db: Session = Depends(get_db), responder: Responder = Depends(get_responder)):
    conv = service.get_conversation(db, user, conversation_id)
    message, ai_message, created = service.send_message(db, user, conv, data.content, data.client_message_id, responder)
    if not created:
        response.status_code = 200  # rejeu d'une requête déjà traitée : pas de doublon
    return SendMessageOut(user_message=service.to_message_out(message),
                          ai_message=service.to_message_out(ai_message) if ai_message else None,
                          conversation_status=conv.status)


@router.post("/{conversation_id}/escalate", status_code=202, response_model=ConversationOut)
def escalate(conversation_id: uuid.UUID, data: EscalateIn | None = None,
             user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    conv = service.get_conversation(db, user, conversation_id)
    reason = data.reason if data else "customer_request"
    return service.to_conversation_out(service.escalate_by_user(db, user, conv, reason))


@router.post("/{conversation_id}/takeover", response_model=ConversationOut)
def takeover(conversation_id: uuid.UUID, user: User = Depends(require_roles("support_agent")),
             db: Session = Depends(get_db)):
    conv = service.get_conversation(db, user, conversation_id)
    return service.to_conversation_out(service.takeover(db, user, conv))


@router.post("/{conversation_id}/release", response_model=ConversationOut)
def release(conversation_id: uuid.UUID, user: User = Depends(require_roles("support_agent", "admin")),
            db: Session = Depends(get_db)):
    conv = service.get_conversation(db, user, conversation_id)
    return service.to_conversation_out(service.release(db, user, conv))


@router.post("/{conversation_id}/archive", response_model=ConversationOut)
def archive(conversation_id: uuid.UUID, user: User = Depends(require_roles("customer")),
            db: Session = Depends(get_db)):
    conv = service.get_conversation(db, user, conversation_id)
    return service.to_conversation_out(service.archive(db, conv))
