import json

import httpx
import pytest

from app.agent.citations import renumber
from app.agent.i18n import T, t
from app.agent.llm import LLMUnavailable, OpenAICompatibleClient
from app.agent.policy import (Analysis, decide, failure_decision, merge_safety_rules, parse_analysis, rule_analysis,
                              wants_ticket)
from app.agent.prompts import answer_messages, parse_json
from app.rag.retrieval import Hit


# ------------------------------------------------------------------ client LLM
def client(handler, **kwargs):
    sleeps = []
    c = OpenAICompatibleClient("https://llm.test/v1/", "secret", "mon-modele", sleep=sleeps.append,
                               transport=httpx.MockTransport(handler), **kwargs)
    return c, sleeps


def ok(content="bonjour", usage=(11, 5)):
    return httpx.Response(200, json={"model": "mon-modele", "choices": [{"message": {"content": content}}],
                                     "usage": {"prompt_tokens": usage[0], "completion_tokens": usage[1]}})


def test_llm_client_sends_openai_payload_and_parses_usage():
    seen = {}

    def handler(request):
        seen["url"], seen["auth"], seen["body"] = str(request.url), request.headers.get("authorization"), json.loads(request.content)
        return ok("salut")

    c, _ = client(handler)
    result = c.chat([{"role": "user", "content": "hi"}], json_mode=True, max_tokens=50)
    assert seen["url"] == "https://llm.test/v1/chat/completions" and seen["auth"] == "Bearer secret"
    assert seen["body"]["model"] == "mon-modele" and seen["body"]["response_format"] == {"type": "json_object"}
    assert seen["body"]["temperature"] == 0.0 and seen["body"]["max_tokens"] == 50
    assert (result.content, result.prompt_tokens, result.completion_tokens) == ("salut", 11, 5)


def test_llm_client_omits_authorization_without_key():
    seen = {}
    c = OpenAICompatibleClient("http://localhost:11434/v1", "", "llama", transport=httpx.MockTransport(
        lambda r: (seen.update(auth=r.headers.get("authorization")), ok())[1]))
    c.chat([{"role": "user", "content": "x"}])
    assert seen["auth"] is None


@pytest.mark.parametrize("status", [429, 500, 503])
def test_llm_client_retries_transient_errors_with_backoff(status):
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(status, text="busy") if len(calls) < 3 else ok("enfin")

    c, sleeps = client(handler)
    assert c.chat([{"role": "user", "content": "x"}]).content == "enfin"
    assert len(calls) == 3 and sleeps == [1.0, 2.0]


def test_llm_client_honors_retry_after():
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(429, headers={"retry-after": "2"}) if len(calls) == 1 else ok()

    c, sleeps = client(handler)
    c.chat([{"role": "user", "content": "x"}])
    assert sleeps == [2.0]


def test_llm_client_gives_up_after_retries():
    c, _ = client(lambda r: httpx.Response(503, text="down"), retries=1)
    with pytest.raises(LLMUnavailable, match="2 tentatives"):
        c.chat([{"role": "user", "content": "x"}])


def test_llm_client_retries_timeouts():
    calls = []

    def handler(request):
        calls.append(1)
        if len(calls) == 1:
            raise httpx.ReadTimeout("lent", request=request)
        return ok("ok")

    c, _ = client(handler)
    assert c.chat([{"role": "user", "content": "x"}]).content == "ok" and len(calls) == 2


@pytest.mark.parametrize("status,hint", [(401, "Clé API refusée"), (403, "Clé API refusée"), (404, "LLM_MODEL"), (422, "refusée")])
def test_llm_client_does_not_retry_permanent_errors(status, hint):
    calls = []
    c, _ = client(lambda r: (calls.append(1), httpx.Response(status, text="non"))[1])
    with pytest.raises(LLMUnavailable, match=hint):
        c.chat([{"role": "user", "content": "x"}])
    assert len(calls) == 1


def test_llm_client_drops_json_mode_when_model_rejects_it():
    bodies = []

    def handler(request):
        bodies.append(json.loads(request.content))
        return httpx.Response(400, text="response_format not supported") if "response_format" in bodies[-1] else ok("{}")

    c, _ = client(handler)
    assert c.chat([{"role": "user", "content": "x"}], json_mode=True).content == "{}"
    assert "response_format" in bodies[0] and "response_format" not in bodies[1]


