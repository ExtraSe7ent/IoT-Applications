-- 2026-12-21: phone notifications while the Android app is closed.
-- A Watch Token lets the app read alerts only; it is stored hashed like a session and dies with its user.
CREATE TABLE watch_tokens (
  token_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL REFERENCES users (username) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
-- Every time an alert appears or clears, numbered so the app shows each one once.
CREATE TABLE alert_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('alert', 'ok')),
  title TEXT NOT NULL,
  body TEXT NOT NULL
) STRICT;
