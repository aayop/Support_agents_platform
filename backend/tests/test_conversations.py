import uuid

import pytest

from app.main import app
from app.modules.auth.service import create_user
from app.modules.conversations.models import Message
from app.modules.conversations.responder import AssistantReply, get_responder

PASSWORD = "Motdepasse123"


def make_user(db, email, role, **kwargs):
    return create_user(db, email=email, password=PASSWORD, role_name=role, full_name=email.split("@")[0], **kwargs)


def auth(client, email):
    token = client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD}).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def world(client, db_session):
    users = {
        "alice": make_user(db_session, "alice@example.com", "customer"),
        "bob": make_user(db_session, "bob@example.com", "customer"),
        "agent1": make_user(db_session, "agent1@example.com", "support_agent"),
        "agent2": make_user(db_session, "agent2@example.com", "support_agent"),
        "admin": make_user(db_session, "admin@example.com", "admin"),
    }
    return users, {name: auth(client, u.email) for name, u in users.items()}


class FakeAI:
    """Faux agent IA : compte les appels et peut échouer sur demande."""

    def __init__(self):
        self.calls = 0
        self.fail = False

    def __call__(self, db, conversation, message):
        self.calls += 1
        if self.fail:
            raise TimeoutError("LLM timeout")
        return AssistantReply(content=f"Réponse à : {message.content}",
                              sources=[{"title": "Politique de livraison", "page": 3, "score": 0.82}],
                              confidence="high", actions=[{"tool": "create_ticket"}])


@pytest.fixture()
def ai(client):
    fake = FakeAI()
    app.dependency_overrides[get_responder] = lambda: fake
    return fake


def new_conv(client, headers, **body):
    return client.post("/api/v1/conversations", headers=headers, json=body).json()["id"]


def send(client, headers, cid, content="Bonjour", **extra):
    return client.post(f"/api/v1/conversations/{cid}/messages", headers=headers, json={"content": content, **extra})


# ---------- FR-010 conversations ----------
def test_requires_authentication(client):
    assert client.get("/api/v1/conversations").status_code == 401


def test_customer_creates_and_lists_own_conversations(client, world):
    _, h = world
    r = client.post("/api/v1/conversations", headers=h["alice"], json={"title": "Ma commande"})
    assert r.status_code == 201 and r.json()["status"] == "active" and r.json()["title"] == "Ma commande"
    assert client.post("/api/v1/conversations", headers=h["alice"]).status_code == 201  # corps optionnel
    assert client.get("/api/v1/conversations", headers=h["alice"]).json()["total"] == 2
    assert client.get("/api/v1/conversations", headers=h["bob"]).json()["total"] == 0


def test_only_customers_can_create_conversations(client, world):
    _, h = world
    assert client.post("/api/v1/conversations", headers=h["agent1"]).status_code == 403
    assert client.post("/api/v1/conversations", headers=h["admin"]).status_code == 403


def test_conversation_is_private_to_its_owner(client, world):
    _, h = world
    cid = new_conv(client, h["alice"])
    assert client.get(f"/api/v1/conversations/{cid}", headers=h["bob"]).status_code == 404
    assert send(client, h["bob"], cid).status_code == 404
    assert client.get(f"/api/v1/conversations/{cid}", headers=h["admin"]).status_code == 200


def test_open_conversation_limit(client, world):
    _, h = world
    for _ in range(50):
        assert client.post("/api/v1/conversations", headers=h["alice"]).status_code == 201
    r = client.post("/api/v1/conversations", headers=h["alice"])
    assert r.status_code == 409 and r.json()["error"]["code"] == "CONVERSATION_LIMIT_REACHED"
    assert client.post("/api/v1/conversations", headers=h["bob"]).status_code == 201


def test_archive_frees_a_slot_and_blocks_messages(client, world):
    _, h = world
    cid = new_conv(client, h["alice"])
    r = client.post(f"/api/v1/conversations/{cid}/archive", headers=h["alice"])
    assert r.status_code == 200 and r.json()["status"] == "archived"
    blocked = send(client, h["alice"], cid)
    assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "CONVERSATION_CLOSED"
    assert client.get("/api/v1/conversations", headers=h["alice"], params={"status": "archived"}).json()["total"] == 1


# ---------- FR-011 messages ----------
def test_message_without_ai_is_stored(client, world):
    _, h = world
    cid = new_conv(client, h["alice"])
    r = send(client, h["alice"], cid, "Où est ma commande ?")
    assert r.status_code == 201
    body = r.json()
    assert body["user_message"]["sender_type"] == "customer" and body["ai_message"] is None
    detail = client.get(f"/api/v1/conversations/{cid}", headers=h["alice"]).json()
    assert detail["title"] == "Où est ma commande ?"  # titre automatique
    assert [m["content"] for m in detail["messages"]] == ["Où est ma commande ?"]


