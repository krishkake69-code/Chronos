from __future__ import annotations
import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Any, Dict, Optional, Tuple
from urllib.parse import urlencode

import httpx
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from fastapi import HTTPException, Request, Response

from .db import delete_session, get_session_with_user

SESSION_COOKIE_NAME = "chronos_session"
GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ISSUERS = ("https://accounts.google.com", "accounts.google.com")

_JWKS_CACHE: Dict[str, Any] = {"keys": None, "fetched_at": 0.0}
_JWKS_TTL_SECONDS = 3600


def get_oauth_config() -> Dict[str, Any]:
    client_id = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
    client_secret = os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
    redirect_uri = os.environ.get("GOOGLE_REDIRECT_URI", "").strip()
    frontend_url = os.environ.get("FRONTEND_URL", "http://localhost:5173").strip().rstrip("/")
    secure_env = os.environ.get("COOKIE_SECURE", "").strip().lower()
    if secure_env in ("true", "1", "yes"):
        cookie_secure = True
    elif secure_env in ("false", "0", "no"):
        cookie_secure = False
    else:
        cookie_secure = frontend_url.startswith("https://")
    return {
        "client_id": client_id,
        "client_secret": client_secret,
        "redirect_uri": redirect_uri,
        "frontend_url": frontend_url,
        "cookie_secure": cookie_secure,
    }


def is_google_oauth_configured() -> bool:
    cfg = get_oauth_config()
    return bool(cfg["client_id"] and cfg["client_secret"] and cfg["redirect_uri"])


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    pad = "=" * ((4 - len(data) % 4) % 4)
    return base64.urlsafe_b64decode(data + pad)


def generate_pkce_pair() -> Tuple[str, str]:
    verifier = secrets.token_urlsafe(48)
    challenge = _b64url_encode(hashlib.sha256(verifier.encode("ascii")).digest())
    return verifier, challenge


