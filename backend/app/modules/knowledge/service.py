import hashlib
import uuid
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import ApiError
from app.core.security import utcnow
from app.modules.auth.models import User
from app.modules.knowledge.extraction import MIME, detect_kind
from app.modules.knowledge.indexer import Indexer
from app.modules.knowledge.models import Document, DocumentChunk, KnowledgeBase
from app.modules.knowledge.schemas import (DocumentOut, KnowledgeBaseIn, KnowledgeBaseOut, KnowledgeBasePatchIn)

BUSY_STATUSES = ("uploaded", "processing", "indexing")


# ------------------------------------------------------------------ sorties
def to_kb_out(kb: KnowledgeBase, document_count: int) -> KnowledgeBaseOut:
    return KnowledgeBaseOut(id=kb.id, name=kb.name, description=kb.description, language=kb.language,
                            chunking=kb.chunking, document_count=document_count, created_at=kb.created_at)


def to_document_out(doc: Document) -> DocumentOut:
    return DocumentOut(
        id=doc.id, knowledge_base_id=doc.knowledge_base_id, filename=doc.filename, kind=doc.kind,
        mime_type=doc.mime_type, size_bytes=doc.size_bytes, category=doc.category, status=doc.status,
        version=doc.version, chunk_count=doc.chunk_count, error_reason=doc.error_reason,
        error_detail=doc.error_detail, created_at=doc.created_at, updated_at=doc.updated_at)


# ------------------------------------------------------------------ bases de connaissances
def _count_documents(db: Session, kb_id: uuid.UUID) -> int:
    return db.scalar(select(func.count()).select_from(Document).where(Document.knowledge_base_id == kb_id)) or 0


def create_kb(db: Session, data: KnowledgeBaseIn) -> KnowledgeBase:
    kb = KnowledgeBase(name=data.name.strip(), description=data.description, language=data.language,
                       chunking=data.chunking.model_dump())
    db.add(kb)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise ApiError(409, "KNOWLEDGE_BASE_ALREADY_EXISTS", "Une base porte déjà ce nom")
    db.refresh(kb)
    return kb


def get_kb(db: Session, kb_id: uuid.UUID) -> KnowledgeBase:
    kb = db.get(KnowledgeBase, kb_id)
    if kb is None:
        raise ApiError(404, "KNOWLEDGE_BASE_NOT_FOUND", "Base de connaissances introuvable")
    return kb


def list_kbs(db: Session) -> list[KnowledgeBaseOut]:
    counts = dict(db.execute(select(Document.knowledge_base_id, func.count()).group_by(Document.knowledge_base_id)).all())
    return [to_kb_out(kb, counts.get(kb.id, 0)) for kb in db.scalars(select(KnowledgeBase).order_by(KnowledgeBase.name))]


def update_kb(db: Session, kb: KnowledgeBase, data: KnowledgeBasePatchIn) -> KnowledgeBase:
    if data.name is not None:
        kb.name = data.name.strip()
    if data.description is not None:
        kb.description = data.description
    if data.chunking is not None:
        kb.chunking = data.chunking.model_dump()
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise ApiError(409, "KNOWLEDGE_BASE_ALREADY_EXISTS", "Une base porte déjà ce nom")
    db.refresh(kb)
    return kb


def delete_kb(db: Session, kb: KnowledgeBase, confirm: bool, indexer: Indexer) -> None:
    documents = list(db.scalars(select(Document).where(Document.knowledge_base_id == kb.id)))
    if documents and not confirm:
        raise ApiError(409, "KNOWLEDGE_BASE_NOT_EMPTY",
                       f"Cette base contient {len(documents)} document(s). Renvoyez la requête avec confirm=true.")
    for document in documents:
        delete_document(db, document, indexer)
    db.delete(kb)
    db.commit()


# ------------------------------------------------------------------ documents
def _safe_filename(filename: str | None) -> str:
    name = Path((filename or "").replace("\\", "/")).name.strip()
    return (name or "document")[:255]