def test_ai_reply_carries_sources_and_confidence(client, world, ai):
    _, h = world
    cid = new_conv(client, h["alice"])
    body = send(client, h["alice"], cid, "Délai de livraison ?").json()
    reply = body["ai_message"]
    assert reply["sender_type"] == "ai" and reply["content"] == "Réponse à : Délai de livraison ?"
    assert reply["sources"][0]["title"] == "Politique de livraison" and reply["confidence"] == "high"
    assert reply["actions"] == [{"tool": "create_ticket"}]
    messages = client.get(f"/api/v1/conversations/{cid}", headers=h["alice"]).json()["messages"]
    assert [m["sender_type"] for m in messages] == ["customer", "ai"]


@pytest.mark.parametrize("content", ["", "   \n  ", "x" * 4001])
def test_invalid_message_content_is_422(client, world, content):
    _, h = world
    cid = new_conv(client, h["alice"])
    assert send(client, h["alice"], cid, content).status_code == 422


def test_message_limit_boundary_is_accepted(client, world):
    _, h = world
    cid = new_conv(client, h["alice"])
    assert send(client, h["alice"], cid, "x" * 4000).status_code == 201


def test_idempotent_retry_creates_no_duplicate(client, world, ai, db_session):
    _, h = world
    cid = new_conv(client, h["alice"])
    key = str(uuid.uuid4())
    first = send(client, h["alice"], cid, "Question", client_message_id=key)
    second = send(client, h["alice"], cid, "Question", client_message_id=key)
    assert first.status_code == 201 and second.status_code == 200
    assert first.json()["user_message"]["id"] == second.json()["user_message"]["id"]
    assert first.json()["ai_message"]["id"] == second.json()["ai_message"]["id"]
    assert db_session.query(Message).filter_by(sender_type="customer").count() == 1
    assert ai.calls == 1  # l'IA n'est pas rappelée pour un rejeu déjà traité


def test_retry_after_ai_failure_keeps_message_and_completes(client, world, ai, db_session):
    _, h = world
    cid = new_conv(client, h["alice"])
    key = str(uuid.uuid4())
    ai.fail = True
    failed = send(client, h["alice"], cid, "Question", client_message_id=key)
    assert failed.status_code == 503 and failed.json()["error"]["code"] == "AI_UNAVAILABLE"
    assert db_session.query(Message).filter_by(sender_type="customer").count() == 1  # message non perdu

    ai.fail = False
    retry = send(client, h["alice"], cid, "Question", client_message_id=key)
    assert retry.status_code == 200 and retry.json()["ai_message"]["sender_type"] == "ai"
    assert db_session.query(Message).filter_by(sender_type="customer").count() == 1


def test_messages_are_paginated_in_order(client, world):
    _, h = world
    cid = new_conv(client, h["alice"])
    for i in range(5):
        send(client, h["alice"], cid, f"Message {i}")
    page = client.get(f"/api/v1/conversations/{cid}", headers=h["alice"], params={"page": 2, "page_size": 2}).json()
    assert page["total_messages"] == 5
    assert [m["content"] for m in page["messages"]] == ["Message 2", "Message 3"]


# ---------- escalade (FR-016, FR-070) ----------
def test_customer_escalates_and_ai_stops_answering(client, world, ai):
    _, h = world
    cid = new_conv(client, h["alice"])
    r = client.post(f"/api/v1/conversations/{cid}/escalate", headers=h["alice"])
    assert r.status_code == 202
    assert r.json()["status"] == "escalated" and r.json()["escalation_reason"] == "customer_request"

    detail = client.get(f"/api/v1/conversations/{cid}", headers=h["alice"]).json()
    assert detail["messages"][-1]["sender_type"] == "system"

    calls_before = ai.calls
    body = send(client, h["alice"], cid, "Quelqu'un est là ?").json()
    assert body["ai_message"] is None and body["conversation_status"] == "escalated"
    assert ai.calls == calls_before  # l'IA ne répond plus une fois la conversation escaladée


def test_cannot_escalate_twice_and_customer_cannot_pick_other_reason(client, world):
    _, h = world
    cid = new_conv(client, h["alice"])
    forbidden = client.post(f"/api/v1/conversations/{cid}/escalate", headers=h["alice"], json={"reason": "critical_issue"})
    assert forbidden.status_code == 403
    assert client.post(f"/api/v1/conversations/{cid}/escalate", headers=h["alice"]).status_code == 202
    again = client.post(f"/api/v1/conversations/{cid}/escalate", headers=h["alice"])
    assert again.status_code == 409 and again.json()["error"]["code"] == "CONVERSATION_ALREADY_ESCALATED"


def test_admin_can_escalate_with_reason(client, world):
    _, h = world
    cid = new_conv(client, h["alice"])
    r = client.post(f"/api/v1/conversations/{cid}/escalate", headers=h["admin"], json={"reason": "low_confidence"})
    assert r.status_code == 202 and r.json()["escalation_reason"] == "low_confidence"
    invalid = client.post(f"/api/v1/conversations/{cid}/escalate", headers=h["admin"], json={"reason": "au_hasard"})
    assert invalid.status_code == 422


