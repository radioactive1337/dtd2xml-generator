"""Tests for username login and the admin password challenge."""

from __future__ import annotations

from fastapi.testclient import TestClient

from tests.conftest import login_as


def test_admin_challenge_and_rotation(auth_client, monkeypatch, caplog):
    from app.auth.users import get_admin_user

    username = get_admin_user().display_name.upper()
    url = "/api/auth/login"
    monkeypatch.delenv("ADMIN_PASSWORD")
    assert auth_client.post(url, json={"username": username}).status_code == 503
    login_as(auth_client, "regular")
    monkeypatch.setenv("ADMIN_PASSWORD", "тестовый-секрет")
    for password, code in [(None, "admin_password_required"), ("wrong", "invalid_admin_password")]:
        r = auth_client.post(url, json={"username": username, "password": password})
        assert r.status_code == 401 and r.json()["detail"]["code"] == code
        assert auth_client.get("/api/admin/users").status_code == 403
    bad = auth_client.post(url, json={"password": ["тестовый-секрет"]})
    assert bad.status_code == 422 and "тестовый-секрет" not in bad.text
    r = auth_client.post(url, json={"username": username, "password": "тестовый-секрет"})
    assert r.json()["is_admin"]
    assert "тестовый-секрет" not in r.text + caplog.text
    assert auth_client.get("/api/admin/users").status_code == 200
    monkeypatch.setenv("ADMIN_PASSWORD", "rotated")
    assert auth_client.get("/api/admin/users").status_code == 401
    assert auth_client.get("/api/auth/me").status_code == 401
    login_as(auth_client, username, password="rotated")
    monkeypatch.delenv("ADMIN_PASSWORD")
    assert auth_client.get("/api/auth/me").status_code == 401


def test_pre_password_admin_session_rejected(auth_enabled):
    from starlette.requests import Request
    from app.auth.sessions import session_record
    from app.auth.users import get_admin_user

    req = Request({"type": "http", "session": {"user_id": get_admin_user().id}})
    assert session_record(req) is None
    assert not req.session


def test_exists_unknown_user(auth_client: TestClient):
    response = auth_client.get("/api/auth/exists", params={"username": "nobody"})
    assert response.status_code == 200
    data = response.json()
    assert data["exists"] is False
    assert isinstance(data["suggestions"], list)


def test_login_existing_user(auth_client: TestClient):
    login_as(auth_client, "john", create=True)
    client2 = TestClient(auth_client.app)
    response = client2.post("/api/auth/login", json={"username": "john", "create": False})
    assert response.status_code == 200
    assert response.json()["display_name"] == "john"


def test_login_unknown_without_create_returns_409(auth_client: TestClient):
    response = auth_client.post("/api/auth/login", json={"username": "newuser", "create": False})
    assert response.status_code == 409
    detail = response.json()["detail"]
    assert "not found" in detail["message"].lower()
    assert isinstance(detail["suggestions"], list)


def test_login_create_user(auth_client: TestClient):
    response = auth_client.post("/api/auth/login", json={"username": "ivan", "create": True})
    assert response.status_code == 200
    assert response.json()["display_name"] == "ivan"


def test_username_normalization(auth_client: TestClient):
    auth_client.post("/api/auth/login", json={"username": "Ivan", "create": True})
    response = auth_client.post("/api/auth/login", json={"username": "ivan", "create": False})
    assert response.status_code == 200


def test_me_requires_session(auth_client: TestClient):
    response = auth_client.get("/api/auth/me")
    assert response.status_code == 401


def test_me_after_login(auth_client: TestClient):
    login_as(auth_client, "me_user", create=True)
    response = auth_client.get("/api/auth/me")
    assert response.status_code == 200
    assert response.json()["display_name"] == "me_user"


def test_logout(auth_client: TestClient):
    login_as(auth_client, "logout_user", create=True)
    response = auth_client.post("/api/auth/logout")
    assert response.status_code == 200
    assert auth_client.get("/api/auth/me").status_code == 401


def test_protected_route_requires_auth(auth_client: TestClient):
    response = auth_client.get("/api/dtd/schemas")
    assert response.status_code == 401


def test_users_search_requires_auth(auth_client: TestClient):
    response = auth_client.get("/api/auth/users/search", params={"q": "a"})
    assert response.status_code == 401


def test_users_search_prefix_and_fuzzy(auth_client: TestClient):
    login_as(auth_client, "alice", create=True)
    login_as(auth_client, "alex", create=True)
    login_as(auth_client, "bob", create=True)

    client_alice = TestClient(auth_client.app)
    login_as(client_alice, "alice", create=False)

    response = client_alice.get("/api/auth/users/search", params={"q": "al"})
    assert response.status_code == 200
    data = response.json()
    assert data["exact_match"] is False
    assert "alice" not in data["matches"]
    assert "alex" in data["matches"]
    assert "bob" not in data["matches"]

    response = client_alice.get("/api/auth/users/search", params={"q": "alex"})
    assert response.status_code == 200
    assert response.json()["exact_match"] is True
    assert "alex" in response.json()["matches"]


def test_users_search_excludes_self(auth_client: TestClient):
    login_as(auth_client, "alice", create=True)
    client_alice = TestClient(auth_client.app)
    login_as(client_alice, "alice", create=False)

    response = client_alice.get("/api/auth/users/search", params={"q": "ali"})
    assert response.status_code == 200
    assert "alice" not in response.json()["matches"]
