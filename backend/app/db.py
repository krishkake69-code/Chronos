from __future__ import annotations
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
SESSION_TTL_DAYS = 7
OAUTH_STATE_TTL_MINUTES = 10


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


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
        conn.commit()


# Ensure schema exists at import time (safe & idempotent)
init_db()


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


# --- Users & OAuth ---
def upsert_google_user(google_sub: str, email: str, name: str, picture: str = "") -> Dict[str, Any]:
    init_db()
    now = _now_iso()
    clean_email = (email or "").strip()[:254]
    clean_name = (name or clean_email.split("@")[0] or "User").strip()[:120]
    clean_picture = (picture or "").strip()[:512]
    with _conn() as conn:
        existing = conn.execute(
            "SELECT * FROM users WHERE google_sub = ?", (google_sub,)
        ).fetchone()
        if existing:
            conn.execute(
                "UPDATE users SET email = ?, name = ?, picture = ?, updated_at = ? WHERE id = ?",
                (clean_email, clean_name, clean_picture, now, existing["id"]),
            )
            user_id = existing["id"]
        else:
            user_id = f"usr_{secrets.token_urlsafe(12)}"
            conn.execute(
                """INSERT INTO users (id, google_sub, email, name, picture, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (user_id, google_sub, clean_email, clean_name, clean_picture, now, now),
            )
            conn.execute(
                """INSERT OR IGNORE INTO user_preferences (user_id, default_model, default_horizon, last_module, updated_at)
                   VALUES (?, 'student_t', 252, 'overview', ?)""",
                (user_id, now),
            )
        conn.commit()
        row = conn.execute("SELECT id, email, name, picture, created_at, updated_at FROM users WHERE id = ?", (user_id,)).fetchone()
        return dict(row)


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
    if not row:
        return None
    if row["expires_at"] < now:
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
            """SELECT s.id AS session_id, s.csrf_token, s.expires_at,
                      u.id AS user_id, u.email, u.name, u.picture, u.created_at
               FROM sessions s
               JOIN users u ON u.id = s.user_id
               WHERE s.id = ?""",
            (session_id,),
        ).fetchone()
        if not row:
            return None
        if row["expires_at"] <= now:
            conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
            conn.commit()
            return None
    return {
        "session": {
            "id": row["session_id"],
            "user_id": row["user_id"],
            "csrf_token": row["csrf_token"],
            "expires_at": row["expires_at"],
        },
        "user": {
            "id": row["user_id"],
            "email": row["email"],
            "name": row["name"],
            "picture": row["picture"],
            "created_at": row["created_at"],
        },
    }


def delete_session(session_id: str) -> None:
    if not session_id:
        return
    init_db()
    with _conn() as conn:
        conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
        conn.commit()


def delete_user_account(user_id: str) -> bool:
    init_db()
    with _conn() as conn:
        cur = conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        conn.commit()
        return cur.rowcount > 0


# --- Portfolios (strictly user_id scoped) ---
def _portfolio_row_to_dict(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "weights": json.loads(row["weights_json"]),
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
            """INSERT INTO portfolios (id, user_id, name, description, weights_json, is_active, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (pid, user_id, name.strip()[:80], description.strip()[:240], json.dumps(weights), 1 if set_active else 0, now, now),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM portfolios WHERE id = ? AND user_id = ?", (pid, user_id)).fetchone()
    return _portfolio_row_to_dict(row)


def update_portfolio(
    user_id: str,
    portfolio_id: str,
    name: Optional[str] = None,
    description: Optional[str] = None,
    weights: Optional[Dict[str, float]] = None,
    is_active: Optional[bool] = None,
) -> Optional[Dict[str, Any]]:
    init_db()
    now = _now_iso()
    with _conn() as conn:
        row = conn.execute("SELECT * FROM portfolios WHERE id = ? AND user_id = ?", (portfolio_id, user_id)).fetchone()
        if not row:
            return None
        new_name = row["name"] if name is None else name.strip()[:80]
        new_desc = row["description"] if description is None else description.strip()[:240]
        new_weights = row["weights_json"] if weights is None else json.dumps(weights)
        if is_active is True:
            conn.execute("UPDATE portfolios SET is_active = 0 WHERE user_id = ?", (user_id,))
            new_active = 1
        elif is_active is False:
            new_active = 0
        else:
            new_active = row["is_active"]
        conn.execute(
            """UPDATE portfolios SET name = ?, description = ?, weights_json = ?, is_active = ?, updated_at = ?
               WHERE id = ? AND user_id = ?""",
            (new_name, new_desc, new_weights, new_active, now, portfolio_id, user_id),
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
    copy_name = f"{row['name'][:72]} (Copy)"
    return create_portfolio(
        user_id=user_id,
        name=copy_name,
        weights=json.loads(row["weights_json"]),
        description=row["description"],
        set_active=True,
    )


def delete_portfolio(user_id: str, portfolio_id: str) -> bool:
    init_db()
    with _conn() as conn:
        cur = conn.execute("DELETE FROM portfolios WHERE id = ? AND user_id = ?", (portfolio_id, user_id))
        conn.commit()
        return cur.rowcount > 0


# --- Saved Scenarios (strictly user_id scoped) ---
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


# --- Simulation History (strictly user_id scoped) ---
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
        # Keep history bounded per user
        conn.execute(
            """DELETE FROM simulation_history WHERE user_id = ? AND id NOT IN (
                   SELECT id FROM simulation_history WHERE user_id = ? ORDER BY created_at DESC LIMIT ?
               )""",
            (user_id, user_id, MAX_SIMULATIONS_PER_USER),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM simulation_history WHERE id = ? AND user_id = ?", (hid, user_id)).fetchone()
    return _sim_row_to_dict(row)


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


def get_workspace(user_id: str) -> Dict[str, Any]:
    return {
        "portfolios": list_portfolios(user_id),
        "saved_scenarios": list_saved_scenarios(user_id),
        "simulation_history": list_simulation_history(user_id),
        "preferences": get_user_preferences(user_id),
    }


def export_user_data(user_id: str) -> Optional[Dict[str, Any]]:
    init_db()
    with _conn() as conn:
        user = conn.execute(
            "SELECT id, email, name, picture, created_at, updated_at FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    if not user:
        return None
    return {
        "exported_at": _now_iso(),
        "user": dict(user),
        "workspace": get_workspace(user_id),
    }
