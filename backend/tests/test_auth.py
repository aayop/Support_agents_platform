from datetime import timedelta

import jwt
import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.core.errors import register_error_handlers
from app.core.security import ALGORITHM, utcnow
from app.db.session import get_db
from app.modules.auth.deps import require_roles
from app.modules.auth.models import RefreshToken, User
from app.modules.auth.service import create_user

PASSWORD = "Motdepasse123"
REGISTER = {"full_name": "Sara Benali", "email": "sara@example.com", "password": PASSWORD}


def register(client, **overrides):
    return client.post("/api/v1/auth/register", json={**REGISTER, **overrides})


def login(client, email="sara@example.com", password=PASSWORD):
    return client.post("/api/v1/auth/login", json={"email": email, "password": password})


# ---- FR-001 Inscription ----
def test_register_creates_customer(client):
    r = register(client)
    assert r.status_code == 201
    body = r.json()
    assert body["role"] == "customer"
    assert body["email"] == "sara@example.com"
    assert "password" not in body and "password_hash" not in body


def test_register_stores_hash_not_plaintext(client, db_session):
    register(client)
    user = db_session.query(User).one()
    assert user.password_hash != PASSWORD
    assert user.password_hash.startswith("$argon2")


def test_register_duplicate_email_is_409_case_insensitive(client):
    assert register(client).status_code == 201
    r = register(client, email="SARA@Example.com")
    assert r.status_code == 409
    assert r.json()["error"]["code"] == "EMAIL_ALREADY_REGISTERED"


@pytest.mark.parametrize("password", ["court1", "uniquementdeslettres", "12345678901"])
def test_register_weak_password_is_422(client, password):
    r = register(client, password=password)
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "VALIDATION_ERROR"
    assert password not in r.text  # la valeur saisie n'est jamais renvoyée


def test_register_cannot_choose_role(client):
    r = register(client, role="admin")
    assert r.status_code == 422


# ---- FR-002 Connexion ----
def test_login_returns_tokens_with_expected_claims(client):
    register(client)
    r = login(client)
    assert r.status_code == 200
    body = r.json()
    assert body["token_type"] == "bearer"
    assert body["expires_in"] == get_settings().access_token_minutes * 60
    claims = jwt.decode(body["access_token"], get_settings().jwt_secret, algorithms=[ALGORITHM])
    assert {"sub", "role", "exp", "jti"} <= claims.keys()
    assert claims["role"] == "customer"
    assert "email" not in claims and "password" not in claims


def test_login_invalid_credentials_is_generic_401(client):
    register(client)
    wrong_password = login(client, password="MauvaisMotDePasse1")
    unknown_email = login(client, email="inconnu@example.com")
    assert wrong_password.status_code == unknown_email.status_code == 401
    assert wrong_password.json()["error"]["code"] == unknown_email.json()["error"]["code"] == "INVALID_CREDENTIALS"
    assert wrong_password.json()["error"]["message"] == unknown_email.json()["error"]["message"]


def test_login_disabled_account_is_403(client, db_session):
    register(client)
    db_session.query(User).one().is_active = False
    db_session.commit()
    r = login(client)
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "ACCOUNT_DISABLED"


def test_login_locks_after_five_failures(client):
    register(client)
    for _ in range(5):
        assert login(client, password="MauvaisMotDePasse1").status_code == 401
    r = login(client)  # même avec le bon mot de passe
    assert r.status_code == 429
    assert r.json()["error"]["code"] == "ACCOUNT_TEMPORARILY_LOCKED"


def test_login_unlocks_after_lock_expires(client, db_session):
    register(client)
    for _ in range(5):
        login(client, password="MauvaisMotDePasse1")
    user = db_session.query(User).one()
    user.locked_until = utcnow() - timedelta(minutes=1)
    db_session.commit()
    assert login(client).status_code == 200


# ---- /me et protection des routes (FR-008) ----
def test_me_requires_token(client):
    r = client.get("/api/v1/auth/me")
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "NOT_AUTHENTICATED"


