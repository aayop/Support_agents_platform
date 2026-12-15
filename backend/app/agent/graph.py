"""Graphe LangGraph de l'agent (cahier des charges 6.5, diagramme 12).

    guard ──(bloqué)──────────────────────────────────────────────► END
      └─► analyze ─► decide ─┬─► escalate ──────────────────────────► END
                             ├─► ticket_status ─────────────────────► END
                             ├─► small_talk ────────────────────────► END
                             └─► retrieve ─┬─(confiance faible)─► failure ─► END
                                           └─► generate ─┬─(ok)───────────► END
                                                         └─(refus)─► failure

Les décisions critiques (escalade, refus, fallback) sont du code déterministe ; le LLM sert à analyser le message
et à rédiger une réponse appuyée sur les extraits, que le code vérifie ensuite (citations valides) avant de l'envoyer."""
import time
from dataclasses import dataclass, field
from datetime import datetime
from typing import Callable, TypedDict

from langgraph.graph import END, START, StateGraph
from sqlalchemy.orm import Session

from app.agent import tools
from app.agent.citations import renumber
from app.agent.i18n import t
from app.agent.llm import LLMClient, LLMUnavailable
from app.agent.policy import (Analysis, Decision, TICKET_REFERENCE, decide, failure_decision, is_thanks, merge_safety_rules,
                              parse_analysis, rule_analysis, wants_ticket)
from app.agent.prompts import analysis_messages, answer_messages, parse_json
from app.core.security import utcnow
from app.modules.auth.models import Customer
from app.modules.conversations.models import Conversation, Message
from app.modules.knowledge.safety import detect_prompt_injection
from app.rag.retrieval import Retrieval, Retriever

EXCERPT_CHARS = 400


@dataclass
class Prior:
    """Mémoire des tours précédents de la conversation."""
    sentiment: float | None = None
    consecutive_failures: int = 0


@dataclass
class Reply:
    content: str
    outcome: str                       # answered | fallback | escalated | tool_action
    sources: list[dict] = field(default_factory=list)
    confidence: str | None = None
    actions: list[dict] = field(default_factory=list)


@dataclass
class AgentDeps:
    db: Session
    conversation: Conversation
    message: Message
    customer: Customer
    retriever: Callable[[], Retriever]
    llm: LLMClient | None
    history: list[dict]
    prior: Prior
    lang: str
    top_k: int = 5
    now: datetime = field(default_factory=utcnow)
    trace: list[dict] = field(default_factory=list)
    prompt_tokens: int = 0
    completion_tokens: int = 0
    extras: dict = field(default_factory=dict)

    def log(self, step: str, **data) -> None:
        self.trace.append({"step": step, "t_ms": int(time.perf_counter() * 1000) % 10_000_000, **data})

    def tool_context(self) -> tools.ToolContext:
        return tools.ToolContext(db=self.db, customer=self.customer, conversation=self.conversation,
                                 retriever=self.retriever, now=self.now, extras=self.extras)

    def call_tool(self, name: str, args: dict) -> dict:
        try:
            result = tools.execute(name, args, self.tool_context())
        except tools.ToolError as exc:
            self.log("tool", tool=name, args=args, ok=False, error=exc.code)
            raise
        self.log("tool", tool=name, args=args, ok=True, result=tools.summarize(result))
        return result

    def llm_json(self, messages: list[dict], *, max_tokens: int) -> dict:
        result = self.llm.chat(messages, json_mode=True, max_tokens=max_tokens)  # type: ignore[union-attr]
        self.prompt_tokens += result.prompt_tokens
        self.completion_tokens += result.completion_tokens
        return parse_json(result.content)


class AgentState(TypedDict, total=False):
    text: str
    blocked: bool
    analysis: Analysis
    decision: Decision
    retrieval: Retrieval | None
    reply: Reply