def _check_file(data: bytes, filename: str) -> tuple[str, str]:
    limit = int(get_settings().max_upload_mb * 1024 * 1024)
    if len(data) == 0:
        raise ApiError(422, "EMPTY_FILE", "Le fichier est vide")
    if len(data) > limit:
        raise ApiError(413, "FILE_TOO_LARGE", f"Fichier trop volumineux (maximum {get_settings().max_upload_mb:g} Mo)")
    kind = detect_kind(data, filename)
    if kind is None:
        raise ApiError(415, "UNSUPPORTED_FILE_TYPE", "Format non supporté : utilisez PDF, DOCX ou TXT")
    return kind, hashlib.sha256(data).hexdigest()


def _duplicate(db: Session, kb_id: uuid.UUID, sha256: str, ignore_id: uuid.UUID | None = None) -> Document | None:
    stmt = select(Document).where(Document.knowledge_base_id == kb_id, Document.sha256 == sha256)
    if ignore_id:
        stmt = stmt.where(Document.id != ignore_id)
    return db.scalar(stmt)


def _store_file(kb_id: uuid.UUID, doc_id: uuid.UUID, version: int, kind: str, data: bytes) -> str:
    folder = Path(get_settings().upload_dir) / str(kb_id)
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{doc_id}-v{version}.{kind}"
    path.write_bytes(data)
    return str(path)


def _remove_file(path: str | None) -> None:
    if path:
        try:
            Path(path).unlink(missing_ok=True)
        except OSError:
            pass


def upload_document(db: Session, user: User, kb_id: uuid.UUID, filename: str | None, data: bytes,
                    category: str | None) -> Document:
    kb = get_kb(db, kb_id)
    filename = _safe_filename(filename)
    kind, sha256 = _check_file(data, filename)
    existing = _duplicate(db, kb.id, sha256)
    if existing is not None:
        raise ApiError(409, "DOCUMENT_DUPLICATE",
                       f"Ce fichier existe déjà dans cette base (document {existing.id}). "
                       f"Utilisez POST /documents/{existing.id}/replace pour le remplacer.")
    doc_id = uuid.uuid4()
    path = _store_file(kb.id, doc_id, 1, kind, data)
    document = Document(id=doc_id, knowledge_base_id=kb.id, filename=filename, kind=kind, mime_type=MIME[kind],
                        size_bytes=len(data), sha256=sha256, storage_path=path,
                        category=category.strip() if category and category.strip() else None,
                        uploaded_by=user.id)
    db.add(document)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        _remove_file(path)
        raise ApiError(409, "DOCUMENT_DUPLICATE", "Ce fichier existe déjà dans cette base")
    db.refresh(document)
    return document


def get_document(db: Session, document_id: uuid.UUID) -> Document:
    document = db.get(Document, document_id)
    if document is None:
        raise ApiError(404, "DOCUMENT_NOT_FOUND", "Document introuvable")
    return document


def list_documents(db: Session, *, knowledge_base_id=None, status=None, category=None, q=None, page=1, page_size=20):
    conditions = []
    if knowledge_base_id:
        conditions.append(Document.knowledge_base_id == knowledge_base_id)
    if status:
        conditions.append(Document.status == status)
    if category:
        conditions.append(Document.category == category)
    if q:
        conditions.append(Document.filename.ilike(f"%{q.strip()}%"))
    total = db.scalar(select(func.count()).select_from(Document).where(*conditions)) or 0
    items = list(db.scalars(select(Document).where(*conditions).order_by(Document.created_at.desc(), Document.filename)
                            .limit(page_size).offset((page - 1) * page_size)))
    return items, total


def list_chunks(db: Session, document: Document, page: int, page_size: int):
    total = db.scalar(select(func.count()).select_from(DocumentChunk).where(DocumentChunk.document_id == document.id)) or 0
    items = list(db.scalars(select(DocumentChunk).where(DocumentChunk.document_id == document.id)
                            .order_by(DocumentChunk.chunk_index).limit(page_size).offset((page - 1) * page_size)))
    return items, total


