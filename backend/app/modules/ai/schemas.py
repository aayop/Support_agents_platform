import uuid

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