def _excerpt(text: str) -> str:
    text = " ".join(text.split())
    if len(text) <= EXCERPT_CHARS:
        return text
    cut = text[:EXCERPT_CHARS]
    end = max(cut.rfind(". "), cut.rfind("; "))
    return (cut[: end + 1] if end > EXCERPT_CHARS // 2 else cut[: cut.rfind(" ")]).rstrip(",;:") + "…"


def _source(hit) -> dict:
    return {"title": hit.title, "page": hit.page, "score": hit.score, "section": hit.section, "document_id": hit.document_id}


def build_graph(deps: AgentDeps):
    lang = deps.lang

    # ------------------------------------------------------------------ nœuds
    def guard(state: AgentState) -> AgentState:
        matches = detect_prompt_injection(state["text"])
        if not matches:
            return {"blocked": False}
        deps.log("guardrail", type="prompt_injection", matches=matches)
        return {"blocked": True, "analysis": Analysis(intent="blocked"), "reply": Reply(t(lang, "injection"), "fallback")}

    def analyze(state: AgentState) -> AgentState:
        text = state["text"]
        rules = rule_analysis(text)
        analysis = rules
        if deps.llm is not None:
            try:
                llm_analysis = parse_analysis(deps.llm_json(analysis_messages(deps.history, text), max_tokens=300), text)
                analysis = merge_safety_rules(llm_analysis, rules)
            except (LLMUnavailable, ValueError) as exc:  # analyse impossible : les règles déterministes suffisent
                deps.log("analysis_fallback", reason=str(exc)[:200])
        deps.extras["analysis"] = {"category": analysis.category, "intent": analysis.intent, "sentiment": analysis.sentiment,
                                   "urgency": analysis.urgency, "source": analysis.source}
        deps.log("analysis", **deps.extras["analysis"], financial=analysis.financial_request, wants_human=analysis.wants_human,
                 query=analysis.standalone_query)
        return {"analysis": analysis}

    def decide_node(state: AgentState) -> AgentState:
        decision = decide(state["analysis"], deps.prior.sentiment)
        deps.log("decision", route=decision.route, reason=decision.reason, priority=decision.priority)
        return {"decision": decision}

    def _escalate(state: AgentState, decision: Decision) -> AgentState:
        analysis, text = state["analysis"], state["text"]
        summary = (f"Le client a écrit : « {text[:300]} ». Catégorie {analysis.category}, intention {analysis.intent}, "
                   f"urgence {analysis.urgency}. Raison de l'escalade : {decision.reason}.")
        deps.extras["actions"] = deps.extras.get("actions", [])
        deps.call_tool("escalate_to_human", {"reason": decision.reason, "priority": decision.priority, "summary": summary})
        content = t(lang, f"escalate_{decision.reason}") + t(lang, "escalate_suffix")
        action = {"tool": "escalate_to_human", "reason": decision.reason}
        return {"reply": Reply(content, "escalated", actions=deps.extras["actions"] + [action])}

    def escalate(state: AgentState) -> AgentState:
        return _escalate(state, state["decision"])

    def ticket_status(state: AgentState) -> AgentState:
        match = TICKET_REFERENCE.search(state["text"])
        if match:
            reference = match.group(0).upper()
            try:
                ticket = deps.call_tool("get_ticket_status", {"reference": reference})
            except tools.ToolError:
                return {"reply": Reply(t(lang, "ticket_unknown", reference=reference), "tool_action")}
            content = t(lang, "ticket_status", reference=ticket["reference"], subject=ticket["subject"],
                        status=t(lang, f"status_{ticket['status']}"), priority=t(lang, f"priority_{ticket['priority']}"))
            if ticket["status"] in ("resolved", "closed") and ticket["resolution_note"]:
                content += t(lang, "ticket_resolution", note=ticket["resolution_note"])
            return {"reply": Reply(content, "tool_action", actions=[{"tool": "get_ticket_status", "reference": reference}])}
        listing = deps.call_tool("get_ticket_history", {"limit": 3})["tickets"]
        if not listing:
            return {"reply": Reply(t(lang, "ticket_none"), "tool_action")}
        lines = [f"- {x['reference']} : {x['subject']} — {t(lang, 'status_' + x['status'])}" for x in listing]
        return {"reply": Reply(t(lang, "ticket_list") + "\n" + "\n".join(lines), "tool_action",
                               actions=[{"tool": "get_ticket_history"}])}

    def small_talk(state: AgentState) -> AgentState:
        return {"reply": Reply(t(lang, "thanks" if is_thanks(state["text"]) else "greeting"), "answered")}

    def retrieve(state: AgentState) -> AgentState:
        analysis = state["analysis"]
        query = analysis.standalone_query or state["text"]
        result = deps.call_tool("search_knowledge_base", {"query": query, "top_k": deps.top_k})
        retrieval: Retrieval = result["retrieval"]
        deps.extras["rag_results"] = [{"title": h.title, "page": h.page, "score": h.score} for h in retrieval.hits[:3]]
        return {"retrieval": retrieval}

    def generate(state: AgentState) -> AgentState:
        retrieval, analysis = state["retrieval"], state["analysis"]
        assert retrieval is not None
        if deps.llm is None:  # mode extractif : on cite le meilleur passage tel quel, sans rien inventer
            content, used = f"{_excerpt(retrieval.hits[0].text)} [1]", [1]
        else:
            question = analysis.standalone_query or state["text"]
            try:
                data = deps.llm_json(answer_messages(question, retrieval.hits, deps.history), max_tokens=600)
            except ValueError:
                deps.log("answer_rejected", reason="json_invalide")
                return {}
            if data.get("answerable") is not True:
                deps.log("answer_rejected", reason="llm_ne_peut_pas_repondre")
                return {}
            declared = [n for n in data.get("citations", []) if isinstance(n, int)] if isinstance(data.get("citations"), list) else []
            checked = renumber(str(data.get("answer", "")), declared, len(retrieval.hits))
            if checked is None:
                deps.log("answer_rejected", reason="citations_invalides")  # garde-fou anti-hallucination (BR-03)
                return {}
            content, used = checked
        if retrieval.confidence == "medium":
            content += "\n\n" + t(lang, "partial")
        sources = [_source(retrieval.hits[n - 1]) for n in used]
        deps.log("answer", sources=len(sources), confidence=retrieval.confidence)
        return {"reply": Reply(content, "answered", sources=sources, confidence=retrieval.confidence)}

    def failure(state: AgentState) -> AgentState:
        analysis = state["analysis"]
        decision = failure_decision(deps.prior.consecutive_failures, analysis)
        deps.log("failure", prior_failures=deps.prior.consecutive_failures, escalate=decision.route == "escalate")
        if decision.route == "escalate":
            return _escalate(state, decision)
        actions: list[dict] = []
        content = t(lang, "fallback")
        if wants_ticket(analysis):
            try:
                ticket = deps.call_tool("create_ticket", {
                    "subject": state["text"].strip()[:120] or "Demande client", "description": state["text"][:1500],
                    "category": analysis.category, "priority_suggested": {"low": "low", "normal": "medium", "high": "high",
                                                                          "critical": "high"}[analysis.urgency]})
                content = t(lang, "fallback_ticket", reference=ticket["reference"])
                actions.append({"tool": "create_ticket", "reference": ticket["reference"], "created": ticket["created"]})
            except tools.ToolError:
                pass  # pas de ticket : le client reçoit quand même le message de repli et peut demander un conseiller
        return {"reply": Reply(content, "fallback", confidence="low", actions=actions)}

    # ------------------------------------------------------------------ routage
    graph = StateGraph(AgentState)
    for name, node in [("guard", guard), ("analyze", analyze), ("decide", decide_node), ("escalate", escalate),
                       ("ticket_status", ticket_status), ("small_talk", small_talk), ("retrieve", retrieve),
                       ("generate", generate), ("failure", failure)]:
        graph.add_node(name, node)
    graph.add_edge(START, "guard")
    graph.add_conditional_edges("guard", lambda s: END if s["blocked"] else "analyze", {END: END, "analyze": "analyze"})
    graph.add_edge("analyze", "decide")
    routes = {"escalate": "escalate", "ticket_status": "ticket_status", "small_talk": "small_talk", "answer": "retrieve"}
    graph.add_conditional_edges("decide", lambda s: routes[s["decision"].route], set(routes.values()))
    for terminal in ("escalate", "ticket_status", "small_talk", "failure"):
        graph.add_edge(terminal, END)
    graph.add_conditional_edges("retrieve", lambda s: "failure" if s["retrieval"].confidence == "low" else "generate",
                                {"failure": "failure", "generate": "generate"})
    graph.add_conditional_edges("generate", lambda s: END if s.get("reply") else "failure", {END: END, "failure": "failure"})
    return graph.compile()