# ---------- prise de contrôle par un agent (FR-071) ----------
def test_agent_queue_visibility_and_takeover(client, world):
    users, h = world
    active = new_conv(client, h["alice"])
    escalated = new_conv(client, h["alice"])
    client.post(f"/api/v1/conversations/{escalated}/escalate", headers=h["alice"])

    assert client.get(f"/api/v1/conversations/{active}", headers=h["agent1"]).status_code == 404  # non escaladée
    queue = client.get("/api/v1/conversations", headers=h["agent1"]).json()
    assert [c["id"] for c in queue["items"]] == [escalated]

    r = client.post(f"/api/v1/conversations/{escalated}/takeover", headers=h["agent1"])
    assert r.status_code == 200 and r.json()["assigned_agent_id"] == str(users["agent1"].agent.id)
    # idempotent pour le même agent, interdit et invisible pour l'autre
    assert client.post(f"/api/v1/conversations/{escalated}/takeover", headers=h["agent1"]).status_code == 200
    assert client.post(f"/api/v1/conversations/{escalated}/takeover", headers=h["agent2"]).status_code == 404
    assert client.get("/api/v1/conversations", headers=h["agent2"]).json()["total"] == 0


def test_takeover_rules(client, world):
    _, h = world
    cid = new_conv(client, h["alice"])
    not_escalated = client.post(f"/api/v1/conversations/{cid}/takeover", headers=h["agent1"])
    assert not_escalated.status_code == 404  # active : hors file de l'agent
    client.post(f"/api/v1/conversations/{cid}/escalate", headers=h["alice"])
    assert client.post(f"/api/v1/conversations/{cid}/takeover", headers=h["alice"]).status_code == 403
    assert client.post(f"/api/v1/conversations/{cid}/takeover", headers=h["admin"]).status_code == 403


def test_agent_replies_only_after_takeover(client, world):
    users, h = world
    cid = new_conv(client, h["alice"])
    client.post(f"/api/v1/conversations/{cid}/escalate", headers=h["alice"])

    early = send(client, h["agent1"], cid, "Bonjour, je regarde")
    assert early.status_code == 403 and early.json()["error"]["code"] == "NOT_IN_CONTROL"

    client.post(f"/api/v1/conversations/{cid}/takeover", headers=h["agent1"])
    ok = send(client, h["agent1"], cid, "Bonjour, je regarde votre dossier")
    assert ok.status_code == 201 and ok.json()["user_message"]["sender_type"] == "agent"

    messages = client.get(f"/api/v1/conversations/{cid}", headers=h["alice"]).json()["messages"]
    assert [m["sender_type"] for m in messages] == ["system", "system", "agent"]


def test_agent_cannot_message_non_escalated_conversation(client, world):
    _, h = world
    cid = new_conv(client, h["alice"])
    r = send(client, h["admin"], cid, "Message admin")
    assert r.status_code == 409 and r.json()["error"]["code"] == "CONVERSATION_NOT_ESCALATED"


def test_release_returns_conversation_to_ai(client, world, ai):
    _, h = world
    cid = new_conv(client, h["alice"])
    client.post(f"/api/v1/conversations/{cid}/escalate", headers=h["alice"])
    client.post(f"/api/v1/conversations/{cid}/takeover", headers=h["agent1"])

    r = client.post(f"/api/v1/conversations/{cid}/release", headers=h["agent1"])
    assert r.status_code == 200 and r.json()["status"] == "active" and r.json()["assigned_agent_id"] is None
    assert client.post(f"/api/v1/conversations/{cid}/release", headers=h["agent1"]).status_code in (404, 409)

    body = send(client, h["alice"], cid, "Merci, une autre question").json()
    assert body["ai_message"] is not None  # l'IA répond de nouveau


def test_customer_cannot_archive_escalated_conversation(client, world):
    _, h = world
    cid = new_conv(client, h["alice"])
    client.post(f"/api/v1/conversations/{cid}/escalate", headers=h["alice"])
    r = client.post(f"/api/v1/conversations/{cid}/archive", headers=h["alice"])
    assert r.status_code == 409 and r.json()["error"]["code"] == "CONVERSATION_ESCALATED"


# ---------- lien avec les tickets ----------
def test_ticket_can_reference_own_conversation_only(client, world):
    _, h = world
    cid = new_conv(client, h["alice"])
    payload = {"subject": "Problème de livraison", "description": "Colis perdu", "category_id": 4}
    ok = client.post("/api/v1/tickets", headers=h["alice"], json={**payload, "conversation_id": cid})
    assert ok.status_code == 201 and ok.json()["conversation_id"] == cid
    other = client.post("/api/v1/tickets", headers=h["bob"], json={**payload, "conversation_id": cid})
    assert other.status_code == 422 and other.json()["error"]["code"] == "CONVERSATION_NOT_FOUND"
    unknown = client.post("/api/v1/tickets", headers=h["alice"],
                          json={**payload, "subject": "Autre sujet", "conversation_id": str(uuid.uuid4())})
    assert unknown.status_code == 422
