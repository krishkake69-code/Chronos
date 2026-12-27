ALTER TABLE portfolios ADD COLUMN base_currency TEXT NOT NULL DEFAULT 'INR';

ALTER TABLE portfolios ADD COLUMN holdings_json TEXT NOT NULL DEFAULT '[]';

ALTER TABLE portfolios ADD COLUMN source TEXT NOT NULL DEFAULT 'user';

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
