import pytest

from app.modules.auth.service import create_user
from tests.test_knowledge import auth

PASSWORD = "Motdepasse123"


@pytest.fixture()
def world(client, db_session):
    users = {
        "alice": create_user(db_session, email="alice@example.com", password=PASSWORD, role_name="customer", full_name="Alice Martin"),
        "agent1": create_user(db_session, email="agent1@example.com", password=PASSWORD, role_name="support_agent", max_load=3),
        "agent2": create_user(db_session, email="agent2@example.com", password=PASSWORD, role_name="support_agent", department="Facturation"),
        "admin": create_user(db_session, email="admin@example.com", password=PASSWORD, role_name="admin"),
    }
    return users, {name: auth(client, u.email) for name, u in users.items()}


def test_profile_exposes_the_agent_id_only_for_agents(client, world):
    users, h = world
    assert client.get("/api/v1/auth/me", headers=h["agent1"]).json()["agent_id"] == str(users["agent1"].agent.id)
    assert client.get("/api/v1/auth/me", headers=h["alice"]).json()["agent_id"] is None
    assert client.get("/api/v1/auth/me", headers=h["admin"]).json()["agent_id"] is None
    login = client.post("/api/v1/auth/login", json={"email": "agent1@example.com", "password": PASSWORD}).json()
    assert login["user"]["agent_id"] == str(users["agent1"].agent.id)


def test_tickets_carry_customer_and_agent_names(client, world):
    users, h = world
    ticket = client.post("/api/v1/tickets", headers=h["alice"], json={"subject": "Colis perdu", "description": "x", "category_id": 4}).json()
    assert ticket["customer_name"] == "Alice Martin" and ticket["assigned_agent_name"] is None
    client.post(f"/api/v1/tickets/{ticket['id']}/assign", headers=h["agent1"], json={})
    for url in (f"/api/v1/tickets/{ticket['id']}", "/api/v1/tickets"):
        body = client.get(url, headers=h["admin"]).json()
        item = body if "id" in body else body["items"][0]
        assert item["customer_name"] == "Alice Martin" and item["assigned_agent_name"] == "agent1@example.com"


def test_customers_never_see_the_agent_email_on_their_tickets(client, world):
    _, h = world
    ticket = client.post("/api/v1/tickets", headers=h["alice"], json={"subject": "Colis perdu", "description": "x", "category_id": 4}).json()
    client.post(f"/api/v1/tickets/{ticket['id']}/assign", headers=h["agent1"], json={})
    detail = client.get(f"/api/v1/tickets/{ticket['id']}", headers=h["alice"]).json()
    listing = client.get("/api/v1/tickets", headers=h["alice"]).json()["items"][0]
    for view in (detail, listing):
        assert view["assigned_agent_id"] is not None  # le client sait qu'un agent s'en occupe
        assert view["assigned_agent_name"] is None
    assert "agent1@example.com" not in client.get(f"/api/v1/tickets/{ticket['id']}", headers=h["alice"]).text
    # le personnel, lui, voit toujours l'agent
    assert client.get(f"/api/v1/tickets/{ticket['id']}", headers=h["admin"]).json()["assigned_agent_name"] == "agent1@example.com"


def test_conversations_carry_the_customer_name(client, world):
    _, h = world
    cid = client.post("/api/v1/conversations", headers=h["alice"], json={}).json()["id"]
    client.post(f"/api/v1/conversations/{cid}/escalate", headers=h["alice"])
    queue = client.get("/api/v1/conversations", headers=h["agent1"]).json()["items"]
    assert [c["customer_name"] for c in queue] == ["Alice Martin"]
    assert client.get(f"/api/v1/conversations/{cid}", headers=h["agent1"]).json()["customer_name"] == "Alice Martin"


def test_support_agents_listing_shows_load_and_is_staff_only(client, world):
    users, h = world
    for subject in ("Premier souci", "Second souci"):
        t = client.post("/api/v1/tickets", headers=h["alice"], json={"subject": subject, "description": "x", "category_id": 1}).json()
        client.post(f"/api/v1/tickets/{t['id']}/assign", headers=h["agent1"], json={})
    agents = client.get("/api/v1/support-agents", headers=h["admin"]).json()
    assert agents == [
        {"id": str(users["agent1"].agent.id), "name": "agent1@example.com", "department": "general", "active_tickets": 2, "max_load": 3},
        {"id": str(users["agent2"].agent.id), "name": "agent2@example.com", "department": "Facturation", "active_tickets": 0, "max_load": 10},
    ]
    assert client.get("/api/v1/support-agents", headers=h["agent2"]).status_code == 200
    assert client.get("/api/v1/support-agents", headers=h["alice"]).status_code == 403
    assert client.get("/api/v1/support-agents").status_code == 401


def test_deactivated_agents_are_not_listed(client, world, db_session):
    users, h = world
    users["agent2"].is_active = False
    db_session.commit()
    assert [a["name"] for a in client.get("/api/v1/support-agents", headers=h["admin"]).json()] == ["agent1@example.com"]
