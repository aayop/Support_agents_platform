import re
from datetime import timedelta

import pytest

from app.core.security import utcnow
from app.modules.auth.models import SupportAgent
from app.modules.auth.service import create_user
from app.modules.tickets.models import Ticket
from app.modules.tickets.service import run_automatic_transitions

PASSWORD = "Motdepasse123"


def make_user(db, email, role, **kwargs):
    return create_user(db, email=email, password=PASSWORD, role_name=role, full_name=email.split("@")[0], **kwargs)


def auth(client, email):
    token = client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD}).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def world(client, db_session):
    """Deux clients, deux agents, un admin, déjà connectés."""
    users = {
        "alice": make_user(db_session, "alice@example.com", "customer"),
        "bob": make_user(db_session, "bob@example.com", "customer"),
        "agent1": make_user(db_session, "agent1@example.com", "support_agent"),
        "agent2": make_user(db_session, "agent2@example.com", "support_agent"),
        "admin": make_user(db_session, "admin@example.com", "admin"),
    }
    headers = {name: auth(client, u.email) for name, u in users.items()}
    return users, headers


def new_ticket(client, headers, subject="Imprimante en panne", category_id=1, **extra):
    return client.post("/api/v1/tickets", headers=headers,
                       json={"subject": subject, "description": "Description du problème", "category_id": category_id, **extra})


def to_in_progress(client, headers, ticket_id):
    return client.patch(f"/api/v1/tickets/{ticket_id}", headers=headers, json={"status": "in_progress"})


# ---------- catégories ----------
def test_categories_listed_and_admin_only_creation(client, world):
    _, h = world
    r = client.get("/api/v1/ticket-categories", headers=h["alice"])
    assert r.status_code == 200
    names = {c["name"] for c in r.json()}
    assert {"Technical Issue", "Billing", "Refund Request", "Other"} <= names
    assert client.post("/api/v1/ticket-categories", headers=h["alice"], json={"name": "Nouvelle"}).status_code == 403
    assert client.post("/api/v1/ticket-categories", headers=h["admin"], json={"name": "Nouvelle"}).status_code == 201
    assert client.post("/api/v1/ticket-categories", headers=h["admin"], json={"name": "Nouvelle"}).status_code == 409


def test_tickets_require_authentication(client):
    assert client.get("/api/v1/tickets").status_code == 401


# ---------- FR-060 création ----------
def test_customer_creates_ticket(client, world):
    _, h = world
    r = new_ticket(client, h["alice"])
    assert r.status_code == 201
    body = r.json()
    assert re.fullmatch(r"TCK-\d{4}-\d{6}", body["reference"])
    assert body["status"] == "open" and body["priority"] == "medium"
    assert body["assigned_agent_id"] is None and body["created_by_ai"] is False
    assert body["sla"]["state"] == "ok" and body["sla"]["resolution_due_at"]
    assert body["history"] == []  # le client ne voit pas l'historique interne


def test_references_are_sequential(client, world):
    _, h = world
    a = new_ticket(client, h["alice"], subject="Premier sujet").json()["reference"]
    b = new_ticket(client, h["alice"], subject="Second sujet").json()["reference"]
    assert int(b.rsplit("-", 1)[1]) == int(a.rsplit("-", 1)[1]) + 1


def test_create_with_unknown_category_is_422(client, world):
    _, h = world
    r = new_ticket(client, h["alice"], category_id=999)
    assert r.status_code == 422 and r.json()["error"]["code"] == "CATEGORY_NOT_FOUND"


def test_customer_cannot_choose_priority_or_other_customer(client, world):
    users, h = world
    assert new_ticket(client, h["alice"], priority="critical").status_code == 403
    other = new_ticket(client, h["alice"], customer_id=str(users["bob"].customer.id))
    assert other.status_code == 403


def test_agent_creates_ticket_for_customer_with_priority(client, world):
    users, h = world
    r = new_ticket(client, h["agent1"], customer_id=str(users["alice"].customer.id), priority="critical")
    assert r.status_code == 201
    assert r.json()["priority"] == "critical"
    missing = new_ticket(client, h["agent1"], subject="Sans client")
    assert missing.status_code == 422 and missing.json()["error"]["code"] == "CUSTOMER_REQUIRED"