def test_me_with_valid_token(client):
    register(client)
    token = login(client).json()["access_token"]
    r = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
    assert r.json()["email"] == "sara@example.com"


def test_me_with_expired_token_has_distinct_code(client):
    register(client)
    user_id = client.post("/api/v1/auth/login", json={"email": "sara@example.com", "password": PASSWORD}).json()["user"]["id"]
    expired = jwt.encode(
        {"sub": user_id, "role": "customer", "type": "access", "exp": utcnow() - timedelta(minutes=1)},
        get_settings().jwt_secret, algorithm=ALGORITHM,
    )
    r = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {expired}"})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "TOKEN_EXPIRED"


def test_me_with_garbage_token_is_401(client):
    r = client.get("/api/v1/auth/me", headers={"Authorization": "Bearer pas-un-jwt"})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "TOKEN_INVALID"


def test_refresh_token_cannot_be_used_as_access_token(client):
    register(client)
    refresh_token = login(client).json()["refresh_token"]
    r = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {refresh_token}"})
    assert r.status_code == 401


# ---- FR-003 Refresh rotatif et déconnexion ----
def test_refresh_rotates_token(client):
    register(client)
    first = login(client).json()
    r = client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert r.status_code == 200
    second = r.json()
    assert second["refresh_token"] != first["refresh_token"]
    token = second["access_token"]
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 200


def test_refresh_token_works_only_once_and_reuse_revokes_family(client):
    register(client)
    first = login(client).json()
    second = client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]}).json()

    reuse = client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
    assert reuse.status_code == 401
    assert reuse.json()["error"]["code"] == "REFRESH_TOKEN_REUSED"

    # le jeton légitime de la même famille est lui aussi révoqué
    after = client.post("/api/v1/auth/refresh", json={"refresh_token": second["refresh_token"]})
    assert after.status_code == 401


def test_refresh_with_unknown_token_is_401(client):
    r = client.post("/api/v1/auth/refresh", json={"refresh_token": "x" * 40})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "REFRESH_TOKEN_INVALID"


def test_refresh_expired_token_is_401(client, db_session):
    register(client)
    token = login(client).json()["refresh_token"]
    stored = db_session.query(RefreshToken).one()
    stored.expires_at = utcnow() - timedelta(minutes=1)
    db_session.commit()
    r = client.post("/api/v1/auth/refresh", json={"refresh_token": token})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "REFRESH_TOKEN_EXPIRED"


def test_logout_revokes_refresh_token(client):
    register(client)
    token = login(client).json()["refresh_token"]
    assert client.post("/api/v1/auth/logout", json={"refresh_token": token}).status_code == 204
    r = client.post("/api/v1/auth/refresh", json={"refresh_token": token})
    assert r.status_code == 401


def test_logout_is_idempotent_for_unknown_token(client):
    assert client.post("/api/v1/auth/logout", json={"refresh_token": "x" * 40}).status_code == 204


# ---- FR-004 RBAC ----
def test_rbac_dependency_allows_and_denies(db_session):
    create_user(db_session, email="admin@example.com", password=PASSWORD, role_name="admin")
    create_user(db_session, email="client@example.com", password=PASSWORD, role_name="customer", full_name="Client")

    mini_app = FastAPI()
    register_error_handlers(mini_app)
    from app.modules.auth.router import router as auth_router

    mini_app.include_router(auth_router)

    @mini_app.get("/admin-only")
    def admin_only(user=Depends(require_roles("admin"))):
        return {"ok": True}

    def override():
        yield db_session

    mini_app.dependency_overrides[get_db] = override
    c = TestClient(mini_app)

    def token_for(email):
        return c.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD}).json()["access_token"]

    assert c.get("/admin-only").status_code == 401
    denied = c.get("/admin-only", headers={"Authorization": f"Bearer {token_for('client@example.com')}"})
    assert denied.status_code == 403
    assert denied.json()["error"]["code"] == "FORBIDDEN"
    allowed = c.get("/admin-only", headers={"Authorization": f"Bearer {token_for('admin@example.com')}"})
    assert allowed.status_code == 200