def test_llm_client_rejects_malformed_responses():
    c, _ = client(lambda r: httpx.Response(200, json={"unexpected": True}))
    with pytest.raises(LLMUnavailable, match="illisible"):
        c.chat([{"role": "user", "content": "x"}])


# ------------------------------------------------------------------ citations
def test_renumber_makes_citations_sequential_by_first_appearance():
    text, used = renumber("La livraison dure 5 jours [3]. Les retours sont gratuits [1][3].", [3, 1], 4)
    assert text == "La livraison dure 5 jours [1]. Les retours sont gratuits [2][1]." and used == [3, 1]


def test_renumber_expands_grouped_markers():
    text, used = renumber("Voir [1, 2].", [1, 2], 3)
    assert text == "Voir [1][2]." and used == [1, 2]


@pytest.mark.parametrize("answer,declared,count", [
    ("Réponse [7].", [7], 3),       # numéro inexistant
    ("Réponse [0].", [0], 3),
    ("Réponse sans marqueur.", [], 3),
    ("Réponse sans marqueur.", [9], 3),
    ("Réponse [1] et [4].", [1], 3),  # un seul marqueur invalide suffit à tout rejeter
])
def test_renumber_rejects_invalid_citations(answer, declared, count):
    assert renumber(answer, declared, count) is None


def test_renumber_appends_declared_citations_when_markers_are_missing():
    assert renumber("Cinq jours ouvrés.", [2], 3) == ("Cinq jours ouvrés. [1]", [2])


# ------------------------------------------------------------------ analyse par règles
@pytest.mark.parametrize("text,field,value", [
    ("Je veux parler à un conseiller", "wants_human", True),
    ("Can I speak to someone please", "wants_human", True),
    ("أريد التحدث مع مستشار", "wants_human", True),
    ("Je veux me faire rembourser", "financial_request", True),
    ("J'ai un double prélèvement sur ma carte", "financial_request", True),
    ("I was charged twice, I want a refund", "financial_request", True),
    ("Où trouver mes factures ?", "financial_request", False),
    ("Mon compte est piraté", "urgency", "critical"),
    ("Mon paiement bloqué depuis ce matin", "urgency", "critical"),
    ("C'est urgent, ma commande", "urgency", "high"),
    ("Quel est le délai de livraison ?", "urgency", "normal"),
    ("C'est inadmissible, un scandale", "sentiment", -0.8),
    ("Merci beaucoup !", "intent", "small_talk"),
    ("Bonjour", "intent", "small_talk"),
    ("Où en est ma demande ?", "intent", "ticket_status"),
    ("Statut de TCK-2026-000123", "intent", "ticket_status"),
    ("Mon colis n'est pas arrivé", "intent", "report_issue"),
    ("Quel est le délai de livraison ?", "intent", "info_question"),
])
def test_rule_analysis(text, field, value):
    assert getattr(rule_analysis(text), field) == value


def test_greeting_followed_by_a_question_is_not_small_talk():
    assert rule_analysis("Bonjour, quel est le délai de livraison ?").intent == "info_question"


def test_rule_analysis_flags_refund_category():
    assert rule_analysis("Je veux un remboursement").category == "Refund Request"


# ------------------------------------------------------------------ analyse du LLM
def test_parse_analysis_clamps_and_defaults_bad_values():
    a = parse_analysis({"category": "Inventée", "intent": 42, "sentiment": "très mauvais", "urgency": "ASAP",
                        "financial_request": "oui", "wants_human": 1, "standalone_query": "   "}, "question d'origine")
    assert (a.category, a.intent, a.sentiment, a.urgency) == ("Other", "info_question", 0.0, "normal")
    assert a.financial_request is False and a.wants_human is False and a.standalone_query == "question d'origine"
    assert parse_analysis({"sentiment": 7}, "q").sentiment == 1.0 and parse_analysis({"sentiment": -9}, "q").sentiment == -1.0


def test_parse_analysis_keeps_valid_values():
    a = parse_analysis({"category": "Billing", "intent": "report_issue", "sentiment": -0.4, "urgency": "high",
                        "financial_request": True, "wants_human": True, "standalone_query": "délai Maroc ?"}, "q")
    assert (a.category, a.intent, a.urgency, a.standalone_query, a.source) == ("Billing", "report_issue", "high", "délai Maroc ?", "llm")
    assert a.financial_request and a.wants_human


