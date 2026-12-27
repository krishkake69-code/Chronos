from __future__ import annotations
import base64
import hashlib
import json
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


def _sign_in_as_google(client: TestClient, monkeypatch, priv, jwks, sub: str, email: str, name: str):
    monkeypatch.setattr(auth_mod, "fetch_google_jwks", lambda force_refresh=False: jwks)
    start = client.get("/api/auth/google/start", follow_redirects=False)
    assert start.status_code == 302
    qs = parse_qs(urlparse(start.headers["location"]).query)
    state = qs["state"][0]
    nonce = qs["nonce"][0]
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
        assert _b64u(hashlib.sha256(code_verifier.encode("ascii")).digest()) == qs["code_challenge"][0]
        return {"id_token": id_token}

    monkeypatch.setattr("app.main.exchange_code_for_tokens", fake_exchange)
    return client.get(f"/api/auth/google/callback?code=ok_code&state={state}", follow_redirects=False)


def test_guest_access_and_private_auth_required(isolated_env):
    client = TestClient(app)
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/data/summary").status_code == 200
    assert client.get("/api/portfolio/default").status_code == 200
    assert client.get("/api/scenarios/catalog").status_code == 200
    assert client.get("/api/workspace").status_code == 401
    assert client.post("/api/workspace/portfolios", json={"name": "Nope"}).status_code == 401
    assert client.get("/api/account/export").status_code == 401
    assert client.delete("/api/account").status_code == 401
    assert client.get("/api/runs").status_code == 401


def test_oauth_unconfigured_and_invalid_tokens(monkeypatch, isolated_env):
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.delenv("GOOGLE_CLIENT_SECRET", raising=False)
    monkeypatch.delenv("GOOGLE_REDIRECT_URI", raising=False)
    client = TestClient(app)
    assert client.get("/api/auth/status").json()["configured"] is False
    assert client.get("/api/auth/google/start").status_code == 503

    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client-id.apps.googleusercontent.com")
    priv, jwks = _make_rsa_keypair_and_jwks()
    wrong_priv, _ = _make_rsa_keypair_and_jwks()
    base = {"iss": "https://accounts.google.com", "aud": "test-client-id.apps.googleusercontent.com", "sub": "s1", "nonce": "n1", "exp": int(time.time()) + 600}
    with pytest.raises(ValueError, match="signature"):
        auth_mod.verify_google_id_token(_sign_id_token(wrong_priv, base), "n1", base["aud"], jwks=jwks)
    with pytest.raises(ValueError, match="nonce"):
        auth_mod.verify_google_id_token(_sign_id_token(priv, {**base, "nonce": "bad"}), "n1", base["aud"], jwks=jwks)
    with pytest.raises(ValueError, match="audience"):
        auth_mod.verify_google_id_token(_sign_id_token(priv, {**base, "aud": "bad"}), "n1", base["aud"], jwks=jwks)
    with pytest.raises(ValueError, match="expired"):
        auth_mod.verify_google_id_token(_sign_id_token(priv, {**base, "exp": int(time.time()) - 5}), "n1", base["aud"], jwks=jwks)


