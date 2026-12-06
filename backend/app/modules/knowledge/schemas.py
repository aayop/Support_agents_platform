import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ChunkingConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    strategy: Literal["recursive", "fixed"] = "recursive"   # le chunking sémantique est une évolution (Could)
    size: int = Field(default=1600, ge=200, le=8000)         # caractères (≈ 400 tokens : sous la limite de 512 tokens d'e5)
    overlap: int = Field(default=240, ge=0, le=4000)

    @model_validator(mode="after")
    def overlap_not_too_large(self):
        if self.overlap > self.size // 2:
            raise ValueError("Le chevauchement ne peut pas dépasser la moitié de la taille des chunks")
        return self


class KnowledgeBaseIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=2, max_length=100)
    description: str | None = Field(default=None, max_length=2000)
    language: Literal["fr", "en", "ar"] = "fr"
    chunking: ChunkingConfig = ChunkingConfig()


class KnowledgeBasePatchIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(default=None, min_length=2, max_length=100)
    description: str | None = Field(default=None, max_length=2000)
    chunking: ChunkingConfig | None = None   # s'applique aux prochaines indexations (réindexer pour l'appliquer)


class KnowledgeBaseOut(BaseModel):
    id: uuid.UUID
    name: str
    description: str | None
    language: str
    chunking: dict
    document_count: int
    created_at: datetime


class DocumentOut(BaseModel):
    id: uuid.UUID
    knowledge_base_id: uuid.UUID
    filename: str
    kind: str
    mime_type: str
    size_bytes: int
    category: str | None
    status: str
    version: int
    chunk_count: int
    error_reason: str | None
    error_detail: str | None
    created_at: datetime
    updated_at: datetime


class DocumentListOut(BaseModel):
    items: list[DocumentOut]
    total: int
    page: int
    page_size: int


class ChunkOut(BaseModel):
    id: uuid.UUID
    chunk_index: int
    page: int | None
    section: str | None
    char_count: int
    content: str


class ChunkListOut(BaseModel):
    items: list[ChunkOut]
    total: int
    page: int
    page_size: int
