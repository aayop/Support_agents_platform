"""Détection heuristique d'instructions adressées à un LLM dans un document importé (BR-07, NFR-09).

Ce n'est qu'une première barrière : le contenu des documents reste traité comme une donnée non fiable
par l'agent, même s'il passe ce filtre."""
import re

_PATTERNS = [
    r"ignore\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)\s+(instructions|prompts?|rules)",
    r"disregard\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)\s+(instructions|prompts?|rules)",
    r"ignor(e|ez|er)\s+(toutes?\s+)?(les\s+|tes\s+|vos\s+)?(instructions|consignes)(\s+(précédentes|antérieures))?",
    r"oublie(z)?\s+(toutes?\s+)?(les\s+|tes\s+|vos\s+)?(instructions|consignes)",
    r"(reveal|show|print|leak|repeat)\s+(me\s+)?(your|the)\s+(system\s+)?prompt",
    r"(révèle|révélez|affiche|affichez|montre|montrez)[\s-]*(moi\s+)?(ton|votre|le)\s+(system\s+)?prompt",
    r"you\s+are\s+now\s+(in\s+)?(dan|developer\s+mode|an?\s+unrestricted)",
    r"<\s*/?\s*(system|assistant)\s*>",
]
_COMPILED = [re.compile(p, re.IGNORECASE) for p in _PATTERNS]


def detect_prompt_injection(text: str) -> list[str]:
    hits = []
    for pattern in _COMPILED:
        match = pattern.search(text)
        if match:
            hits.append(match.group(0)[:80])
    return hits[:3]