def test_email_register_verify_login_reset_and_linking(isolated_env, monkeypatch):
    sent_emails = []
    monkeypatch.setattr("app.main.send_transactional_email", lambda to_email, subject, html_body: (sent_emails.append((to_email, subject, html_body)) or True))
    client = TestClient(app)

    # Weak password rejected
    weak = client.post("/api/auth/register", json={"name": "Alice", "email": "alice@example.com", "password": "short", "confirm_password": "short", "accept_terms": True})
    assert weak.status_code == 400

    # Valid registration
    reg = client.post("/api/auth/register", json={"name": "Alice", "email": "alice@example.com", "password": "StrongPassword123", "confirm_password": "StrongPassword123", "accept_terms": True})
    assert reg.status_code == 201
    data = reg.json()
    csrf_a = data["csrf_token"]
    assert data["user"]["email_verified"] is False
    assert data["user"]["onboarding_completed"] is False

    # Password is never stored plaintext
    raw = db_mod.find_user_by_email("alice@example.com")
    assert raw["password_hash"].startswith("pbkdf2_sha256$")
    assert "StrongPassword123" not in raw["password_hash"]

    # Duplicate email rejected
    dup = client.post("/api/auth/register", json={"name": "Alice2", "email": "ALICE@example.com", "password": "StrongPassword123", "confirm_password": "StrongPassword123", "accept_terms": True})
    assert dup.status_code == 409

    # Verify email using single-use token from email body
    v_html = sent_emails[-1][2]
    v_tok = parse_qs(urlparse(v_html.split("href='")[1].split("'")[0]).query)["verify_token"][0]
    assert client.post("/api/auth/verify-email", json={"token": v_tok}).status_code == 200
    # Replayed token rejected
    assert client.post("/api/auth/verify-email", json={"token": v_tok}).status_code == 400
    assert client.get("/api/auth/status").json()["user"]["email_verified"] is True

    # Create portfolio before testing Google link preservation
    p_res = client.post("/api/workspace/portfolios", json={"name": "Alice Pre-Link", "clone_sample": True}, headers={"X-CSRF-Token": csrf_a})
    assert p_res.status_code == 201
    p_id = p_res.json()["id"]

    # Onboarding completion persists
    assert client.patch("/api/workspace/onboarding", json={"completed": True}, headers={"X-CSRF-Token": csrf_a}).status_code == 200
    assert client.get("/api/auth/status").json()["user"]["onboarding_completed"] is True

    # Google sign-in with matching email MUST NOT auto-merge -> returns link_token
    priv, jwks = _make_rsa_keypair_and_jwks()
    g_client = TestClient(app)
    cb = _sign_in_as_google(g_client, monkeypatch, priv, jwks, "google-alice-sub", "alice@example.com", "Alice G")
    assert cb.status_code == 302
    assert "link_token=" in cb.headers["location"]
    link_token = parse_qs(urlparse(cb.headers["location"]).query)["link_token"][0]

    # Wrong password fails linking
    assert g_client.post("/api/auth/link-google", json={"link_token": link_token, "password": "WrongPassword123"}).status_code == 401
    # Valid password completes linking and preserves Alice's portfolio
    linked = g_client.post("/api/auth/link-google", json={"link_token": link_token, "password": "StrongPassword123"})
    assert linked.status_code == 200
    assert set(linked.json()["user"]["auth_methods"]) == {"google", "password"}
    ws = g_client.get("/api/workspace").json()
    assert any(p["id"] == p_id for p in ws["portfolios"])

    # Forgot password returns generic message even for unknown email (no enumeration)
    f_unknown = client.post("/api/auth/forgot-password", json={"email": "nobody@example.com"})
    f_known = client.post("/api/auth/forgot-password", json={"email": "alice@example.com"})
    assert f_unknown.status_code == 200 and f_known.status_code == 200
    assert f_unknown.json()["message"] == f_known.json()["message"]

    # Reset password invalidates existing sessions
    r_html = sent_emails[-1][2]
    r_tok = parse_qs(urlparse(r_html.split("href='")[1].split("'")[0]).query)["reset_token"][0]
    reset = client.post("/api/auth/reset-password", json={"token": r_tok, "password": "NewStrongPassword9", "confirm_password": "NewStrongPassword9"})
    assert reset.status_code == 200
    assert client.post("/api/auth/reset-password", json={"token": r_tok, "password": "NewStrongPassword9", "confirm_password": "NewStrongPassword9"}).status_code == 400
    assert g_client.get("/api/workspace").status_code == 401

    # Login with old password fails; new password succeeds
    assert client.post("/api/auth/login", json={"email": "alice@example.com", "password": "StrongPassword123"}).status_code == 401
    login_ok = client.post("/api/auth/login", json={"email": "alice@example.com", "password": "NewStrongPassword9"})
    assert login_ok.status_code == 200
    new_csrf = login_ok.json()["csrf_token"]

    # Delete account requires password reauthentication
    assert client.request("DELETE", "/api/account", json={"current_password": "Wrong"}, headers={"X-CSRF-Token": new_csrf}).status_code == 401
    assert client.request("DELETE", "/api/account", json={"current_password": "NewStrongPassword9"}, headers={"X-CSRF-Token": new_csrf}).status_code == 200
    assert client.get("/api/workspace").status_code == 401


