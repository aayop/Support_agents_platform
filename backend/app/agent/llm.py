"""Client LLM pour toute API compatible OpenAI (Groq, OpenAI, Ollama...). httpx uniquement, pas de SDK."""
import logging
import time
from dataclasses import dataclass
from typing import Callable, Protocol

import httpx

log = logging.getLogger(__name__)

BASE_URLS = {
    "groq": "https://api.groq.com/openai/v1",
    "openai": "https://api.openai.com/v1",
    "ollama": "http://localhost:11434/v1",
}


class LLMUnavailable(Exception):
    """Le LLM n'a pas pu répondre (réseau, quota, clé invalide...). Le message est destiné aux logs et à l'administrateur."""


@dataclass
class LLMResult:
    content: str
    prompt_tokens: int = 0
    completion_tokens: int = 0
    model: str = ""


class LLMClient(Protocol):
    model: str

    def chat(self, messages: list[dict], *, json_mode: bool = False, temperature: float = 0.0,
             max_tokens: int = 700) -> LLMResult: ...


class OpenAICompatibleClient:
    RETRYABLE = {408, 409, 425, 429, 500, 502, 503, 504}

    def __init__(self, base_url: str, api_key: str, model: str, *, timeout: float = 20.0, retries: int = 2,
                 sleep: Callable[[float], None] = time.sleep, transport: httpx.BaseTransport | None = None):
        self.base_url, self.api_key, self.model = base_url.rstrip("/"), api_key, model
        self.timeout, self.retries, self._sleep, self._transport = timeout, retries, sleep, transport

    def _post(self, payload: dict) -> httpx.Response:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        with httpx.Client(timeout=self.timeout, transport=self._transport) as client:
            return client.post(f"{self.base_url}/chat/completions", json=payload, headers=headers)

    def chat(self, messages: list[dict], *, json_mode: bool = False, temperature: float = 0.0,
             max_tokens: int = 700) -> LLMResult:
        payload: dict = {"model": self.model, "messages": messages, "temperature": temperature, "max_tokens": max_tokens}
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        last_error = "erreur inconnue"
        for attempt in range(self.retries + 1):
            try:
                response = self._post(payload)
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                last_error = f"réseau : {exc.__class__.__name__}"
            else:
                if response.status_code == 200:
                    return self._parse(response)
                body = response.text[:300]
                if response.status_code == 400 and json_mode and "response_format" in body.lower():
                    payload.pop("response_format")  # certains modèles n'acceptent pas le mode JSON : on s'en passe
                    continue
                if response.status_code in (401, 403):
                    raise LLMUnavailable(f"Clé API refusée ({response.status_code}) : vérifiez la clé et le fournisseur.")
                if response.status_code == 404:
                    raise LLMUnavailable(f"Modèle ou adresse introuvable (404) : vérifiez LLM_MODEL « {self.model} ».")
                if response.status_code not in self.RETRYABLE:
                    raise LLMUnavailable(f"Requête refusée ({response.status_code}) : {body}")
                last_error = f"HTTP {response.status_code}"
                retry_after = response.headers.get("retry-after")
                if retry_after and retry_after.replace(".", "", 1).isdigit() and attempt < self.retries:
                    self._sleep(min(float(retry_after), 5.0))
                    continue
            if attempt < self.retries:
                self._sleep(1.0 * (2 ** attempt))  # attente croissante
        raise LLMUnavailable(f"LLM indisponible après {self.retries + 1} tentatives ({last_error})")

    def _parse(self, response: httpx.Response) -> LLMResult:
        try:
            data = response.json()
            content = data["choices"][0]["message"]["content"] or ""
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise LLMUnavailable(f"Réponse du LLM illisible : {exc}") from exc
        usage = data.get("usage") or {}
        return LLMResult(content=content, prompt_tokens=int(usage.get("prompt_tokens", 0)),
                         completion_tokens=int(usage.get("completion_tokens", 0)), model=data.get("model", self.model))
