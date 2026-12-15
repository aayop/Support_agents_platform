from functools import lru_cache

from app.agent.llm import BASE_URLS, LLMClient, OpenAICompatibleClient
from app.agent.responder import AgentResponder
from app.core.config import Settings, get_settings
from app.rag.factory import get_retriever


def build_llm(settings: Settings) -> LLMClient | None:
    """Aucun modèle configuré (ou clé absente) : None, l'agent passe en mode extractif."""
    if not settings.llm_model:
        return None
    key = {"groq": settings.groq_api_key, "openai": settings.openai_api_key, "ollama": ""}[settings.llm_provider]
    if settings.llm_provider != "ollama" and not key:
        return None
    return OpenAICompatibleClient(settings.llm_base_url or BASE_URLS[settings.llm_provider], key, settings.llm_model,
                                  timeout=settings.llm_timeout_seconds)


def llm_mode(settings: Settings) -> str:
    return f"llm:{settings.llm_provider}:{settings.llm_model}" if build_llm(settings) else "extractive"


@lru_cache
def get_agent_responder() -> AgentResponder:
    settings = get_settings()
    return AgentResponder(get_retriever, build_llm(settings), top_k=settings.search_top_k)