def test_cross_user_isolation_and_rate_limiting(isolated_env, monkeypatch):
    priv, jwks = _make_rsa_keypair_and_jwks()
    a = TestClient(app)
    b = TestClient(app)

    _sign_in_as_google(a, monkeypatch, priv, jwks, "sub-a", "a@example.com", "Alice")
    _sign_in_as_google(b, monkeypatch, priv, jwks, "sub-b", "b@example.com", "Bob")
    csrf_a = a.get("/api/auth/status").json()["csrf_token"]
    csrf_b = b.get("/api/auth/status").json()["csrf_token"]

    # Google-only user can set an initial password in Security settings
    set_pw = a.post("/api/account/password", json={"new_password": "GoogleUserPass123", "confirm_password": "GoogleUserPass123"}, headers={"X-CSRF-Token": csrf_a})
    assert set_pw.status_code == 200
    csrf_a = set_pw.json()["csrf_token"]
    assert set_pw.json()["user"]["has_password"] is True

    # User A creates portfolio, scenario, optimization
    pid = a.post("/api/workspace/portfolios", json={"name": "A Core", "clone_sample": True}, headers={"X-CSRF-Token": csrf_a}).json()["id"]
    sid = a.post("/api/workspace/scenarios", json={"name": "A Stress", "scenario_id": "custom", "shocks": {"oil_pct": 30}}, headers={"X-CSRF-Token": csrf_a}).json()["id"]
    assert a.post("/api/workspace/optimizations", json={"portfolio_name": "A Core", "constraints": {"max_w": 0.35}, "summary": {"sharpe": 0.43}}, headers={"X-CSRF-Token": csrf_a}).status_code == 201

    # User B cannot see, edit, duplicate, or delete User A's records
    ws_b = b.get("/api/workspace").json()
    assert ws_b["portfolios"] == [] and ws_b["saved_scenarios"] == [] and ws_b["optimization_history"] == []
    assert b.patch(f"/api/workspace/portfolios/{pid}", json={"name": "Steal"}, headers={"X-CSRF-Token": csrf_b}).status_code == 404
    assert b.post(f"/api/workspace/portfolios/{pid}/duplicate", headers={"X-CSRF-Token": csrf_b}).status_code == 404
    assert b.delete(f"/api/workspace/portfolios/{pid}", headers={"X-CSRF-Token": csrf_b}).status_code == 404
    assert b.delete(f"/api/workspace/scenarios/{sid}", headers={"X-CSRF-Token": csrf_b}).status_code == 404

    # Login rate limit triggers 429 after 12 attempts
    rl = TestClient(app)
    statuses = [rl.post("/api/auth/login", json={"email": "nope@example.com", "password": "BadPassword1"}).status_code for _ in range(13)]
    assert 429 in statuses


