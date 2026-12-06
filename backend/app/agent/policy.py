"""Politique de l'agent : analyse d'un message et décision de routage.

Les règles de sécurité (humain demandé, demande financière, urgence critique) sont déterministes : elles ne dépendent
pas du LLM et ne peuvent qu'ÉCALADER, jamais relâcher une décision. Le LLM affine l'analyse, il ne la contrôle pas."""
import re
from dataclasses import dataclass
from typing import Literal

from app.rag.embeddings import normalize_text

CATEGORIES = ["Technical Issue", "Account Problem", "Billing", "Order and Delivery", "Product Information",
              "Complaint", "Refund Request", "Other"]
INTENTS = ["info_question", "report_issue", "ticket_status", "human_request", "small_talk", "other"]
URGENCIES = ["low", "normal", "high", "critical"]
URGENCY_TO_PRIORITY = {"low": "low", "normal": "medium", "high": "high", "critical": "critical"}
ISSUE_CATEGORIES = {"Technical Issue", "Account Problem", "Order and Delivery", "Complaint"}
NEGATIVE_THRESHOLD = -0.5
TICKET_REFERENCE = re.compile(r"\bTCK-\d{4}-\d{6}\b", re.IGNORECASE)


@dataclass
class Analysis:
    category: str = "Other"
    intent: str = "info_question"
    sentiment: float = 0.0
    urgency: str = "normal"
    financial_request: bool = False
    wants_human: bool = False
    standalone_query: str = ""
    source: str = "rules"          # rules | llm | llm+rules


@dataclass
class Decision:
    route: Literal["escalate", "ticket_status", "small_talk", "answer"]
    reason: str | None = None
    priority: str | None = None


# ------------------------------------------------------------------ analyse par règles
def _has(text: str, words: tuple[str, ...]) -> bool:
    return any(w in text for w in words)


_HUMAN = ("conseiller", "conseillere", "un humain", "une personne", "quelqu'un", "agent humain", "parler a un agent",
          "human", "real person", "talk to an agent", "speak to an agent", "speak to someone", "talk to someone",
          "مستشار", "موظف", "شخص حقيقي")
_FINANCIAL = ("rembours", "refund", "reimburs", "avoir ", "annuler le paiement", "annuler ma commande et", "contester",
              "double prelevement", "prelevement", "chargeback", "dispute the charge", "charged twice", "credit note",
              "استرجاع", "استرداد")
_CRITICAL = ("fraude", "fraud", "pirate", "piratage", "hacked", "acces non autorise", "unauthorized", "unauthorised",
             "paiement bloque", "compte bloque", "payment blocked", "account locked", "account blocked", "urgence absolue")
_URGENT = ("urgent", "urgence", "immediatement", "tout de suite", "asap", "right now", "immediately", "عاجل")
_NEGATIVE = ("inadmissible", "scandale", "furieux", "honteux", "arnaque", "inacceptable", "horrible", "nul ", "decu",
             "ras le bol", "unacceptable", "outrageous", "terrible", "furious", "scam", "worst", "ridiculous", "غير مقبول")
_ISSUE = ("ne fonctionne pas", "marche pas", "probleme", "panne", "erreur", "bug", "pas arrive", "casse", "defectueux",
          "impossible de", "not working", "broken", "doesn't work", "does not work", "problem", "error", "not arrived",
          "damaged", "مشكلة", "لا يعمل")
_STATUS = ("ou en est", "statut de", "suivi de ma", "suivi de mon", "etat de ma", "etat de mon", "status of my",
           "where is my request", "mes demandes", "mon ticket", "ma demande")
_SMALL_TALK = re.compile(
    r"^(bonjour|bonsoir|salut|coucou|hello|hi|hey|merci|merci beaucoup|merci bien|ok merci|thanks|thank you|thanks a lot|"
    r"مرحبا|شكرا|السلام عليكم)[\s!.?]*$")
_THANKS = ("merci", "thanks", "thank you", "شكرا")


def is_thanks(text: str) -> bool:
    return _has(normalize_text(text), _THANKS)


