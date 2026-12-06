import uuid
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Query, Response, UploadFile
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.db.session import get_db, get_session_factory
from app.modules.auth.deps import require_roles
from app.modules.auth.models import User
from app.modules.knowledge import service
from app.modules.knowledge.indexer import Indexer, get_indexer
from app.modules.knowledge.pipeline import process_document
from app.modules.knowledge.schemas import (ChunkListOut, ChunkOut, DocumentListOut, DocumentOut, KnowledgeBaseIn,
                                           KnowledgeBaseOut, KnowledgeBasePatchIn)

kb_router = APIRouter(prefix="/api/v1/knowledge-bases", tags=["knowledge"])
documents_router = APIRouter(prefix="/api/v1/documents", tags=["knowledge"])
admin = require_roles("admin")
staff = require_roles("support_agent", "admin")
Status = Literal["uploaded", "processing", "indexing", "indexed", "failed", "quarantined"]


def _read_upload(file: UploadFile) -> bytes:
    limit = int(get_settings().max_upload_mb * 1024 * 1024)
    return file.file.read(limit + 1)  # on lit une limite + 1 octet : pas de gros fichier chargé en mémoire


# ------------------------------------------------------------------ bases
@kb_router.post("", status_code=201, response_model=KnowledgeBaseOut)
def create_kb(data: KnowledgeBaseIn, _: User = Depends(admin), db: Session = Depends(get_db)):
    return service.to_kb_out(service.create_kb(db, data), 0)


@kb_router.get("", response_model=list[KnowledgeBaseOut])
def list_kbs(_: User = Depends(staff), db: Session = Depends(get_db)):
    return service.list_kbs(db)


@kb_router.patch("/{kb_id}", response_model=KnowledgeBaseOut)
def update_kb(kb_id: uuid.UUID, data: KnowledgeBasePatchIn, _: User = Depends(admin), db: Session = Depends(get_db)):
    kb = service.update_kb(db, service.get_kb(db, kb_id), data)
    return service.to_kb_out(kb, service._count_documents(db, kb.id))


@kb_router.post("/{kb_id}/reindex", status_code=202)
def reindex_base(kb_id: uuid.UUID, background: BackgroundTasks, _: User = Depends(admin), db: Session = Depends(get_db),
                 indexer: Indexer = Depends(get_indexer), factory=Depends(get_session_factory)):
    """Relance l'indexation de tous les documents de la base (changement de modèle d'embeddings ou de découpage)."""
    queued, skipped = service.request_reindex_base(db, service.get_kb(db, kb_id))
    for document in queued:
        background.add_task(process_document, factory, indexer, document.id)
    return {"queued": len(queued), "skipped": skipped}


@kb_router.delete("/{kb_id}", status_code=204)
def delete_kb(kb_id: uuid.UUID, confirm: bool = False, _: User = Depends(admin), db: Session = Depends(get_db),
              indexer: Indexer = Depends(get_indexer)):
    service.delete_kb(db, service.get_kb(db, kb_id), confirm, indexer)
    return Response(status_code=204)


# ------------------------------------------------------------------ documents
@documents_router.post("/upload", status_code=202, response_model=DocumentOut)
def upload(background: BackgroundTasks, file: UploadFile = File(...), knowledge_base_id: uuid.UUID = Form(...),
           category: str | None = Form(default=None), user: User = Depends(admin), db: Session = Depends(get_db),
           indexer: Indexer = Depends(get_indexer), factory=Depends(get_session_factory)):
    document = service.upload_document(db, user, knowledge_base_id, file.filename, _read_upload(file), category)
    background.add_task(process_document, factory, indexer, document.id)  # traitement asynchrone : 202 immédiat
    return service.to_document_out(document)


@documents_router.get("", response_model=DocumentListOut)
def list_documents(knowledge_base_id: uuid.UUID | None = None, status: Status | None = None,
                   category: str | None = None, q: str | None = Query(default=None, max_length=100),
                   page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
                   _: User = Depends(staff), db: Session = Depends(get_db)):
    items, total = service.list_documents(db, knowledge_base_id=knowledge_base_id, status=status, category=category,
                                          q=q, page=page, page_size=page_size)
    return DocumentListOut(items=[service.to_document_out(d) for d in items], total=total, page=page, page_size=page_size)


@documents_router.get("/{document_id}", response_model=DocumentOut)
def get_document(document_id: uuid.UUID, _: User = Depends(staff), db: Session = Depends(get_db)):
    return service.to_document_out(service.get_document(db, document_id))


@documents_router.get("/{document_id}/chunks", response_model=ChunkListOut)
def get_chunks(document_id: uuid.UUID, page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
               _: User = Depends(staff), db: Session = Depends(get_db)):
    items, total = service.list_chunks(db, service.get_document(db, document_id), page, page_size)
    return ChunkListOut(items=[ChunkOut(id=c.id, chunk_index=c.chunk_index, page=c.page, section=c.section,
                                        char_count=c.char_count, content=c.content) for c in items],
                        total=total, page=page, page_size=page_size)


@documents_router.delete("/{document_id}", status_code=204)
def delete_document(document_id: uuid.UUID, _: User = Depends(admin), db: Session = Depends(get_db),
                    indexer: Indexer = Depends(get_indexer)):
    service.delete_document(db, service.get_document(db, document_id), indexer)
    return Response(status_code=204)


@documents_router.post("/{document_id}/reindex", status_code=202, response_model=DocumentOut)
def reindex(document_id: uuid.UUID, background: BackgroundTasks, _: User = Depends(admin),
            db: Session = Depends(get_db), indexer: Indexer = Depends(get_indexer), factory=Depends(get_session_factory)):
    document = service.request_reindex(db, service.get_document(db, document_id))
    background.add_task(process_document, factory, indexer, document.id)
    return service.to_document_out(document)


@documents_router.post("/{document_id}/approve", status_code=202, response_model=DocumentOut)
def approve(document_id: uuid.UUID, background: BackgroundTasks, _: User = Depends(admin),
            db: Session = Depends(get_db), indexer: Indexer = Depends(get_indexer), factory=Depends(get_session_factory)):
    document = service.approve_document(db, service.get_document(db, document_id))
    background.add_task(process_document, factory, indexer, document.id)
    return service.to_document_out(document)


@documents_router.post("/{document_id}/replace", status_code=202, response_model=DocumentOut)
def replace(document_id: uuid.UUID, background: BackgroundTasks, file: UploadFile = File(...),
            _: User = Depends(admin), db: Session = Depends(get_db), indexer: Indexer = Depends(get_indexer),
            factory=Depends(get_session_factory)):
    document = service.replace_document(db, service.get_document(db, document_id), file.filename, _read_upload(file))
    background.add_task(process_document, factory, indexer, document.id)
    return service.to_document_out(document)