def test_q17_real_data_status_clean_workspace_holdings_and_distinct_risk(isolated_env, monkeypatch):
    from app import data as data_mod
    from app import market_data as mkt_mod

    # Ensure real market data endpoint reports genuine data (never silent synthetic)
    monkeypatch.setenv("CHRONOS_DATA_MODE", "real")
    monkeypatch.setenv("CHRONOS_ALLOW_NETWORK_FETCH", "0")
    data_mod.reset_market_data_cache()
    client = TestClient(app)
    st = client.get("/api/market/status")
    assert st.status_code == 200
    st_json = st.json()
    assert st_json["is_synthetic"] is False
    assert st_json["trading_days"] >= 200
    assert "Yahoo" in st_json["provider"]

    # When cache missing & network disabled -> honest Data Unavailable (NOT synthetic)
    monkeypatch.setattr(mkt_mod, "read_cache_file", lambda path=None: None)
    data_mod._CACHE_STATE["dates"] = None
    unavail = client.get("/api/market/status").json()
    assert unavail["data_status"] == "Data Unavailable"
    assert unavail["is_synthetic"] is False
    assert client.get("/api/data/summary").status_code == 503

    # Restore real cache
    monkeypatch.undo()
    monkeypatch.setenv("CHRONOS_DB_PATH", isolated_env)
    monkeypatch.setenv("CHRONOS_DATA_MODE", "real")
    monkeypatch.setenv("CHRONOS_ALLOW_NETWORK_FETCH", "0")
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-client-id.apps.googleusercontent.com")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "test-client-secret-value")
    monkeypatch.setenv("GOOGLE_REDIRECT_URI", "http://testserver/api/auth/google/callback")
    monkeypatch.setenv("FRONTEND_URL", "http://localhost:5173")
    monkeypatch.setenv("COOKIE_SECURE", "false")
    data_mod.reset_market_data_cache()

    priv, jwks = _make_rsa_keypair_and_jwks()
    ua = TestClient(app)
    ub = TestClient(app)
    _sign_in_as_google(ua, monkeypatch, priv, jwks, "q17-a", "qa@example.com", "Quant A")
    _sign_in_as_google(ub, monkeypatch, priv, jwks, "q17-b", "qb@example.com", "Quant B")
    csrf_a = ua.get("/api/auth/status").json()["csrf_token"]
    csrf_b = ub.get("/api/auth/status").json()["csrf_token"]

    # New users start with 0 portfolios and empty watchlist
    ws_a0 = ua.get("/api/workspace").json()
    assert ws_a0["portfolios"] == [] and ws_a0["watchlists"] == []

    # User A: Banking-heavy quantity portfolio
    pa = ua.post("/api/workspace/portfolios", json={
        "name": "Banks Heavy",
        "base_currency": "INR",
        "holdings": [
            {"symbol": "HDFCBANK", "mode": "quantity", "quantity": 100, "avg_buy_price": 800},
            {"symbol": "SBIN", "mode": "quantity", "quantity": 50},
        ],
    }, headers={"X-CSRF-Token": csrf_a})
    assert pa.status_code == 201
    pa_w = pa.json()["weights"]
    assert pa_w["HDFCBANK"] > 0 and pa_w["SBIN"] > 0 and pa_w["GOLD"] == 0

    # User B: IT + Gold weight-only portfolio
    pb = ub.post("/api/workspace/portfolios", json={
        "name": "IT & Gold",
        "base_currency": "INR",
        "holdings": [
            {"symbol": "TCS", "mode": "weight", "weight": 50},
            {"symbol": "GOLD", "mode": "weight", "weight": 50},
        ],
    }, headers={"X-CSRF-Token": csrf_b})
    assert pb.status_code == 201
    pb_w = pb.json()["weights"]
    assert abs(pb_w["TCS"] - 0.5) < 0.01 and abs(pb_w["GOLD"] - 0.5) < 0.01

    # Risk calculations MUST differ for User A vs User B
    sim_a = ua.post("/api/simulate", json={"weights": pa_w, "n_paths": 1000, "horizon_days": 126, "model": "student_t", "seed": 42}).json()
    sim_b = ub.post("/api/simulate", json={"weights": pb_w, "n_paths": 1000, "horizon_days": 126, "model": "student_t", "seed": 42}).json()
    assert sim_a["var_95"] != sim_b["var_95"]

    sc_a = ua.post("/api/scenarios/run", json={"scenario_id": "banking_crisis", "weights": pa_w}).json()
    sc_b = ub.post("/api/scenarios/run", json={"scenario_id": "banking_crisis", "weights": pb_w}).json()
    assert sc_a["portfolio_total_pct"] < sc_b["portfolio_total_pct"]

    # Watchlist isolation
    assert ua.post("/api/workspace/watchlist", json={"symbol": "TATAMOTORS"}, headers={"X-CSRF-Token": csrf_a}).status_code == 201
    assert [w["symbol"] for w in ua.get("/api/workspace").json()["watchlists"]] == ["TATAMOTORS"]
    assert ub.get("/api/workspace").json()["watchlists"] == []
    assert ua.delete("/api/workspace/watchlist/TATAMOTORS", headers={"X-CSRF-Token": csrf_a}).status_code == 200
    assert ua.get("/api/workspace").json()["watchlists"] == []