def test_duplicate_detection_and_override(client, world):
    _, h = world
    assert new_ticket(client, h["alice"]).status_code == 201
    dup = new_ticket(client, h["alice"], subject="imprimante EN panne")
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "TICKET_DUPLICATE_SUSPECTED"
    assert new_ticket(client, h["alice"], allow_duplicate=True).status_code == 201


# ---------- visibilité (BR-001) ----------
def test_customer_sees_only_own_tickets(client, world):
    _, h = world
    t = new_ticket(client, h["alice"]).json()
    assert client.get(f"/api/v1/tickets/{t['id']}", headers=h["bob"]).status_code == 404
    assert client.get("/api/v1/tickets", headers=h["bob"]).json()["total"] == 0
    assert client.get("/api/v1/tickets", headers=h["alice"]).json()["total"] == 1


def test_agent_sees_unassigned_and_own_but_not_others(client, world):
    users, h = world
    t = new_ticket(client, h["alice"]).json()
    assert client.get(f"/api/v1/tickets/{t['id']}", headers=h["agent1"]).status_code == 200  # non assigné
    r = client.post(f"/api/v1/tickets/{t['id']}/assign", headers=h["agent1"], json={})
    assert r.status_code == 200 and r.json()["assigned_agent_id"] == str(users["agent1"].agent.id)
    assert client.get(f"/api/v1/tickets/{t['id']}", headers=h["agent2"]).status_code == 404
    assert client.get(f"/api/v1/tickets/{t['id']}", headers=h["admin"]).status_code == 200


# ---------- FR-062 workflow ----------
def test_full_lifecycle(client, world):
    users, h = world
    t = new_ticket(client, h["alice"]).json()
    tid = t["id"]

    r = to_in_progress(client, h["agent1"], tid)  # l'agent est assigné automatiquement
    assert r.status_code == 200 and r.json()["assigned_agent_id"] == str(users["agent1"].agent.id)

    assert client.patch(f"/api/v1/tickets/{tid}", headers=h["agent1"], json={"status": "pending_customer"}).status_code == 200
    # la réponse du client relance automatiquement le ticket
    assert client.post(f"/api/v1/tickets/{tid}/comments", headers=h["alice"], json={"content": "Voici les infos"}).status_code == 201
    assert client.get(f"/api/v1/tickets/{tid}", headers=h["agent1"]).json()["status"] == "in_progress"

    no_note = client.post(f"/api/v1/tickets/{tid}/resolve", headers=h["agent1"], json={})
    assert no_note.status_code == 422
    short = client.post(f"/api/v1/tickets/{tid}/resolve", headers=h["agent1"], json={"resolution_note": "ok"})
    assert short.status_code == 422
    resolved = client.post(f"/api/v1/tickets/{tid}/resolve", headers=h["agent1"], json={"resolution_note": "Cartouche remplacée"})
    assert resolved.status_code == 200 and resolved.json()["status"] == "resolved"
    assert resolved.json()["sla"]["state"] == "met"

    closed = client.post(f"/api/v1/tickets/{tid}/close", headers=h["alice"])  # confirmation du client
    assert closed.status_code == 200 and closed.json()["status"] == "closed"

    reopened = client.post(f"/api/v1/tickets/{tid}/reopen", headers=h["alice"])
    assert reopened.status_code == 200 and reopened.json()["status"] == "in_progress"

    history = client.get(f"/api/v1/tickets/{tid}", headers=h["agent1"]).json()["history"]
    statuses = [(e["old_value"], e["new_value"]) for e in history if e["field"] == "status"]
    assert statuses == [("open", "in_progress"), ("in_progress", "pending_customer"),
                        ("pending_customer", "in_progress"), ("in_progress", "resolved"),
                        ("resolved", "closed"), ("closed", "in_progress")]
    assert any(e["actor_type"] == "system" for e in history)  # reprise automatique tracée


