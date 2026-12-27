from __future__ import annotations
import hashlib
import json
import os
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "chronos.db"

MAX_PORTFOLIOS_PER_USER = 25
MAX_SCENARIOS_PER_USER = 50
MAX_SIMULATIONS_PER_USER = 100
MAX_OPTIMIZATIONS_PER_USER = 50
SESSION_TTL_DAYS = 7
OAUTH_STATE_TTL_MINUTES = 10


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _db_path() -> Path:
    env_path = os.environ.get("CHRONOS_DB_PATH")
    if env_path:
        p = Path(env_path)
        p.parent.mkdir(parents=True, exist_ok=True)
        return p
    return DEFAULT_DB_PATH


def _conn() -> sqlite3.Connection:
    conn = sqlite3.connect(_db_path())
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db() -> None:
    """Idempotent database schema & migration runner."""
    with _conn() as conn:
        conn.execute(
            """CREATE TABLE IF NOT EXISTS schema_migrations (
                version TEXT PRIMARY KEY,
                applied_at TEXT NOT NULL
            )"""
        )
        conn.execute(
            """CREATE TABLE IF NOT EXISTS runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT NOT NULL,
                label TEXT NOT NULL,
                payload TEXT NOT NULL,
                created_at TEXT NOT NULL
            )"""
        )
        applied = {
            row["version"]
            for row in conn.execute("SELECT version FROM schema_migrations").fetchall()
        }
        if "0001_multi_user_workspace" not in applied:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    google_sub TEXT UNIQUE NOT NULL,
                    email TEXT NOT NULL,
                    name TEXT NOT NULL,
                    picture TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    csrf_token TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
                CREATE TABLE IF NOT EXISTS oauth_states (
                    state TEXT PRIMARY KEY,
                    code_verifier TEXT NOT NULL,
                    nonce TEXT NOT NULL,
                    redirect_to TEXT NOT NULL,
                    expires_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS portfolios (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    weights_json TEXT NOT NULL,
                    is_active INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_portfolios_user ON portfolios(user_id);
                CREATE TABLE IF NOT EXISTS saved_scenarios (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    name TEXT NOT NULL,
                    scenario_id TEXT NOT NULL,
                    shocks_json TEXT NOT NULL,
                    last_result_json TEXT,
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_scenarios_user ON saved_scenarios(user_id);
                CREATE TABLE IF NOT EXISTS simulation_history (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    model TEXT NOT NULL,
                    n_paths INTEGER NOT NULL,
                    horizon_days INTEGER NOT NULL,
                    seed INTEGER NOT NULL,
                    portfolio_name TEXT NOT NULL DEFAULT '',
                    summary_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_sim_history_user ON simulation_history(user_id);
                CREATE TABLE IF NOT EXISTS user_preferences (
                    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                    default_model TEXT NOT NULL DEFAULT 'student_t',
                    default_horizon INTEGER NOT NULL DEFAULT 252,
                    last_module TEXT NOT NULL DEFAULT 'overview',
                    updated_at TEXT NOT NULL
                );
                """
            )
            conn.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)",
                ("0001_multi_user_workspace", _now_iso()),
            )

        if "0002_auth_onboarding" not in applied:
            cols = {r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
            if "email_normalized" not in cols:
                conn.execute("ALTER TABLE users ADD COLUMN email_normalized TEXT")
            if "password_hash" not in cols:
                conn.execute("ALTER TABLE users ADD COLUMN password_hash TEXT")
            if "email_verified" not in cols:
                conn.execute("ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0")
            if "onboarding_completed" not in cols:
                conn.execute("ALTER TABLE users ADD COLUMN onboarding_completed INTEGER NOT NULL DEFAULT 0")
            if "onboarding_skipped" not in cols:
                conn.execute("ALTER TABLE users ADD COLUMN onboarding_skipped INTEGER NOT NULL DEFAULT 0")

            conn.execute("UPDATE users SET email_normalized = lower(email), email_verified = 1 WHERE email_normalized IS NULL")
            conn.executescript(
                """
                CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_norm ON users(email_normalized);
                CREATE TABLE IF NOT EXISTS auth_identities (
                    provider TEXT NOT NULL,
                    subject TEXT NOT NULL,
                    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (provider, subject)
                );
                INSERT OR IGNORE INTO auth_identities (provider, subject, user_id, created_at)
                SELECT 'google', google_sub, id, created_at FROM users WHERE google_sub NOT LIKE 'local:%';
                CREATE TABLE IF NOT EXISTS auth_tokens (
                    token_hash TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    purpose TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    used_at TEXT,
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id);
                CREATE TABLE IF NOT EXISTS pending_google_links (
                    token_hash TEXT PRIMARY KEY,
                    google_sub TEXT NOT NULL,
                    email TEXT NOT NULL,
                    name TEXT NOT NULL,
                    picture TEXT NOT NULL DEFAULT '',
                    expires_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS rate_limits (
                    bucket TEXT PRIMARY KEY,
                    count INTEGER NOT NULL,
                    reset_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS optimization_history (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    portfolio_name TEXT NOT NULL DEFAULT '',
                    constraints_json TEXT NOT NULL,
                    summary_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_opt_history_user ON optimization_history(user_id);
                """
            )
            conn.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)",
                ("0002_auth_onboarding", _now_iso()),
            )

        if "0003_market_data_holdings" not in applied:
            pcols = {r["name"] for r in conn.execute("PRAGMA table_info(portfolios)").fetchall()}
            if "base_currency" not in pcols:
                conn.execute("ALTER TABLE portfolios ADD COLUMN base_currency TEXT NOT NULL DEFAULT 'INR'")
            if "holdings_json" not in pcols:
                conn.execute("ALTER TABLE portfolios ADD COLUMN holdings_json TEXT NOT NULL DEFAULT '[]'")
            if "source" not in pcols:
                conn.execute("ALTER TABLE portfolios ADD COLUMN source TEXT NOT NULL DEFAULT 'user'")
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS watchlists (
                    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    symbol TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (user_id, symbol)
                );
                CREATE INDEX IF NOT EXISTS idx_watchlists_user ON watchlists(user_id);
                CREATE TABLE IF NOT EXISTS market_data_cache (
                    cache_key TEXT PRIMARY KEY,
                    provider TEXT NOT NULL,
                    data_status TEXT NOT NULL,
                    latest_observation_date TEXT,
                    fetched_at TEXT NOT NULL,
                    payload_json TEXT NOT NULL
                );
                """
            )
            conn.execute(
                "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)",
                ("0003_market_data_holdings", _now_iso()),
            )
        conn.commit()


init_db()


def _format_user_row(conn: sqlite3.Connection, row: sqlite3.Row) -> Dict[str, Any]:
    methods = [
        r["provider"]
        for r in conn.execute("SELECT provider FROM auth_identities WHERE user_id = ? ORDER BY provider", (row["id"],)).fetchall()
    ]
    has_pw = bool(row["password_hash"])
    if has_pw and "password" not in methods:
        methods.append("password")
    return {
        "id": row["id"],
        "email": row["email"],
        "name": row["name"],
        "picture": row["picture"] or "",
        "email_verified": bool(row["email_verified"]),
        "onboarding_completed": bool(row["onboarding_completed"]),
        "onboarding_skipped": bool(row["onboarding_skipped"]),
        "has_password": has_pw,
        "auth_methods": methods,
        "created_at": row["created_at"],
    }


# --- Legacy audit/runs helpers (scoped to authenticated endpoint only) ---
def save_run(kind: str, label: str, payload: Dict[str, Any]) -> int:
    init_db()
    with _conn() as conn:
        cur = conn.execute(
            "INSERT INTO runs (kind, label, payload, created_at) VALUES (?, ?, ?, ?)",
            (kind, label, json.dumps(payload), _now_iso()),
        )
        conn.commit()
        return int(cur.lastrowid)


def list_runs(limit: int = 20) -> List[Dict[str, Any]]:
    init_db()
    with _conn() as conn:
        rows = conn.execute(
            "SELECT id, kind, label, created_at FROM runs ORDER BY id DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return [
        {"id": r["id"], "kind": r["kind"], "label": r["label"], "created_at": r["created_at"]}
        for r in rows
    ]


# --- Users & Identities ---
def find_user_by_email(email: str) -> Optional[Dict[str, Any]]:
    init_db()
    norm = (email or "").strip().lower()
    if not norm:
        return None
    with _conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE email_normalized = ?", (norm,)).fetchone()
        return dict(row) if row else None


def find_user_by_id(user_id: str) -> Optional[Dict[str, Any]]:
    init_db()
    with _conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return _format_user_row(conn, row) if row else None


def find_user_raw_by_id(user_id: str) -> Optional[Dict[str, Any]]:
    init_db()
    with _conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return dict(row) if row else None


def find_user_by_google_sub(google_sub: str) -> Optional[Dict[str, Any]]:
    init_db()
    with _conn() as conn:
        ident = conn.execute(
            "SELECT user_id FROM auth_identities WHERE provider = 'google' AND subject = ?",
            (google_sub,),
        ).fetchone()
        if ident:
            row = conn.execute("SELECT * FROM users WHERE id = ?", (ident["user_id"],)).fetchone()
            return _format_user_row(conn, row) if row else None
        row = conn.execute("SELECT * FROM users WHERE google_sub = ?", (google_sub,)).fetchone()
        return _format_user_row(conn, row) if row else None


def upsert_google_user(google_sub: str, email: str, name: str, picture: str = "") -> Dict[str, Any]:
    init_db()
    now = _now_iso()
    clean_email = (email or "").strip()[:254]
    norm_email = clean_email.lower()
    clean_name = (name or clean_email.split("@")[0] or "User").strip()[:120]
    clean_picture = (picture or "").strip()[:512]
    with _conn() as conn:
        ident = conn.execute(
            "SELECT user_id FROM auth_identities WHERE provider = 'google' AND subject = ?",
            (google_sub,),
        ).fetchone()
        existing = conn.execute("SELECT * FROM users WHERE id = ?", (ident["user_id"],)).fetchone() if ident else conn.execute(
            "SELECT * FROM users WHERE google_sub = ?", (google_sub,)
        ).fetchone()
        if existing:
            conn.execute(
                "UPDATE users SET email = ?, email_normalized = ?, name = ?, picture = ?, email_verified = 1, updated_at = ? WHERE id = ?",
                (clean_email, norm_email, clean_name, clean_picture, now, existing["id"]),
            )
            user_id = existing["id"]
        else:
            user_id = f"usr_{secrets.token_urlsafe(12)}"
            conn.execute(
                """INSERT INTO users (id, google_sub, email, email_normalized, name, picture, email_verified, onboarding_completed, onboarding_skipped, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, 1, 0, 0, ?, ?)""",
                (user_id, google_sub, clean_email, norm_email, clean_name, clean_picture, now, now),
            )
            conn.execute(
                """INSERT OR IGNORE INTO user_preferences (user_id, default_model, default_horizon, last_module, updated_at)
                   VALUES (?, 'student_t', 252, 'overview', ?)""",
                (user_id, now),
            )
        conn.execute(
            "INSERT OR IGNORE INTO auth_identities (provider, subject, user_id, created_at) VALUES ('google', ?, ?, ?)",
            (google_sub, user_id, now),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return _format_user_row(conn, row)


def create_email_user(name: str, email: str, password_hash: str) -> Dict[str, Any]:
    init_db()
    now = _now_iso()
    user_id = f"usr_{secrets.token_urlsafe(12)}"
    clean_email = email.strip()[:254]
    norm_email = clean_email.lower()
    clean_name = name.strip()[:120]
    with _conn() as conn:
        conn.execute(
            """INSERT INTO users (id, google_sub, email, email_normalized, name, picture, password_hash, email_verified, onboarding_completed, onboarding_skipped, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, '', ?, 0, 0, 0, ?, ?)""",
            (user_id, f"local:{user_id}", clean_email, norm_email, clean_name, password_hash, now, now),
        )
        conn.execute(
            """INSERT OR IGNORE INTO user_preferences (user_id, default_model, default_horizon, last_module, updated_at)
               VALUES (?, 'student_t', 252, 'overview', ?)""",
            (user_id, now),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return _format_user_row(conn, row)


def link_google_identity(user_id: str, google_sub: str, picture: str = "") -> Dict[str, Any]:
    init_db()
    now = _now_iso()
    with _conn() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO auth_identities (provider, subject, user_id, created_at) VALUES ('google', ?, ?, ?)",
            (google_sub, user_id, now),
        )
        if picture:
            conn.execute(
                "UPDATE users SET picture = CASE WHEN picture = '' THEN ? ELSE picture END, email_verified = 1, updated_at = ? WHERE id = ?",
                (picture[:512], now, user_id),
            )
        else:
            conn.execute("UPDATE users SET email_verified = 1, updated_at = ? WHERE id = ?", (now, user_id))
        conn.commit()
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return _format_user_row(conn, row)


def set_user_password(user_id: str, password_hash: str) -> None:
    init_db()
    with _conn() as conn:
        conn.execute(
            "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
            (password_hash, _now_iso(), user_id),
        )
        conn.commit()


def mark_email_verified(user_id: str) -> None:
    init_db()
    with _conn() as conn:
        conn.execute(
            "UPDATE users SET email_verified = 1, updated_at = ? WHERE id = ?",
            (_now_iso(), user_id),
        )
        conn.commit()


def update_user_profile(user_id: str, name: str) -> Optional[Dict[str, Any]]:
    init_db()
    with _conn() as conn:
        conn.execute(
            "UPDATE users SET name = ?, updated_at = ? WHERE id = ?",
            (name.strip()[:120], _now_iso(), user_id),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return _format_user_row(conn, row) if row else None


def update_onboarding_status(user_id: str, completed: Optional[bool] = None, skipped: Optional[bool] = None) -> Optional[Dict[str, Any]]:
    init_db()
    with _conn() as conn:
        cur = conn.execute("SELECT onboarding_completed, onboarding_skipped FROM users WHERE id = ?", (user_id,)).fetchone()
        if not cur:
            return None
        new_c = cur["onboarding_completed"] if completed is None else (1 if completed else 0)
        new_s = cur["onboarding_skipped"] if skipped is None else (1 if skipped else 0)
        conn.execute(
            "UPDATE users SET onboarding_completed = ?, onboarding_skipped = ?, updated_at = ? WHERE id = ?",
            (new_c, new_s, _now_iso(), user_id),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return _format_user_row(conn, row) if row else None


# --- Single-use Auth Tokens (hashed at rest) ---
def create_auth_token(user_id: str, purpose: str, ttl_minutes: int = 60) -> str:
    init_db()
    raw = secrets.token_urlsafe(32)
    th = _hash_token(raw)
    now = datetime.now(timezone.utc)
    exp = (now + timedelta(minutes=ttl_minutes)).isoformat()
    with _conn() as conn:
        conn.execute("DELETE FROM auth_tokens WHERE expires_at < ?", (now.isoformat(),))
        conn.execute(
            "INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, NULL, ?)",
            (th, user_id, purpose, exp, now.isoformat()),
        )
        conn.commit()
    return raw


def consume_auth_token(raw_token: str, purpose: str) -> Optional[str]:
    if not raw_token:
        return None
    init_db()
    th = _hash_token(raw_token)
    now = _now_iso()
    with _conn() as conn:
        row = conn.execute(
            "SELECT user_id, expires_at, used_at FROM auth_tokens WHERE token_hash = ? AND purpose = ?",
            (th, purpose),
        ).fetchone()
        if not row or row["used_at"] is not None or row["expires_at"] <= now:
            return None
        conn.execute("UPDATE auth_tokens SET used_at = ? WHERE token_hash = ?", (now, th))
        conn.commit()
        return str(row["user_id"])


def create_pending_google_link(google_sub: str, email: str, name: str, picture: str = "") -> str:
    init_db()
    raw = secrets.token_urlsafe(32)
    th = _hash_token(raw)
    now = datetime.now(timezone.utc)
    exp = (now + timedelta(minutes=15)).isoformat()
    with _conn() as conn:
        conn.execute("DELETE FROM pending_google_links WHERE expires_at < ?", (now.isoformat(),))
        conn.execute(
            """INSERT INTO pending_google_links (token_hash, google_sub, email, name, picture, expires_at)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (th, google_sub, email.strip()[:254], name.strip()[:120], (picture or "")[:512], exp),
        )
        conn.commit()
    return raw


def consume_pending_google_link(raw_token: str, delete: bool = True) -> Optional[Dict[str, Any]]:
    if not raw_token:
        return None
    init_db()
    th = _hash_token(raw_token)
    now = _now_iso()
    with _conn() as conn:
        row = conn.execute("SELECT * FROM pending_google_links WHERE token_hash = ?", (th,)).fetchone()
        if not row or row["expires_at"] <= now:
            if row:
                conn.execute("DELETE FROM pending_google_links WHERE token_hash = ?", (th,))
                conn.commit()
            return None
        if delete:
            conn.execute("DELETE FROM pending_google_links WHERE token_hash = ?", (th,))
            conn.commit()
        return dict(row)


# --- Rate Limiting ---
def check_rate_limit(bucket: str, limit: int, window_seconds: int = 300) -> bool:
    init_db()
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()
    with _conn() as conn:
        row = conn.execute("SELECT count, reset_at FROM rate_limits WHERE bucket = ?", (bucket,)).fetchone()
        if not row or row["reset_at"] <= now_iso:
            reset_at = (now + timedelta(seconds=window_seconds)).isoformat()
            conn.execute(
                "INSERT INTO rate_limits (bucket, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count = 1, reset_at = excluded.reset_at",
                (bucket, reset_at),
            )
            conn.commit()
            return True
        if row["count"] >= limit:
            return False
        conn.execute("UPDATE rate_limits SET count = count + 1 WHERE bucket = ?", (bucket,))
        conn.commit()
        return True


# --- OAuth State ---
def create_oauth_state(code_verifier: str, nonce: str, redirect_to: str = "/") -> str:
    init_db()
    state = secrets.token_urlsafe(32)
    expires_at = (datetime.now(timezone.utc) + timedelta(minutes=OAUTH_STATE_TTL_MINUTES)).isoformat()
    now = _now_iso()
    with _conn() as conn:
        conn.execute("DELETE FROM oauth_states WHERE expires_at < ?", (now,))
        conn.execute(
            "INSERT INTO oauth_states (state, code_verifier, nonce, redirect_to, expires_at) VALUES (?, ?, ?, ?, ?)",
            (state, code_verifier, nonce, redirect_to, expires_at),
        )
        conn.commit()
    return state


def consume_oauth_state(state: str) -> Optional[Dict[str, Any]]:
    init_db()
    now = _now_iso()
    with _conn() as conn:
        row = conn.execute(
            "SELECT state, code_verifier, nonce, redirect_to, expires_at FROM oauth_states WHERE state = ?",
            (state,),
        ).fetchone()
        conn.execute("DELETE FROM oauth_states WHERE state = ?", (state,))
        conn.commit()
    if not row or row["expires_at"] < now:
        return None
    return dict(row)


# --- Sessions ---
def create_session(user_id: str, ttl_days: int = SESSION_TTL_DAYS) -> Dict[str, Any]:
    init_db()
    session_id = secrets.token_urlsafe(32)
    csrf_token = secrets.token_urlsafe(24)
    now = datetime.now(timezone.utc)
    expires_at = (now + timedelta(days=ttl_days)).isoformat()
    with _conn() as conn:
        conn.execute("DELETE FROM sessions WHERE expires_at < ?", (now.isoformat(),))
        conn.execute(
            "INSERT INTO sessions (id, user_id, csrf_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
            (session_id, user_id, csrf_token, expires_at, now.isoformat()),
        )
        conn.commit()
    return {
        "id": session_id,
        "user_id": user_id,
        "csrf_token": csrf_token,
        "expires_at": expires_at,
    }


def get_session_with_user(session_id: str) -> Optional[Dict[str, Any]]:
    if not session_id:
        return None
    init_db()
    now = _now_iso()
    with _conn() as conn:
        row = conn.execute(
            """SELECT s.id AS session_id, s.csrf_token, s.expires_at, s.user_id
               FROM sessions s WHERE s.id = ?""",
            (session_id,),
        ).fetchone()
        if not row:
            return None
        if row["expires_at"] <= now:
            conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
            conn.commit()
            return None
        u_row = conn.execute("SELECT * FROM users WHERE id = ?", (row["user_id"],)).fetchone()
        if not u_row:
            return None
        user_dict = _format_user_row(conn, u_row)
    return {
        "session": {
            "id": row["session_id"],
            "user_id": row["user_id"],
            "csrf_token": row["csrf_token"],
            "expires_at": row["expires_at"],
        },
        "user": user_dict,
    }


def delete_session(session_id: str) -> None:
    if not session_id:
        return
    init_db()
    with _conn() as conn:
        conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
        conn.commit()


def delete_all_user_sessions(user_id: str, except_session_id: Optional[str] = None) -> None:
    init_db()
    with _conn() as conn:
        if except_session_id:
            conn.execute("DELETE FROM sessions WHERE user_id = ? AND id != ?", (user_id, except_session_id))
        else:
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
        conn.commit()


def delete_user_account(user_id: str) -> bool:
    init_db()
    with _conn() as conn:
        cur = conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        conn.commit()
        return cur.rowcount > 0


# --- Portfolios (strictly user_id scoped) ---
def _portfolio_row_to_dict(row: sqlite3.Row) -> Dict[str, Any]:
    keys = row.keys()
    raw_holdings = row["holdings_json"] if "holdings_json" in keys and row["holdings_json"] else "[]"
    try:
        holdings = json.loads(raw_holdings)
    except Exception:
        holdings = []
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "base_currency": row["base_currency"] if "base_currency" in keys and row["base_currency"] else "INR",
        "weights": json.loads(row["weights_json"]),
        "holdings": holdings if isinstance(holdings, list) else [],
        "source": row["source"] if "source" in keys and row["source"] else "user",
        "is_active": bool(row["is_active"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def list_portfolios(user_id: str) -> List[Dict[str, Any]]:
    init_db()
    with _conn() as conn:
        rows = conn.execute(
            "SELECT * FROM portfolios WHERE user_id = ? ORDER BY is_active DESC, updated_at DESC",
            (user_id,),
        ).fetchall()
    return [_portfolio_row_to_dict(r) for r in rows]


def create_portfolio(
    user_id: str,
    name: str,
    weights: Dict[str, float],
    description: str = "",
    base_currency: str = "INR",
    holdings: Optional[List[Dict[str, Any]]] = None,
    source: str = "user",
    set_active: bool = True,
) -> Dict[str, Any]:
    init_db()
    now = _now_iso()
    pid = f"ptf_{secrets.token_urlsafe(10)}"
    with _conn() as conn:
        count = conn.execute("SELECT COUNT(*) FROM portfolios WHERE user_id = ?", (user_id,)).fetchone()[0]
        if count >= MAX_PORTFOLIOS_PER_USER:
            raise ValueError(f"Maximum of {MAX_PORTFOLIOS_PER_USER} portfolios per account reached.")
        if set_active:
            conn.execute("UPDATE portfolios SET is_active = 0 WHERE user_id = ?", (user_id,))
        conn.execute(
            """INSERT INTO portfolios (id, user_id, name, description, base_currency, weights_json, holdings_json, source, is_active, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                pid, user_id, name.strip()[:80], description.strip()[:240],
                "USD" if base_currency == "USD" else "INR",
                json.dumps(weights), json.dumps(holdings or []),
                "sample_import" if source == "sample_import" else "user",
                1 if set_active else 0, now, now,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM portfolios WHERE id = ? AND user_id = ?", (pid, user_id)).fetchone()
    return _portfolio_row_to_dict(row)


def update_portfolio(
    user_id: str,
    portfolio_id: str,
    name: Optional[str] = None,
    description: Optional[str] = None,
    base_currency: Optional[str] = None,
    weights: Optional[Dict[str, float]] = None,
    holdings: Optional[List[Dict[str, Any]]] = None,
    is_active: Optional[bool] = None,
) -> Optional[Dict[str, Any]]:
    init_db()
    now = _now_iso()
    with _conn() as conn:
        row = conn.execute("SELECT * FROM portfolios WHERE id = ? AND user_id = ?", (portfolio_id, user_id)).fetchone()
        if not row:
            return None
        keys = row.keys()
        new_name = row["name"] if name is None else name.strip()[:80]
        new_desc = row["description"] if description is None else description.strip()[:240]
        new_ccy = (row["base_currency"] if "base_currency" in keys and row["base_currency"] else "INR") if base_currency is None else ("USD" if base_currency == "USD" else "INR")
        new_weights = row["weights_json"] if weights is None else json.dumps(weights)
        new_holdings = (row["holdings_json"] if "holdings_json" in keys and row["holdings_json"] else "[]") if holdings is None else json.dumps(holdings)
        if is_active is True:
            conn.execute("UPDATE portfolios SET is_active = 0 WHERE user_id = ?", (user_id,))
            new_active = 1
        elif is_active is False:
            new_active = 0
        else:
            new_active = row["is_active"]
        conn.execute(
            """UPDATE portfolios SET name = ?, description = ?, base_currency = ?, weights_json = ?, holdings_json = ?, is_active = ?, updated_at = ?
               WHERE id = ? AND user_id = ?""",
            (new_name, new_desc, new_ccy, new_weights, new_holdings, new_active, now, portfolio_id, user_id),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM portfolios WHERE id = ? AND user_id = ?", (portfolio_id, user_id)).fetchone()
    return _portfolio_row_to_dict(updated)


def duplicate_portfolio(user_id: str, portfolio_id: str) -> Optional[Dict[str, Any]]:
    init_db()
    with _conn() as conn:
        row = conn.execute("SELECT * FROM portfolios WHERE id = ? AND user_id = ?", (portfolio_id, user_id)).fetchone()
    if not row:
        return None
    d = _portfolio_row_to_dict(row)
    copy_name = f"{d['name'][:72]} (Copy)"
    return create_portfolio(
        user_id=user_id,
        name=copy_name,
        weights=d["weights"],
        description=d["description"],
        base_currency=d["base_currency"],
        holdings=d["holdings"],
        source=d["source"],
        set_active=True,
    )


def delete_portfolio(user_id: str, portfolio_id: str) -> bool:
    init_db()
    with _conn() as conn:
        cur = conn.execute("DELETE FROM portfolios WHERE id = ? AND user_id = ?", (portfolio_id, user_id))
        conn.commit()
        return cur.rowcount > 0


# --- Saved Scenarios ---
def _scenario_row_to_dict(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "scenario_id": row["scenario_id"],
        "shocks": json.loads(row["shocks_json"]),
        "last_result": json.loads(row["last_result_json"]) if row["last_result_json"] else None,
        "created_at": row["created_at"],
    }


def list_saved_scenarios(user_id: str) -> List[Dict[str, Any]]:
    init_db()
    with _conn() as conn:
        rows = conn.execute(
            "SELECT * FROM saved_scenarios WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
            (user_id, MAX_SCENARIOS_PER_USER),
        ).fetchall()
    return [_scenario_row_to_dict(r) for r in rows]


def create_saved_scenario(
    user_id: str,
    name: str,
    scenario_id: str,
    shocks: Dict[str, Any],
    last_result: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    init_db()
    now = _now_iso()
    sid = f"scn_{secrets.token_urlsafe(10)}"
    with _conn() as conn:
        count = conn.execute("SELECT COUNT(*) FROM saved_scenarios WHERE user_id = ?", (user_id,)).fetchone()[0]
        if count >= MAX_SCENARIOS_PER_USER:
            raise ValueError(f"Maximum of {MAX_SCENARIOS_PER_USER} saved scenarios reached.")
        conn.execute(
            """INSERT INTO saved_scenarios (id, user_id, name, scenario_id, shocks_json, last_result_json, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (sid, user_id, name.strip()[:80], scenario_id.strip()[:48], json.dumps(shocks), json.dumps(last_result) if last_result else None, now),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM saved_scenarios WHERE id = ? AND user_id = ?", (sid, user_id)).fetchone()
    return _scenario_row_to_dict(row)


def delete_saved_scenario(user_id: str, scenario_record_id: str) -> bool:
    init_db()
    with _conn() as conn:
        cur = conn.execute("DELETE FROM saved_scenarios WHERE id = ? AND user_id = ?", (scenario_record_id, user_id))
        conn.commit()
        return cur.rowcount > 0


# --- Simulation History ---
def _sim_row_to_dict(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "model": row["model"],
        "n_paths": row["n_paths"],
        "horizon_days": row["horizon_days"],
        "seed": row["seed"],
        "portfolio_name": row["portfolio_name"],
        "summary": json.loads(row["summary_json"]),
        "created_at": row["created_at"],
    }


def list_simulation_history(user_id: str) -> List[Dict[str, Any]]:
    init_db()
    with _conn() as conn:
        rows = conn.execute(
            "SELECT * FROM simulation_history WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
            (user_id, MAX_SIMULATIONS_PER_USER),
        ).fetchall()
    return [_sim_row_to_dict(r) for r in rows]


def create_simulation_history(
    user_id: str,
    model: str,
    n_paths: int,
    horizon_days: int,
    seed: int,
    portfolio_name: str,
    summary: Dict[str, Any],
) -> Dict[str, Any]:
    init_db()
    now = _now_iso()
    hid = f"sim_{secrets.token_urlsafe(10)}"
    with _conn() as conn:
        conn.execute(
            """INSERT INTO simulation_history (id, user_id, model, n_paths, horizon_days, seed, portfolio_name, summary_json, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (hid, user_id, model, int(n_paths), int(horizon_days), int(seed), portfolio_name.strip()[:80], json.dumps(summary), now),
        )
        conn.execute(
            """DELETE FROM simulation_history WHERE user_id = ? AND id NOT IN (
                   SELECT id FROM simulation_history WHERE user_id = ? ORDER BY created_at DESC LIMIT ?
               )""",
            (user_id, user_id, MAX_SIMULATIONS_PER_USER),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM simulation_history WHERE id = ? AND user_id = ?", (hid, user_id)).fetchone()
    return _sim_row_to_dict(row)


# --- Optimization History ---
def list_optimization_history(user_id: str) -> List[Dict[str, Any]]:
    init_db()
    with _conn() as conn:
        rows = conn.execute(
            "SELECT * FROM optimization_history WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
            (user_id, MAX_OPTIMIZATIONS_PER_USER),
        ).fetchall()
    return [
        {
            "id": r["id"],
            "portfolio_name": r["portfolio_name"],
            "constraints": json.loads(r["constraints_json"]),
            "summary": json.loads(r["summary_json"]),
            "created_at": r["created_at"],
        }
        for r in rows
    ]


def create_optimization_history(
    user_id: str,
    portfolio_name: str,
    constraints: Dict[str, Any],
    summary: Dict[str, Any],
) -> Dict[str, Any]:
    init_db()
    now = _now_iso()
    oid = f"opt_{secrets.token_urlsafe(10)}"
    with _conn() as conn:
        conn.execute(
            """INSERT INTO optimization_history (id, user_id, portfolio_name, constraints_json, summary_json, created_at)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (oid, user_id, portfolio_name.strip()[:80], json.dumps(constraints), json.dumps(summary), now),
        )
        conn.commit()
    return {
        "id": oid,
        "portfolio_name": portfolio_name.strip()[:80],
        "constraints": constraints,
        "summary": summary,
        "created_at": now,
    }


# --- User Preferences ---
def get_user_preferences(user_id: str) -> Dict[str, Any]:
    init_db()
    with _conn() as conn:
        row = conn.execute("SELECT * FROM user_preferences WHERE user_id = ?", (user_id,)).fetchone()
        if not row:
            now = _now_iso()
            conn.execute(
                """INSERT INTO user_preferences (user_id, default_model, default_horizon, last_module, updated_at)
                   VALUES (?, 'student_t', 252, 'overview', ?)""",
                (user_id, now),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM user_preferences WHERE user_id = ?", (user_id,)).fetchone()
    return {
        "default_model": row["default_model"],
        "default_horizon": row["default_horizon"],
        "last_module": row["last_module"],
        "updated_at": row["updated_at"],
    }


def update_user_preferences(
    user_id: str,
    default_model: Optional[str] = None,
    default_horizon: Optional[int] = None,
    last_module: Optional[str] = None,
) -> Dict[str, Any]:
    init_db()
    cur = get_user_preferences(user_id)
    now = _now_iso()
    with _conn() as conn:
        conn.execute(
            """UPDATE user_preferences
               SET default_model = ?, default_horizon = ?, last_module = ?, updated_at = ?
               WHERE user_id = ?""",
            (
                default_model or cur["default_model"],
                int(default_horizon) if default_horizon is not None else cur["default_horizon"],
                last_module or cur["last_module"],
                now,
                user_id,
            ),
        )
        conn.commit()
    return get_user_preferences(user_id)


# --- Watchlists ---
def list_watchlist(user_id: str) -> List[Dict[str, Any]]:
    init_db()
    with _conn() as conn:
        rows = conn.execute(
            "SELECT symbol, created_at FROM watchlists WHERE user_id = ? ORDER BY created_at DESC",
            (user_id,),
        ).fetchall()
    return [{"symbol": r["symbol"], "created_at": r["created_at"]} for r in rows]


def add_watchlist_item(user_id: str, symbol: str) -> Dict[str, Any]:
    init_db()
    now = _now_iso()
    clean = symbol.strip().upper()[:24]
    with _conn() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO watchlists (user_id, symbol, created_at) VALUES (?, ?, ?)",
            (user_id, clean, now),
        )
        conn.commit()
        row = conn.execute(
            "SELECT symbol, created_at FROM watchlists WHERE user_id = ? AND symbol = ?",
            (user_id, clean),
        ).fetchone()
    return {"symbol": row["symbol"], "created_at": row["created_at"]}


def remove_watchlist_item(user_id: str, symbol: str) -> bool:
    init_db()
    clean = symbol.strip().upper()[:24]
    with _conn() as conn:
        cur = conn.execute("DELETE FROM watchlists WHERE user_id = ? AND symbol = ?", (user_id, clean))
        conn.commit()
        return cur.rowcount > 0


# --- Shared Market Data Cache ---
def get_market_data_cache(cache_key: str = "real_3y") -> Optional[Dict[str, Any]]:
    init_db()
    with _conn() as conn:
        row = conn.execute("SELECT * FROM market_data_cache WHERE cache_key = ?", (cache_key,)).fetchone()
    if not row:
        return None
    return {
        "cache_key": row["cache_key"],
        "provider": row["provider"],
        "data_status": row["data_status"],
        "latest_observation_date": row["latest_observation_date"],
        "fetched_at": row["fetched_at"],
        "payload": json.loads(row["payload_json"]),
    }


def set_market_data_cache(payload: Dict[str, Any], cache_key: str = "real_3y") -> None:
    init_db()
    with _conn() as conn:
        conn.execute(
            """INSERT INTO market_data_cache (cache_key, provider, data_status, latest_observation_date, fetched_at, payload_json)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(cache_key) DO UPDATE SET
                 provider = excluded.provider,
                 data_status = excluded.data_status,
                 latest_observation_date = excluded.latest_observation_date,
                 fetched_at = excluded.fetched_at,
                 payload_json = excluded.payload_json""",
            (
                cache_key,
                str(payload.get("provider") or "Yahoo Finance Chart v8"),
                str(payload.get("data_status") or "Latest Available Close"),
                payload.get("latest_observation_date"),
                str(payload.get("fetched_at") or _now_iso()),
                json.dumps(payload),
            ),
        )
        conn.commit()


def get_workspace(user_id: str) -> Dict[str, Any]:
    return {
        "portfolios": list_portfolios(user_id),
        "saved_scenarios": list_saved_scenarios(user_id),
        "simulation_history": list_simulation_history(user_id),
        "optimization_history": list_optimization_history(user_id),
        "watchlists": list_watchlist(user_id),
        "preferences": get_user_preferences(user_id),
    }


def export_user_data(user_id: str) -> Optional[Dict[str, Any]]:
    user = find_user_by_id(user_id)
    if not user:
        return None
    return {
        "exported_at": _now_iso(),
        "user": user,
        "workspace": get_workspace(user_id),
    }
