"""Pipeline de traitement d'un document : extraction, nettoyage, chunking, indexation, métadonnées (FR-020 à FR-023)."""
import logging
import time
import uuid
from pathlib import Path

from sqlalchemy import delete, select

from app.core.config import get_settings
from app.core.security import utcnow
from app.modules.knowledge.chunking import chunk_segments
from app.modules.knowledge.cleaning import clean_segments
from app.modules.knowledge.extraction import ExtractionError, extract
from app.modules.knowledge.indexer import ChunkData, Indexer
from app.modules.knowledge.models import Document, DocumentChunk
from app.modules.knowledge.safety import detect_prompt_injection

log = logging.getLogger(__name__)
INDEX_ATTEMPTS = 3
INDEX_BACKOFF_SECONDS = 1.0


class IndexingError(Exception):
    pass


def _index_with_retry(indexer: Indexer, sleep, **kwargs) -> None:
    last: Exception | None = None
    for attempt in range(INDEX_ATTEMPTS):
        try:
            indexer.index(**kwargs)
            return
        except Exception as exc:  # panne réseau, API d'embeddings indisponible...
            last = exc
            if attempt < INDEX_ATTEMPTS - 1:
                sleep(INDEX_BACKOFF_SECONDS * (2 ** attempt))  # backoff exponentiel
    raise IndexingError(f"Indexation échouée après {INDEX_ATTEMPTS} tentatives : {last}")


def _set_status(db, document_id: uuid.UUID, status: str, reason: str | None = None, detail: str | None = None) -> None:
    document = db.get(Document, document_id)
    document.status = status
    document.error_reason = reason
    document.error_detail = detail[:1000] if detail else None
    document.updated_at = utcnow()
    db.commit()


def process_document(factory, indexer: Indexer, document_id: uuid.UUID, sleep=time.sleep) -> None:
    settings = get_settings()
    with factory() as db:
        document = db.get(Document, document_id)
        if document is None:
            return
        chunking = dict(document.knowledge_base.chunking)
        context = dict(document_id=document.id, knowledge_base_id=document.knowledge_base_id,
                       version=document.version, language=document.knowledge_base.language, category=document.category,
                       title=document.filename)
        storage_path, kind, cleared = document.storage_path, document.kind, document.quarantine_cleared
        _set_status(db, document_id, "processing")
        old_vector_ids: list[uuid.UUID] = []
        try:
            data = Path(storage_path).read_bytes()
            segments = clean_segments(extract(data, kind))
            if sum(len(s.text) for s in segments) < settings.min_text_chars:
                _set_status(db, document_id, "failed", "no_text",
                            "Aucun texte exploitable (document vide ou scanné ; l'OCR n'est pas encore pris en charge)")
                return
            if not cleared:
                hits = detect_prompt_injection("\n".join(s.text for s in segments))
                if hits:
                    _set_status(db, document_id, "quarantined", "quarantined",
                                "Instructions suspectes détectées : " + " | ".join(hits))
                    return
            pieces = chunk_segments(segments, chunking)
            _set_status(db, document_id, "indexing")
            new_chunks = [ChunkData(vector_id=uuid.uuid4(), index=i, text=p.text, page=p.page, section=p.section)
                          for i, p in enumerate(pieces)]
            # Nouveaux vecteurs d'abord, suppression des anciens ensuite : jamais de fenêtre sans contenu.
            _index_with_retry(indexer, sleep, chunks=new_chunks, **context)
            old_vector_ids = list(db.scalars(select(DocumentChunk.vector_id).where(DocumentChunk.document_id == document_id)))
            db.execute(delete(DocumentChunk).where(DocumentChunk.document_id == document_id))
            db.add_all(DocumentChunk(document_id=document_id, chunk_index=c.index, vector_id=c.vector_id, page=c.page,
                                     section=c.section, content=c.text, char_count=len(c.text)) for c in new_chunks)
            document = db.get(Document, document_id)
            document.chunk_count = len(new_chunks)
            document.status, document.error_reason, document.error_detail = "indexed", None, None
            document.updated_at = utcnow()
            db.commit()
        except ExtractionError as exc:
            db.rollback()
            _set_status(db, document_id, "failed", exc.code, str(exc))
            return
        except IndexingError as exc:
            db.rollback()
            _set_status(db, document_id, "failed", "indexing_failed", str(exc))
            return
        except Exception as exc:  # filet de sécurité : un document ne reste jamais bloqué en « processing »
            db.rollback()
            log.exception("Échec du traitement du document %s", document_id)
            _set_status(db, document_id, "failed", "processing_error", repr(exc))
            return

    if old_vector_ids:
        try:
            indexer.delete(old_vector_ids)
        except Exception:
            log.warning("Suppression des anciens vecteurs impossible pour %s", document_id)