@pytest.mark.parametrize("target", ["resolved", "pending_customer", "closed"])
def test_invalid_transitions_from_open_are_409(client, world, target):
    _, h = world
    tid = new_ticket(client, h["alice"]).json()["id"]
    r = client.patch(f"/api/v1/tickets/{tid}", headers=h["agent1"], json={"status": target, "resolution_note": "Une note"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "TICKET_INVALID_TRANSITION"


def test_only_admin_can_close_open_ticket(client, world):
    _, h = world
    tid = new_ticket(client, h["alice"]).json()["id"]
    assert client.patch(f"/api/v1/tickets/{tid}", headers=h["admin"], json={"status": "closed"}).status_code == 200


def test_customer_cannot_patch_and_admin_needs_agent_for_in_progress(client, world):
    _, h = world
    tid = new_ticket(client, h["alice"]).json()["id"]
    assert client.patch(f"/api/v1/tickets/{tid}", headers=h["alice"], json={"status": "in_progress"}).status_code == 403
    r = to_in_progress(client, h["admin"], tid)
    assert r.status_code == 409 and r.json()["error"]["code"] == "TICKET_NEEDS_AGENT"


def test_customer_cannot_close_unresolved_ticket(client, world):
    _, h = world
    tid = new_ticket(client, h["alice"]).json()["id"]
    assert client.post(f"/api/v1/tickets/{tid}/close", headers=h["alice"]).status_code == 409


def test_reopen_window_expires_after_seven_days(client, world, db_session):
    _, h = world
    tid = new_ticket(client, h["alice"]).json()["id"]
    to_in_progress(client, h["agent1"], tid)
    client.post(f"/api/v1/tickets/{tid}/resolve", headers=h["agent1"], json={"resolution_note": "Réglé"})
    client.post(f"/api/v1/tickets/{tid}/close", headers=h["agent1"])
    ticket = db_session.query(Ticket).one()
    ticket.closed_at = utcnow() - timedelta(days=8)
    db_session.commit()
    r = client.post(f"/api/v1/tickets/{tid}/reopen", headers=h["alice"])
    assert r.status_code == 409 and r.json()["error"]["code"] == "REOPEN_WINDOW_EXPIRED"


def test_reopen_only_resolved_or_closed(client, world):
    _, h = world
    tid = new_ticket(client, h["alice"]).json()["id"]
    r = client.post(f"/api/v1/tickets/{tid}/reopen", headers=h["alice"])
    assert r.status_code == 409 and r.json()["error"]["code"] == "TICKET_NOT_REOPENABLE"


# ---------- FR-061 attribution ----------
def test_assign_to_other_agent_and_overload(client, world, db_session):
    users, h = world
    t1 = new_ticket(client, h["alice"], subject="Premier sujet").json()["id"]
    t2 = new_ticket(client, h["alice"], subject="Second sujet").json()["id"]
    db_session.query(SupportAgent).filter_by(id=users["agent2"].agent.id).one().max_load = 1
    db_session.commit()
    ok = client.post(f"/api/v1/tickets/{t1}/assign", headers=h["admin"], json={"agent_id": str(users["agent2"].agent.id)})
    assert ok.status_code == 200
    full = client.post(f"/api/v1/tickets/{t2}/assign", headers=h["admin"], json={"agent_id": str(users["agent2"].agent.id)})
    assert full.status_code == 409 and full.json()["error"]["code"] == "AGENT_OVERLOADED"
    unknown = client.post(f"/api/v1/tickets/{t2}/assign", headers=h["admin"],
                          json={"agent_id": "00000000-0000-0000-0000-0000000000aa"})
    assert unknown.status_code == 404
    assert client.post(f"/api/v1/tickets/{t2}/assign", headers=h["alice"], json={}).status_code == 403
    assert client.post(f"/api/v1/tickets/{t2}/assign", headers=h["admin"], json={}).status_code == 422


# ---------- FR-063 commentaires ----------
def test_internal_notes_are_hidden_from_customer(client, world):
    _, h = world
    tid = new_ticket(client, h["alice"]).json()["id"]
    assert client.post(f"/api/v1/tickets/{tid}/comments", headers=h["alice"],
                       json={"content": "Note", "is_internal": True}).status_code == 403
    assert client.post(f"/api/v1/tickets/{tid}/comments", headers=h["agent1"],
                       json={"content": "Note interne secrète", "is_internal": True}).status_code == 201
    assert client.post(f"/api/v1/tickets/{tid}/comments", headers=h["agent1"],
                       json={"content": "Réponse publique"}).status_code == 201
    customer_view = client.get(f"/api/v1/tickets/{tid}", headers=h["alice"]).json()["comments"]
    assert [c["content"] for c in customer_view] == ["Réponse publique"]
    staff_view = client.get(f"/api/v1/tickets/{tid}", headers=h["agent1"]).json()["comments"]
    assert len(staff_view) == 2


def test_first_response_only_set_by_public_staff_comment(client, world):
    _, h = world
    tid = new_ticket(client, h["alice"]).json()["id"]
    client.post(f"/api/v1/tickets/{tid}/comments", headers=h["alice"], json={"content": "Relance"})
    client.post(f"/api/v1/tickets/{tid}/comments", headers=h["agent1"], json={"content": "Interne", "is_internal": True})
    assert client.get(f"/api/v1/tickets/{tid}", headers=h["agent1"]).json()["sla"]["first_response_at"] is None
    client.post(f"/api/v1/tickets/{tid}/comments", headers=h["agent1"], json={"content": "Bonjour"})
    assert client.get(f"/api/v1/tickets/{tid}", headers=h["agent1"]).json()["sla"]["first_response_at"] is not None


def test_cannot_comment_on_closed_ticket(client, world):
    _, h = world
    tid = new_ticket(client, h["alice"]).json()["id"]
    client.patch(f"/api/v1/tickets/{tid}", headers=h["admin"], json={"status": "closed"})
    r = client.post(f"/api/v1/tickets/{tid}/comments", headers=h["alice"], json={"content": "Encore moi"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "TICKET_CLOSED"


# ---------- priorité et SLA ----------
def test_priority_change_is_logged_and_recomputes_sla(client, world):
    _, h = world
    t = new_ticket(client, h["alice"]).json()
    r = client.patch(f"/api/v1/tickets/{t['id']}", headers=h["agent1"], json={"priority": "critical"})
    assert r.status_code == 200 and r.json()["priority"] == "critical"
    assert r.json()["sla"]["resolution_due_at"] < t["sla"]["resolution_due_at"]
    entry = [e for e in r.json()["history"] if e["field"] == "priority"][0]
    assert (entry["old_value"], entry["new_value"]) == ("medium", "critical")


def test_sla_states(client, world, db_session):
    _, h = world
    tid = new_ticket(client, h["alice"]).json()["id"]
    ticket = db_session.query(Ticket).one()
    ticket.created_at = utcnow() - timedelta(hours=20)       # 20 h sur 24 h : à risque
    ticket.resolution_due_at = ticket.created_at + timedelta(hours=24)
    db_session.commit()
    assert client.get(f"/api/v1/tickets/{tid}", headers=h["alice"]).json()["sla"]["state"] == "at_risk"
    ticket.resolution_due_at = utcnow() - timedelta(hours=1)  # échéance dépassée
    db_session.commit()
    assert client.get(f"/api/v1/tickets/{tid}", headers=h["alice"]).json()["sla"]["state"] == "breached"


# ---------- FR-064 recherche et filtres ----------
def test_filters_search_and_pagination(client, world):
    users, h = world
    for i in range(3):
        new_ticket(client, h["alice"], subject=f"Facture numéro {i}", category_id=3)
    new_ticket(client, h["alice"], subject="Livraison en retard", category_id=4)
    tid = new_ticket(client, h["alice"], subject="Écran noir", category_id=1).json()["id"]
    client.patch(f"/api/v1/tickets/{tid}", headers=h["admin"], json={"priority": "high"})

    def get(**params):
        return client.get("/api/v1/tickets", headers=h["admin"], params=params).json()

    assert get()["total"] == 5
    assert get(category_id=3)["total"] == 3
    assert get(priority="high")["total"] == 1
    assert get(q="facture")["total"] == 3
    assert get(status="open")["total"] == 5 and get(status="resolved")["total"] == 0
    page = get(page_size=2, page=3)
    assert page["total"] == 5 and len(page["items"]) == 1
    assert client.get("/api/v1/tickets", headers=h["admin"], params={"status": "inconnu"}).status_code == 422
    assert client.get("/api/v1/tickets", headers=h["admin"], params={"page_size": 500}).status_code == 422


def test_unassigned_filter_and_visibility_for_agents(client, world):
    users, h = world
    a = new_ticket(client, h["alice"], subject="Sans agent").json()["id"]
    b = new_ticket(client, h["alice"], subject="Pris par agent1").json()["id"]
    c = new_ticket(client, h["alice"], subject="Pris par agent2").json()["id"]
    to_in_progress(client, h["agent1"], b)
    to_in_progress(client, h["agent2"], c)

    def subjects(who, **params):
        r = client.get("/api/v1/tickets", headers=h[who], params=params)
        assert r.status_code == 200
        return {t["subject"] for t in r.json()["items"]}

    assert subjects("admin", unassigned=True) == {"Sans agent"}
    assert subjects("agent1", unassigned=True) == {"Sans agent"}
    # un agent ne voit jamais les tickets d'un collègue, même sans filtre
    assert subjects("agent1") == {"Sans agent", "Pris par agent1"}
    assert subjects("admin") == {"Sans agent", "Pris par agent1", "Pris par agent2"}
    assert a and users["agent1"].agent.id


def test_sort_by_due_date_puts_finished_tickets_last(client, world):
    _, h = world
    late = new_ticket(client, h["alice"], subject="Basse priorité").json()["id"]
    soon = new_ticket(client, h["alice"], subject="Critique").json()["id"]
    done = new_ticket(client, h["alice"], subject="Déjà résolu").json()["id"]
    client.patch(f"/api/v1/tickets/{soon}", headers=h["admin"], json={"priority": "critical"})
    client.patch(f"/api/v1/tickets/{late}", headers=h["admin"], json={"priority": "low"})
    client.patch(f"/api/v1/tickets/{done}", headers=h["admin"], json={"priority": "critical"})
    to_in_progress(client, h["agent1"], done)
    client.post(f"/api/v1/tickets/{done}/resolve", headers=h["agent1"], json={"resolution_note": "Réglé"})

    def order(sort):
        r = client.get("/api/v1/tickets", headers=h["admin"], params={"sort": sort})
        return [t["subject"] for t in r.json()["items"]]

    assert order("due") == ["Critique", "Basse priorité", "Déjà résolu"]
    assert order("oldest") == ["Basse priorité", "Critique", "Déjà résolu"]
    assert order("newest") == ["Déjà résolu", "Critique", "Basse priorité"]
    assert client.get("/api/v1/tickets", headers=h["admin"], params={"sort": "hasard"}).status_code == 422


# ---------- clôtures automatiques ----------
def test_automatic_closing(client, world, db_session):
    _, h = world
    ids = {}
    for name in ("resolved_old", "resolved_new", "pending_old", "pending_new"):
        tid = new_ticket(client, h["alice"], subject=f"Ticket {name}").json()["id"]
        to_in_progress(client, h["agent1"], tid)
        ids[name] = tid
    for name in ("resolved_old", "resolved_new"):
        client.post(f"/api/v1/tickets/{ids[name]}/resolve", headers=h["agent1"], json={"resolution_note": "Réglé"})
    for name in ("pending_old", "pending_new"):
        client.patch(f"/api/v1/tickets/{ids[name]}", headers=h["agent1"], json={"status": "pending_customer"})

    now = utcnow()
    rows = {t.subject: t for t in db_session.query(Ticket).all()}
    rows["Ticket resolved_old"].resolved_at = now - timedelta(days=4)
    rows["Ticket resolved_new"].resolved_at = now - timedelta(days=1)
    rows["Ticket pending_old"].updated_at = now - timedelta(days=11)
    rows["Ticket pending_new"].updated_at = now - timedelta(days=2)
    db_session.commit()

    assert run_automatic_transitions(db_session, now) == {"resolved": 1, "pending_customer": 1}
    status = {t.subject: t.status for t in db_session.query(Ticket).all()}
    assert status == {"Ticket resolved_old": "closed", "Ticket resolved_new": "resolved",
                      "Ticket pending_old": "closed", "Ticket pending_new": "pending_customer"}