def _require_not_busy(document: Document) -> None:
    if document.status in BUSY_STATUSES:
        raise ApiError(409, "DOCUMENT_BUSY", "Ce document est en cours de traitement")


def request_reindex(db: Session, document: Document) -> Document:
    _require_not_busy(document)
    if document.status == "quarantined":
        raise ApiError(409, "DOCUMENT_QUARANTINED", "Document en quarantaine : validez-le avec /approve ou remplacez-le")
    document.status = "processing"
    document.error_reason = document.error_detail = None
    document.updated_at = utcnow()
    db.commit()
    db.refresh(document)
    return document


def approve_document(db: Session, document: Document) -> Document:
    if document.status != "quarantined":
        raise ApiError(409, "DOCUMENT_NOT_QUARANTINED", "Seul un document en quarantaine peut être approuvé")
    document.quarantine_cleared = True
    document.status = "processing"
    document.error_reason = document.error_detail = None
    document.updated_at = utcnow()
    db.commit()
    db.refresh(document)
    return document


def replace_document(db: Session, document: Document, filename: str | None, data: bytes) -> Document:
    """Nouvelle version : les anciens chunks restent servis jusqu'à ce que les nouveaux soient prêts."""
    _require_not_busy(document)
    filename = _safe_filename(filename)
    kind, sha256 = _check_file(data, filename)
    if sha256 == document.sha256:
        raise ApiError(409, "DOCUMENT_UNCHANGED", "Le fichier est identique à la version actuelle")
    other = _duplicate(db, document.knowledge_base_id, sha256, ignore_id=document.id)
    if other is not None:
        raise ApiError(409, "DOCUMENT_DUPLICATE", f"Ce fichier existe déjà dans cette base (document {other.id})")
    old_path = document.storage_path
    version = document.version + 1
    document.storage_path = _store_file(document.knowledge_base_id, document.id, version, kind, data)
    document.filename, document.kind, document.mime_type = filename, kind, MIME[kind]
    document.size_bytes, document.sha256, document.version = len(data), sha256, version
    document.status, document.quarantine_cleared = "uploaded", False
    document.error_reason = document.error_detail = None
    document.updated_at = utcnow()
    db.commit()
    _remove_file(old_path)
    db.refresh(document)
    return document


def delete_document(db: Session, document: Document, indexer: Indexer) -> None:
    vector_ids = list(db.scalars(select(DocumentChunk.vector_id).where(DocumentChunk.document_id == document.id)))
    path = document.storage_path
    db.delete(document)
    db.commit()
    _remove_file(path)
    if vector_ids:
        try:
            indexer.delete(vector_ids)
        except Exception:
            pass  # les vecteurs orphelins seront purgés par une réindexation complète


def fail_stale_documents(db: Session, now: datetime | None = None) -> int:
    """Aucun document ne doit rester indéfiniment en cours de traitement (à appeler périodiquement)."""
    now = now or utcnow()
    limit = now - timedelta(minutes=get_settings().processing_timeout_minutes)
    stale = list(db.scalars(select(Document).where(Document.status.in_(BUSY_STATUSES), Document.updated_at <= limit)))
    for document in stale:
        document.status, document.error_reason = "failed", "timeout"
        document.error_detail = "Traitement interrompu : délai dépassé"
        document.updated_at = now
    db.commit()
    return len(stale)


def request_reindex_base(db: Session, kb: KnowledgeBase) -> tuple[list[Document], dict]:
    """Prépare la réindexation de tous les documents d'une base (après un changement de modèle ou de découpage).
    Les documents en cours de traitement et ceux en quarantaine sont ignorés."""
    queued, skipped = [], {"busy": 0, "quarantined": 0}
    for document in db.scalars(select(Document).where(Document.knowledge_base_id == kb.id)):
        if document.status in BUSY_STATUSES:
            skipped["busy"] += 1
        elif document.status == "quarantined":
            skipped["quarantined"] += 1
        else:
            document.status, document.error_reason, document.error_detail = "processing", None, None
            document.updated_at = utcnow()
            queued.append(document)
    db.commit()
    return queued, skipped
