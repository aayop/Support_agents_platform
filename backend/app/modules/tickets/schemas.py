import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from app.modules.tickets.rules import Priority, TicketStatus


class CategoryIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=2, max_length=50)
    department: str | None = Field(default=None, max_length=50)


class CategoryOut(BaseModel):
    id: int
    name: str
    department: str | None = None


class TicketCreateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    subject: str = Field(min_length=3, max_length=200)
    description: str = Field(min_length=1, max_length=5000)
    category_id: int
    priority: Priority | None = None          # réservé aux agents et admins
    customer_id: uuid.UUID | None = None      # obligatoire pour un agent ou un admin
    conversation_id: uuid.UUID | None = None
    allow_duplicate: bool = False


class TicketPatchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: TicketStatus | None = None
    priority: Priority | None = None
    category_id: int | None = None
    resolution_note: str | None = Field(default=None, max_length=5000)


class AssignIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    agent_id: uuid.UUID | None = None


class CommentIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content: str = Field(min_length=1, max_length=5000)
    is_internal: bool = False


class ResolveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    resolution_note: str = Field(min_length=3, max_length=5000)


class SlaOut(BaseModel):
    first_response_due_at: datetime | None
    resolution_due_at: datetime | None
    first_response_at: datetime | None
    state: str  # ok | at_risk | breached | met


class CommentOut(BaseModel):
    id: uuid.UUID
    author_id: uuid.UUID
    author_role: str
    is_internal: bool
    content: str
    created_at: datetime


class HistoryOut(BaseModel):
    id: int
    actor_type: str
    changed_by: uuid.UUID | None
    field: str
    old_value: str | None
    new_value: str | None
    created_at: datetime


class TicketOut(BaseModel):
    id: uuid.UUID
    reference: str
    subject: str
    description: str
    status: str
    priority: str
    category: CategoryOut
    customer_id: uuid.UUID
    customer_name: str | None = None
    assigned_agent_id: uuid.UUID | None
    assigned_agent_name: str | None = None
    conversation_id: uuid.UUID | None
    created_by_ai: bool
    resolution_note: str | None
    sla: SlaOut
    created_at: datetime
    updated_at: datetime
    resolved_at: datetime | None
    closed_at: datetime | None


class TicketDetailOut(TicketOut):
    comments: list[CommentOut]
    history: list[HistoryOut] = []   # réservé aux agents et admins


class TicketListOut(BaseModel):
    items: list[TicketOut]
    total: int
    page: int
    page_size: int
