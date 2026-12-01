from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: Literal["dev", "test", "prod"] = "dev"

    # Base relationnelle : SQLite sans Docker, PostgreSQL avec Docker
    database_url: str = "sqlite:///./data/app.db"

    # Base vectorielle : "local" (fichiers) ou "server" (Qdrant)
    vector_backend: Literal["local", "server"] = "local"
    qdrant_path: str = "./data/qdrant"
    qdrant_url: str = "http://localhost:6333"

    # Documents
    upload_dir: str = "./data/uploads"
    max_upload_mb: float = 20
    min_text_chars: int = 50
    processing_timeout_minutes: int = 10

    # Securite
    jwt_secret: str = "change-me"
    access_token_minutes: int = 15
    refresh_token_days: int = 7

    # LLM et embeddings
    llm_provider: Literal["groq", "openai"] = "groq"
    llm_model: str = ""
    groq_api_key: str = ""
    openai_api_key: str = ""
    embedding_model: str = "intfloat/multilingual-e5-small"
    reranker_enabled: bool = False


@lru_cache
def get_settings() -> Settings:
    return Settings()
