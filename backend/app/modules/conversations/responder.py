"""Point d'extension : l'agent IA (module agent) fournira ici la réponse à un message client.

Tant que l'agent n'existe pas, le responder par défaut ne répond pas : les messages sont enregistrés
et la conversation fonctionne comme une messagerie classique.
"""
from dataclasses import dataclass, field
from typing import Callable

from sqlalchemy.orm import Session

from app.modules.conversations.models import Conversation, Message


@dataclass
class AssistantReply:
    content: str
    sources: list[dict] = field(default_factory=list)   # titre, page, score (citations du RAG)
    confidence: str | None = None                         # high | medium | low
    actions: list[dict] = field(default_factory=list)   # outils exécutés (ex. create_ticket)


Responder = Callable[[Session, Conversation, Message], AssistantReply | None]


def noop_responder(db: Session, conversation: Conversation, message: Message) -> AssistantReply | None:
    return None


def get_responder() -> Responder:
    """Dépendance FastAPI, remplaçable par l'agent LangGraph ou par un faux responder dans les tests."""
    return noop_responder