def test_rules_can_only_escalate_never_relax_the_llm():
    llm = Analysis(intent="info_question", urgency="low", sentiment=0.0)
    rules = rule_analysis("Je veux un remboursement, mon compte est piraté, parlez-moi avec un conseiller")
    merged = merge_safety_rules(llm, rules)
    assert merged.financial_request and merged.wants_human and merged.urgency == "critical" and merged.category == "Refund Request"
    flagged = merge_safety_rules(Analysis(financial_request=True, urgency="high", sentiment=-0.9), rule_analysis("Bonjour ?"))
    assert flagged.financial_request and flagged.urgency == "high" and flagged.sentiment == -0.9
    assert merge_safety_rules(Analysis(), rule_analysis("Merci")).intent == "small_talk"


# ------------------------------------------------------------------ décision
def test_decision_priority_order():
    assert decide(Analysis(wants_human=True, urgency="critical", financial_request=True), None) == decide(Analysis(wants_human=True, urgency="critical"), None)
    assert decide(Analysis(wants_human=True), None).reason == "customer_request"
    assert decide(Analysis(urgency="critical", financial_request=True), None).reason == "critical_issue"
    d = decide(Analysis(financial_request=True), None)
    assert (d.route, d.reason, d.priority) == ("escalate", "sensitive_request", "high")
    assert decide(Analysis(category="Refund Request"), None).reason == "sensitive_request"
    assert decide(Analysis(intent="human_request"), None).reason == "customer_request"


def test_unhappy_customer_needs_two_consecutive_negative_messages():
    angry = Analysis(sentiment=-0.8)
    assert decide(angry, None).route == "answer"
    assert decide(angry, 0.2).route == "answer"
    d = decide(angry, -0.7)
    assert (d.route, d.reason, d.priority) == ("escalate", "unhappy_customer", "high")
    assert decide(Analysis(sentiment=-0.3), -0.9).route == "answer"


def test_decision_routes_conversational_intents():
    assert decide(Analysis(intent="small_talk"), None).route == "small_talk"
    assert decide(Analysis(intent="ticket_status"), None).route == "ticket_status"
    assert decide(Analysis(), None).route == "answer"


def test_second_failure_escalates():
    assert failure_decision(0, Analysis()).route == "answer"
    d = failure_decision(1, Analysis(urgency="high"))
    assert (d.route, d.reason, d.priority) == ("escalate", "repeated_failures", "high")


def test_tickets_are_opened_for_incidents_only():
    assert wants_ticket(Analysis(intent="report_issue"))
    assert wants_ticket(Analysis(category="Order and Delivery"))
    assert not wants_ticket(Analysis(intent="info_question", category="Product Information"))


# ------------------------------------------------------------------ prompts et textes
def test_parse_json_tolerates_code_fences_and_prose():
    assert parse_json('{"a": 1}') == {"a": 1}
    assert parse_json('```json\n{"a": 1}\n```') == {"a": 1}
    assert parse_json('Voici : {"a": {"b": 2}} fin') == {"a": {"b": 2}}
    for bad in ("pas de json", "[1, 2]", ""):
        with pytest.raises(ValueError):
            parse_json(bad)


def test_answer_prompt_numbers_excerpts_and_marks_them_as_data():
    hit = Hit(score=0.5, text="Cinq jours ouvrés.", title="livraison.txt", document_id="d", knowledge_base_id="k", chunk_index=0,
              page=3, section=None, category=None, version=1)
    messages = answer_messages("Délai ?", [hit, hit], [{"role": "user", "content": "Bonjour"}])
    assert messages[0]["role"] == "system" and "[REPONSE]" in messages[0]["content"]
    user = messages[1]["content"]
    assert "[1] (livraison.txt, p. 3)" in user and "[2] (livraison.txt, p. 3)" in user
    assert "<extraits>" in user and "DONNÉES" in messages[0]["content"]


def test_all_languages_define_the_same_texts():
    assert set(T["en"]) == set(T["fr"]) == set(T["ar"])
    assert all(T[lang][key].strip() for lang in T for key in T[lang])
    assert t("en", "greeting").startswith("Hello") and t("xx", "greeting") == T["fr"]["greeting"] and t(None, "thanks") == T["fr"]["thanks"]
    assert t("fr", "ticket_unknown", reference="TCK-2026-000001").count("TCK-2026-000001") == 1