def rule_analysis(text: str) -> Analysis:
    norm = " " + normalize_text(text).strip() + " "
    a = Analysis(standalone_query=text.strip())
    a.wants_human = _has(norm, _HUMAN)
    a.financial_request = _has(norm, _FINANCIAL)
    if _has(norm, _CRITICAL):
        a.urgency = "critical"
    elif _has(norm, _URGENT):
        a.urgency = "high"
    if _has(norm, _NEGATIVE):
        a.sentiment = -0.8
    if _SMALL_TALK.match(norm.strip()):
        a.intent = "small_talk"
    elif a.wants_human:
        a.intent = "human_request"
    elif TICKET_REFERENCE.search(text) or _has(norm, _STATUS):
        a.intent = "ticket_status"
    elif _has(norm, _ISSUE):
        a.intent = "report_issue"
    if a.financial_request:
        a.category = "Refund Request"
    return a


# ------------------------------------------------------------------ analyse du LLM (défensive : un LLM peut dire n'importe quoi)
def parse_analysis(raw: dict, fallback_query: str) -> Analysis:
    def pick(value, allowed, default):
        return value if isinstance(value, str) and value in allowed else default

    try:
        sentiment = max(-1.0, min(1.0, float(raw.get("sentiment", 0.0))))
    except (TypeError, ValueError):
        sentiment = 0.0
    query = raw.get("standalone_query")
    return Analysis(
        category=pick(raw.get("category"), CATEGORIES, "Other"),
        intent=pick(raw.get("intent"), INTENTS, "info_question"),
        sentiment=sentiment,
        urgency=pick(raw.get("urgency"), URGENCIES, "normal"),
        financial_request=raw.get("financial_request") is True,
        wants_human=raw.get("wants_human") is True,
        standalone_query=query.strip()[:500] if isinstance(query, str) and query.strip() else fallback_query,
        source="llm",
    )


def merge_safety_rules(llm: Analysis, rules: Analysis) -> Analysis:
    """Les règles ne peuvent qu'escalader : un drapeau de sécurité levé par l'une OU l'autre reste levé."""
    merged = Analysis(**llm.__dict__)
    merged.wants_human = llm.wants_human or rules.wants_human
    merged.financial_request = llm.financial_request or rules.financial_request
    if URGENCIES.index(rules.urgency) > URGENCIES.index(llm.urgency):
        merged.urgency = rules.urgency
    merged.sentiment = min(llm.sentiment, rules.sentiment)
    if rules.intent in ("small_talk", "ticket_status", "human_request") and llm.intent in ("info_question", "other"):
        merged.intent = rules.intent  # une référence TCK-… ou un « merci » ne se discutent pas
    if rules.financial_request:
        merged.category = "Refund Request"
    merged.source = "llm+rules"
    return merged


# ------------------------------------------------------------------ décision
def decide(a: Analysis, prior_sentiment: float | None) -> Decision:
    """Ordre de priorité : humain demandé, urgence critique, demande financière, client mécontent (2 messages), puis le reste."""
    if a.wants_human or a.intent == "human_request":
        return Decision("escalate", "customer_request", "critical" if a.urgency == "critical" else URGENCY_TO_PRIORITY[a.urgency])
    if a.urgency == "critical":
        return Decision("escalate", "critical_issue", "critical")
    if a.financial_request or a.category == "Refund Request":
        return Decision("escalate", "sensitive_request", "high")
    if a.sentiment <= NEGATIVE_THRESHOLD and prior_sentiment is not None and prior_sentiment <= NEGATIVE_THRESHOLD:
        return Decision("escalate", "unhappy_customer", "high")
    if a.intent == "small_talk":
        return Decision("small_talk")
    if a.intent == "ticket_status":
        return Decision("ticket_status")
    return Decision("answer")


def failure_decision(prior_failures: int, a: Analysis) -> Decision:
    """Réponse impossible : une première fois on s'excuse (et on ouvre un ticket pour un incident), la deuxième on escalade (BR-06)."""
    if prior_failures >= 1:
        return Decision("escalate", "repeated_failures", URGENCY_TO_PRIORITY[a.urgency])
    return Decision("answer")  # route « answer » = repli avec éventuel ticket


def wants_ticket(a: Analysis) -> bool:
    return a.intent == "report_issue" or a.category in ISSUE_CATEGORIES
