from __future__ import annotations
import base64
import hashlib
import json
import os
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import auth as auth_mod
from app import db as db_mod
from app.main import app


def _b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _int_b64u(n: int) -> str:
    length = (n.bit_length() + 7) // 8
    return _b64u(n.to_bytes(length, "big"))


def _make_rsa_keypair_and_jwks(kid: str = "test-key-1"):
    priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pub_nums = priv.public_key().public_numbers()
    jwks = {
        "keys": [
            {
                "kty": "RSA",
                "kid": kid,
                "alg": "RS256",
                "use": "sig",
                "n": _int_b64u(pub_nums.n),
                "e": _int_b64u(pub_nums.e),
            }
        ]
    }
    return priv, jwks


def _sign_id_token(priv, payload: dict, kid: str = "test-key-1") -> str:
    header = {"alg": "RS256", "typ": "JWT", "kid": kid}
    h64 = _b64u(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    p64 = _b64u(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = priv.sign(f"{h64}.{p64}".encode("ascii"), padding.PKCS1v15(), hashes.SHA256())
    return f"{h64}.{p64}.{_b64u(sig)}"


@pytest.fixture()
def isolated_env(monkeypatch):
    with tempfile.TemporaryDirectory() as tmp:
        db_file = str(Path(tmp) / "test_chronos.db")
        monkeypatch.setenv("CHRONOS_DB_PATH", db_file)
        monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client-id.apps.googleusercontent.com")
        monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "test-client-secret-value")
        monkeypatch.setenv("GOOGLE_REDIRECT_URI", "http://testserver/api/auth/google/callback")
        monkeypatch.setenv("FRONTEND_URL", "http://localhost:5173")
        monkeypatch.setenv("COOKIE_SECURE", "false")
        db_mod.init_db()
        yield db_file


def _sign_in_as(client: TestClient, monkeypatch, priv, jwks, sub: str, email: str, name: str):
    monkeypatch.setattr(auth_mod, "fetch_google_jwks", lambda force_refresh=False: jwks)
    start = client.get("/api/auth/google/start", follow_redirects=False)
    assert start.status_code == 302
    loc = urlparse(start.headers["location"])
    qs = parse_qs(loc.query)
    state = qs["state"][0]
    nonce = qs["nonce"][0]
    assert qs["code_challenge_method"][0] == "S256"
    assert qs["scope"][0] == "openid email profile"

    id_token = _sign_id_token(
        priv,
        {
            "iss": "https://accounts.google.com",
            "aud": "test-client-id.apps.googleusercontent.com",
            "sub": sub,
            "email": email,
            "name": name,
            "picture": "https://example.com/avatar.png",
            "nonce": nonce,
            "exp": int(time.time()) + 3600,
        },
    )

    def fake_exchange(code: str, code_verifier: str):
        # Verify PKCE challenge matches verifier
        digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
        assert _b64u(digest) == qs["code_challenge"][0]
        return {"id_token": id_token}

    monkeypatch.setattr("app.main.exchange_code_for_tokens", fake_exchange)
    cb = client.get(f"/api/auth/google/callback?code=ok_code&state={state}", follow_redirects=False)
    assert cb.status_code == 302
    assert "auth=success" in cb.headers["location"]
    assert "chronos_session" in cb.cookies
    status = client.get("/api/auth/status").json()
    assert status["authenticated"] is True
    assert status["user"]["email"] == email
    return status["csrf_token"], status["user"]


def test_guest_access_and_private_auth_required(isolated_env):
    client = TestClient(app)
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/data/summary").status_code == 200
    assert client.get("/api/portfolio/default").status_code == 200
    assert client.get("/api/scenarios/catalog").status_code == 200
    # Private endpoints must reject unauthenticated guests
    assert client.get("/api/workspace").status_code == 401
    assert client.post("/api/workspace/portfolios", json={"name": "Nope"}).status_code == 401
    assert client.get("/api/account/export").status_code == 401
    assert client.delete("/api/account").status_code == 401
    assert client.get("/api/runs").status_code == 401


def test_oauth_unconfigured_returns_503(monkeypatch, isolated_env):
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.delenv("GOOGLE_CLIENT_SECRET", raising=False)
    monkeypatch.delenv("GOOGLE_REDIRECT_URI", raising=False)
    client = TestClient(app)
    st = client.get("/api/auth/status").json()
    assert st["configured"] is False
    assert st["authenticated"] is False
    assert client.get("/api/auth/google/start").status_code == 503


def test_oauth_verification_failures_and_cancel(isolated_env, monkeypatch):
    priv, jwks = _make_rsa_keypair_and_jwks()
    wrong_priv, _ = _make_rsa_keypair_and_jwks()
    client = TestClient(app)

    # Cancelled by user
    cb_cancel = client.get("/api/auth/google/callback?error=access_denied", follow_redirects=False)
    assert cb_cancel.status_code == 302
    assert "auth_error=cancelled" in cb_cancel.headers["location"]

    # Invalid/replayed state
    cb_bad_state = client.get("/api/auth/google/callback?code=abc&state=does-not-exist", follow_redirects=False)
    assert "auth_error=invalid_state" in cb_bad_state.headers["location"]

    # Reject wrong signature, wrong nonce, wrong aud, expired token
    base = {
        "iss": "https://accounts.google.com",
        "aud": "test-client-id.apps.googleusercontent.com",
        "sub": "sub-1",
        "nonce": "good-nonce",
        "exp": int(time.time()) + 600,
    }
    bad_sig = _sign_id_token(wrong_priv, base)
    with pytest.raises(ValueError, match="signature"):
        auth_mod.verify_google_id_token(bad_sig, "good-nonce", base["aud"], jwks=jwks)

    bad_nonce = _sign_id_token(priv, {**base, "nonce": "other"})
    with pytest.raises(ValueError, match="nonce"):
        auth_mod.verify_google_id_token(bad_nonce, "good-nonce", base["aud"], jwks=jwks)

    bad_aud = _sign_id_token(priv, {**base, "aud": "wrong-client"})
    with pytest.raises(ValueError, match="audience"):
        auth_mod.verify_google_id_token(bad_aud, "good-nonce", base["aud"], jwks=jwks)

    expired = _sign_id_token(priv, {**base, "exp": int(time.time()) - 10})
    with pytest.raises(ValueError, match="expired"):
        auth_mod.verify_google_id_token(expired, "good-nonce", base["aud"], jwks=jwks)


def test_multi_user_isolation_csrf_persistence_logout_and_delete(isolated_env, monkeypatch):
    priv, jwks = _make_rsa_keypair_and_jwks()
    client_a = TestClient(app)
    client_b = TestClient(app)

    csrf_a, _ = _sign_in_as(client_a, monkeypatch, priv, jwks, "google-sub-A", "alice@example.com", "Alice")
    csrf_b, _ = _sign_in_as(client_b, monkeypatch, priv, jwks, "google-sub-B", "bob@example.com", "Bob")

    # CSRF required on state-changing routes
    assert client_a.post("/api/workspace/portfolios", json={"name": "No CSRF", "clone_sample": True}).status_code == 403
    assert client_a.post("/api/workspace/portfolios", json={"name": "Bad CSRF", "clone_sample": True}, headers={"X-CSRF-Token": "wrong"}).status_code == 403

    # User A creates portfolio & scenario
    p_res = client_a.post(
        "/api/workspace/portfolios",
        json={"name": "Alice Core", "clone_sample": True},
        headers={"X-CSRF-Token": csrf_a},
    )
    assert p_res.status_code == 201
    p_id = p_res.json()["id"]

    s_res = client_a.post(
        "/api/workspace/scenarios",
        json={"name": "Alice Oil Stress", "scenario_id": "custom", "shocks": {"oil_pct": 50}},
        headers={"X-CSRF-Token": csrf_a},
    )
    assert s_res.status_code == 201
    s_id = s_res.json()["id"]

    # Persistence check: fresh GET sees Alice's data
    ws_a = client_a.get("/api/workspace").json()
    assert any(p["id"] == p_id for p in ws_a["portfolios"])
    assert any(s["id"] == s_id for s in ws_a["saved_scenarios"])

    # Strict User B isolation: cannot read, update, duplicate, or delete User A's records
    ws_b = client_b.get("/api/workspace").json()
    assert ws_b["portfolios"] == []
    assert ws_b["saved_scenarios"] == []
    assert client_b.patch(f"/api/workspace/portfolios/{p_id}", json={"name": "Hacked"}, headers={"X-CSRF-Token": csrf_b}).status_code == 404
    assert client_b.post(f"/api/workspace/portfolios/{p_id}/duplicate", headers={"X-CSRF-Token": csrf_b}).status_code == 404
    assert client_b.delete(f"/api/workspace/portfolios/{p_id}", headers={"X-CSRF-Token": csrf_b}).status_code == 404
    assert client_b.delete(f"/api/workspace/scenarios/{s_id}", headers={"X-CSRF-Token": csrf_b}).status_code == 404

    # Export works for owner
    exp_a = client_a.get("/api/account/export").json()
    assert exp_a["user"]["email"] == "alice@example.com"
    assert len(exp_a["workspace"]["portfolios"]) == 1

    # Expired session is rejected
    with db_mod._conn() as conn:
        conn.execute("UPDATE sessions SET expires_at = '2020-01-01T00:00:00+00:00' WHERE user_id = (SELECT id FROM users WHERE google_sub = 'google-sub-B')")
        conn.commit()
    assert client_b.get("/api/workspace").status_code == 401

    # Logout invalidates session
    assert client_a.post("/api/auth/logout", headers={"X-CSRF-Token": csrf_a}).status_code == 200
    assert client_a.get("/api/workspace").status_code == 401

    # Sign back in as Alice and delete account with cascade cleanup
    csrf_a2, user_a2 = _sign_in_as(client_a, monkeypatch, priv, jwks, "google-sub-A", "alice@example.com", "Alice")
    assert client_a.delete("/api/account", headers={"X-CSRF-Token": csrf_a2}).status_code == 200
    assert client_a.get("/api/workspace").status_code == 401
    with db_mod._conn() as conn:
        assert conn.execute("SELECT COUNT(*) FROM portfolios WHERE user_id = ?", (user_a2["id"],)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM saved_scenarios WHERE user_id = ?", (user_a2["id"],)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM users WHERE id = ?", (user_a2["id"],)).fetchone()[0] == 0
