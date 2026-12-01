"""Nettoyage et normalisation du texte extrait (étape 3 du pipeline)."""
import math
import re
import unicodedata

from app.modules.knowledge.extraction import Segment

_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def clean_text(text: str) -> str:
    text = unicodedata.normalize("NFC", text)
    text = _CONTROL.sub("", text)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"(\w)-\n([a-zà-ÿ])", r"\1\2", text)   # césure en fin de ligne
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r" ?\n ?", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _normalize_line(line: str) -> str:
    """Clé de comparaison d'une ligne. Les chiffres ne sont neutralisés que pour les lignes de type numéro de page
    (« Page 3 », « 3 / 10 », « ACME - page 3 »), sinon deux lignes de contenu proches seraient confondues."""
    key = line.strip().lower()
    if (re.search(r"\bpage\s*\d+(\s*(/|sur|of)\s*\d+)?\s*$", key)
            or re.fullmatch(r"[\W\d]*|\d+\s*(sur|of)\s*\d+", key)):
        key = re.sub(r"\d+", "#", key)
    return key


def remove_repeated_lines(segments: list[Segment]) -> list[Segment]:
    """Supprime en-têtes et pieds de page : lignes courtes présentes sur au moins la moitié des pages (3 pages minimum)."""
    pages = [s for s in segments if s.page is not None]
    if len(pages) < 3:
        return segments
    threshold = max(3, math.ceil(len(pages) * 0.5))
    seen: dict[str, int] = {}
    for segment in pages:
        for key in {_normalize_line(l) for l in segment.text.split("\n") if l.strip() and len(l.strip()) <= 80}:
            seen[key] = seen.get(key, 0) + 1
    repeated = {key for key, count in seen.items() if count >= threshold}
    result = []
    for segment in segments:
        if segment.page is None:
            result.append(segment)
            continue
        kept = [l for l in segment.text.split("\n") if _normalize_line(l) not in repeated]
        result.append(Segment(text="\n".join(kept), page=segment.page, section=segment.section))
    return result


def clean_segments(segments: list[Segment]) -> list[Segment]:
    cleaned = []
    for segment in remove_repeated_lines(segments):
        text = clean_text(segment.text)
        if text:
            cleaned.append(Segment(text=text, page=segment.page, section=segment.section))
    return cleaned
