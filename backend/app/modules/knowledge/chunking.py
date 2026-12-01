"""Stratégies de chunking (module 4). La taille est en caractères (≈ 4 caractères par token en français et en anglais)."""
from dataclasses import dataclass

from app.modules.knowledge.extraction import Segment

SEPARATORS = ["\n\n", "\n", ". ", "; ", ", ", " "]


@dataclass
class Piece:
    text: str
    page: int | None
    section: str | None


def fixed_chunks(text: str, size: int, overlap: int) -> list[str]:
    """Taille fixe avec chevauchement : simple et déterministe (baseline de comparaison)."""
    step = max(1, size - overlap)
    chunks, start = [], 0
    while start < len(text):
        piece = text[start:start + size].strip()
        if piece:
            chunks.append(piece)
        if start + size >= len(text):
            break
        start += step
    return chunks


def _split_recursive(text: str, size: int, separators: list[str]) -> list[str]:
    if len(text) <= size:
        return [text]
    for index, sep in enumerate(separators):
        if sep in text:
            parts = text.split(sep)
            pieces: list[str] = []
            for k, part in enumerate(parts):
                piece = part + (sep if k < len(parts) - 1 else "")
                pieces.extend(_split_recursive(piece, size, separators[index + 1:]) if len(piece) > size else [piece])
            return pieces
    return [text[i:i + size] for i in range(0, len(text), size)]  # dernier recours : coupe dure


def recursive_chunks(text: str, size: int, overlap: int) -> list[str]:
    """Découpe hiérarchique (paragraphes, lignes, phrases, mots) puis fusion jusqu'à la taille cible.
    Le chevauchement reprend la fin du chunk précédent, aligné sur un début de mot."""
    chunks, current = [], ""
    for piece in _split_recursive(text, size, SEPARATORS):
        if len(current) + len(piece) <= size:
            current += piece
        else:
            if current.strip():
                chunks.append(current.strip())
            current = piece
    if current.strip():
        chunks.append(current.strip())

    if overlap > 0 and len(chunks) > 1:
        overlapped = [chunks[0]]
        for previous, chunk in zip(chunks, chunks[1:]):
            tail = previous[-overlap:]
            space = tail.find(" ")
            if 0 <= space < len(tail) - 1:
                tail = tail[space + 1:]
            overlapped.append(f"{tail} {chunk}".strip())
        chunks = overlapped
    return chunks


STRATEGIES = {"fixed": fixed_chunks, "recursive": recursive_chunks}


def chunk_segments(segments: list[Segment], config: dict) -> list[Piece]:
    strategy = STRATEGIES[config.get("strategy", "recursive")]
    size, overlap = int(config.get("size", 2400)), int(config.get("overlap", 360))
    pieces: list[Piece] = []
    for segment in segments:  # un chunk ne traverse jamais une page ni une section : métadonnées fiables
        for text in strategy(segment.text, size, overlap):
            pieces.append(Piece(text=text, page=segment.page, section=segment.section))
    return pieces
