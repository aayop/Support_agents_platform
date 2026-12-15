import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

EscalationReason = Literal[
    "customer_request", "low_confidence", "complex_request", "unhappy_customer",
    "critical_issue", "sensitive_request", "repeated_failures",
]


class ConversationCreateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, max_length=120)


class MessageIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content: str = Field(min_length=1, max_length=4000)
    client_message_id: uuid.UUID | None = None   # clé d'idempotence : un retry ne crée pas de doublon

    @field_validator("content")
    @classmethod
    def not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Le message ne peut pas être vide")
        return value


class EscalateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: EscalationReason = "customer_request"


class MessageOut(BaseModel):
    id: int
    conversation_id: uuid.UUID
    sender_type: str
    content: str
    sources: list[dict] = []
    confidence: str | None = None
    actions: list[dict] = []
    interaction_id: str | None = None
    created_at: datetime


class ConversationOut(BaseModel):
    id: uuid.UUID
    customer_id: uuid.UUID
    customer_name: str | None = None
    status: str
    title: str | None
    assigned_agent_id: uuid.UUID | None
    escalation_reason: str | None
    escalated_at: datetime | None
    created_at: datetime
    updated_at: datetime


class ConversationDetailOut(ConversationOut):
    dossier: dict | None = None   # dossier d'escalade : réservé aux agents et admins
    messages: list[MessageOut]
    total_messages: int
    page: int
    page_size: int


class ConversationListOut(BaseModel):
    items: list[ConversationOut]
    total: int
    page: int
    page_size: int


class SendMessageOut(BaseModel):
    user_message: MessageOut
    ai_message: MessageOut | None = None
    conversation_status: str
