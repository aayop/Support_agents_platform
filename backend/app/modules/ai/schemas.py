import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class SearchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    query: str = Field(min_length=1, max_length=500)
    knowledge_base_ids: list[uuid.UUID] | None = Field(default=None, max_length=50)
    category: str | None = Field(default=None, max_length=50)
    top_k: int = Field(default=5, ge=1, le=20)


class SearchHitOut(BaseModel):
    score: float
    text: str
    title: str | None
    document_id: str
    knowledge_base_id: str
    chunk_index: int
    page: int | None
    section: str | None
    category: str | None
    version: int | None


class Thresholds(BaseModel):
    high: float
    low: float


class SearchOut(BaseModel):
    query: str
    confidence: str
    answerable: bool
    hits: list[SearchHitOut]
    thresholds: Thresholds
    embedder: str


class FeedbackIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rating: Literal[-1, 1]
    comment: str | None = Field(default=None, max_length=1000)


class FeedbackOut(BaseModel):
    interaction_id: uuid.UUID
    rating: int
    comment: str | None


class InteractionOut(BaseModel):
    id: uuid.UUID
    conversation_id: uuid.UUID
    intent: str | None
    category: str | None
    sentiment: float | None
    urgency: str | None
    confidence: str | None
    outcome: str
    model: str | None
    prompt_version: str | None
    tokens_in: int
    tokens_out: int
    latency_ms: int | None
    steps: list[dict]
    feedbacks: list[FeedbackOut]