def build_google_auth_url(state: str, nonce: str, code_challenge: str) -> str:
    cfg = get_oauth_config()
    params = {
        "client_id": cfg["client_id"],
        "redirect_uri": cfg["redirect_uri"],
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "nonce": nonce,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        "prompt": "select_account",
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


def fetch_google_jwks(force_refresh: bool = False) -> Dict[str, Any]:
    now = time.time()
    if not force_refresh and _JWKS_CACHE["keys"] and (now - _JWKS_CACHE["fetched_at"] < _JWKS_TTL_SECONDS):
        return _JWKS_CACHE["keys"]
    with httpx.Client(timeout=10.0) as client:
        resp = client.get(GOOGLE_JWKS_URL)
        resp.raise_for_status()
        jwks = resp.json()
    _JWKS_CACHE["keys"] = jwks
    _JWKS_CACHE["fetched_at"] = now
    return jwks


def _rsa_key_from_jwk(jwk: Dict[str, Any]) -> rsa.RSAPublicKey:
    n_bytes = _b64url_decode(jwk["n"])
    e_bytes = _b64url_decode(jwk["e"])
    n_int = int.from_bytes(n_bytes, byteorder="big")
    e_int = int.from_bytes(e_bytes, byteorder="big")
    return rsa.RSAPublicNumbers(e_int, n_int).public_key()


def verify_google_id_token(
    id_token: str,
    expected_nonce: str,
    expected_audience: str,
    jwks: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Cryptographically verifies Google OIDC RS256 ID token and standard claims."""
    parts = (id_token or "").split(".")
    if len(parts) != 3:
        raise ValueError("Malformed ID token")
    header_b64, payload_b64, sig_b64 = parts
    try:
        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        signature = _b64url_decode(sig_b64)
    except Exception as exc:
        raise ValueError("Invalid base64/JSON encoding in ID token") from exc

    if header.get("alg") != "RS256":
        raise ValueError("Unsupported ID token algorithm")
    kid = header.get("kid")
    if not kid:
        raise ValueError("Missing key identifier (kid) in ID token")

    key_set = jwks if jwks is not None else fetch_google_jwks()
    jwk = next((k for k in key_set.get("keys", []) if k.get("kid") == kid and k.get("kty") == "RSA"), None)
    if jwk is None and jwks is None:
        key_set = fetch_google_jwks(force_refresh=True)
        jwk = next((k for k in key_set.get("keys", []) if k.get("kid") == kid and k.get("kty") == "RSA"), None)
    if jwk is None:
        raise ValueError("Matching RSA signing key not found in JWKS")

    pub_key = _rsa_key_from_jwk(jwk)
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    try:
        pub_key.verify(signature, signing_input, padding.PKCS1v15(), hashes.SHA256())
    except InvalidSignature as exc:
        raise ValueError("ID token signature verification failed") from exc

    if payload.get("iss") not in GOOGLE_ISSUERS:
        raise ValueError("Invalid ID token issuer")
    aud = payload.get("aud")
    if aud != expected_audience:
        raise ValueError("Invalid ID token audience")
    now = time.time()
    exp = payload.get("exp")
    if not isinstance(exp, (int, float)) or exp <= now:
        raise ValueError("ID token has expired")
    if not hmac.compare_digest(str(payload.get("nonce", "")), str(expected_nonce)):
        raise ValueError("ID token nonce mismatch")
    sub = payload.get("sub")
    if not sub or not isinstance(sub, str):
        raise ValueError("ID token missing subject identifier")

    return payload


def exchange_code_for_tokens(code: str, code_verifier: str) -> Dict[str, Any]:
    cfg = get_oauth_config()
    with httpx.Client(timeout=10.0) as client:
        resp = client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": cfg["client_id"],
                "client_secret": cfg["client_secret"],
                "redirect_uri": cfg["redirect_uri"],
                "grant_type": "authorization_code",
                "code_verifier": code_verifier,
            },
        )
        resp.raise_for_status()
        return resp.json()


def set_session_cookie(response: Response, session_id: str, max_age: int = 7 * 86400) -> None:
    cfg = get_oauth_config()
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=session_id,
        max_age=max_age,
        httponly=True,
        samesite="lax",
        secure=cfg["cookie_secure"],
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    cfg = get_oauth_config()
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        httponly=True,
        samesite="lax",
        secure=cfg["cookie_secure"],
    )


def get_optional_session(request: Request) -> Optional[Dict[str, Any]]:
    sid = request.cookies.get(SESSION_COOKIE_NAME, "")
    if not sid:
        return None
    return get_session_with_user(sid)


def require_authenticated_session(request: Request) -> Dict[str, Any]:
    data = get_optional_session(request)
    if not data:
        raise HTTPException(status_code=401, detail="Authentication required.")
    return data


def require_csrf(request: Request, auth_data: Dict[str, Any]) -> None:
    header_token = request.headers.get("X-CSRF-Token", "")
    expected = auth_data["session"]["csrf_token"]
    if not header_token or not hmac.compare_digest(header_token, expected):
        raise HTTPException(status_code=403, detail="Invalid or missing CSRF token.")


def logout_session(request: Request, response: Response) -> None:
    sid = request.cookies.get(SESSION_COOKIE_NAME, "")
    if sid:
        delete_session(sid)
    clear_session_cookie(response)


# --- Password Hashing (PBKDF2-HMAC-SHA256, 100k iterations, unique 16-byte salt) ---
PBKDF2_ITERATIONS = 100_000


def validate_password_strength(password: str) -> Optional[str]:
    if not password or len(password) < 10:
        return "Password must be at least 10 characters long."
    if len(password) > 128:
        return "Password must be at most 128 characters long."
    if not any(c.isupper() for c in password):
        return "Password must include at least one uppercase letter."
    if not any(c.islower() for c in password):
        return "Password must include at least one lowercase letter."
    if not any(c.isdigit() for c in password):
        return "Password must include at least one number."
    return None


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${_b64url_encode(salt)}${_b64url_encode(dk)}"


def verify_password(password: str, stored_hash: Optional[str]) -> bool:
    if not stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 4 or parts[0] != "pbkdf2_sha256":
        return False
    try:
        iterations = int(parts[1])
        salt = _b64url_decode(parts[2])
        expected = _b64url_decode(parts[3])
    except Exception:
        return False
    actual = hashlib.pbkdf2_hmac("sha256", (password or "").encode("utf-8"), salt, iterations)
    return hmac.compare_digest(actual, expected)


# Dummy hash for constant-time login checks when email is not registered
DUMMY_PASSWORD_HASH = hash_password("ChronosDummyPassword1!")


# --- Transactional Email (Resend API; never fakes delivery when unconfigured) ---
def is_email_delivery_configured() -> bool:
    return bool(os.environ.get("RESEND_API_KEY", "").strip() and os.environ.get("EMAIL_FROM", "").strip())


def send_transactional_email(to_email: str, subject: str, html_body: str) -> bool:
    api_key = os.environ.get("RESEND_API_KEY", "").strip()
    sender = os.environ.get("EMAIL_FROM", "").strip()
    if not api_key or not sender:
        return False
    try:
        with httpx.Client(timeout=10.0) as client:
            resp = client.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                json={"from": sender, "to": [to_email], "subject": subject, "html": html_body},
            )
            return 200 <= resp.status_code < 300
    except Exception:
        return False
