"""Détection du type réel d'un fichier et extraction du texte (PDF, DOCX, TXT)."""
import io
import zipfile
from dataclasses import dataclass


class ExtractionError(Exception):
    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


@dataclass
class Segment:
    text: str
    page: int | None = None
    section: str | None = None


MIME = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "txt": "text/plain",
}


def detect_kind(data: bytes, filename: str) -> str | None:
    """Type réel d'après le contenu (pas l'extension). None si non supporté."""
    if data.startswith(b"%PDF-"):
        return "pdf"
    if data[:4] == b"PK\x03\x04":
        if filename.lower().endswith(".docx"):
            return "docx"  # un DOCX corrompu sera signalé à l'extraction (statut failed)
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as zf:
                return "docx" if "word/document.xml" in zf.namelist() else None
        except zipfile.BadZipFile:
            return None
    sample = data[:4096]
    if b"\x00" in sample:
        return None
    printable = sum(1 for b in sample if b in (9, 10, 13) or 32 <= b < 127 or b >= 128)
    if sample and printable / len(sample) < 0.95:
        return None
    return "txt"


def _decode_text(data: bytes) -> str:
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1")


def _extract_pdf(data: bytes) -> list[Segment]:
    from pypdf import PdfReader

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise ExtractionError("encrypted", "PDF protégé par mot de passe")
        return [Segment(text=page.extract_text() or "", page=number)
                for number, page in enumerate(reader.pages, start=1)]
    except ExtractionError:
        raise
    except Exception as exc:
        raise ExtractionError("corrupted", f"PDF illisible : {exc}") from exc


def _extract_docx(data: bytes) -> list[Segment]:
    from docx import Document
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    try:
        document = Document(io.BytesIO(data))
        segments: list[Segment] = []
        section: str | None = None
        buffer: list[str] = []

        def flush():
            if buffer:
                segments.append(Segment(text="\n".join(buffer), section=section))
                buffer.clear()

        for child in document.element.body.iterchildren():
            if child.tag.endswith("}p"):
                paragraph = Paragraph(child, document)
                text = paragraph.text.strip()
                style = (paragraph.style.name or "") if paragraph.style is not None else ""
                if text and style.lower().startswith(("heading", "titre")):
                    flush()
                    section = text[:200]
                    buffer.append(text)
                elif text:
                    buffer.append(text)
            elif child.tag.endswith("}tbl"):
                table = Table(child, document)
                for row in table.rows:
                    cells = [c.text.strip() for c in row.cells]
                    if any(cells):
                        buffer.append(" | ".join(cells))
        flush()
        return segments
    except Exception as exc:
        raise ExtractionError("corrupted", f"DOCX illisible : {exc}") from exc


def extract(data: bytes, kind: str) -> list[Segment]:
    if kind == "pdf":
        return _extract_pdf(data)
    if kind == "docx":
        return _extract_docx(data)
    if kind == "txt":
        return [Segment(text=_decode_text(data))]
    raise ExtractionError("unsupported", f"Type non supporté : {kind}")
