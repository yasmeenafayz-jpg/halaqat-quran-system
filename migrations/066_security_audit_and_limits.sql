-- =========================================================
-- 066. Security rate limits + audit log status/old/new values
-- Additive only. Existing rows keep working with defaults.
-- =========================================================

CREATE TABLE IF NOT EXISTS api_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_api_rate_limits_window
ON api_rate_limits(window_start);

ALTER TABLE audit_logs ADD COLUMN status TEXT NOT NULL DEFAULT 'success';
ALTER TABLE audit_logs ADD COLUMN old_values TEXT;
ALTER TABLE audit_logs ADD COLUMN new_values TEXT;

CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created
ON audit_logs(action, created_at);

-- =========================================================
-- 066 END
-- =========================================================
