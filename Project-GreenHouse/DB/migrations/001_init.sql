-- Times are epoch milliseconds, UTC. Units are in the column names (°C, %RH).

CREATE TABLE readings (
  id INTEGER PRIMARY KEY,
  node_id TEXT NOT NULL,
  boot_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  measured_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  sensor_error TEXT,
  temperature_c REAL,                 -- raw, never altered (ADR 0002)
  temperature_quality TEXT NOT NULL CHECK (temperature_quality IN ('GOOD', 'SUSPECT', 'MISSING')),
  temperature_reason TEXT,
  temperature_filtered_c REAL,
  humidity_rh REAL,                   -- raw, never altered (ADR 0002)
  humidity_quality TEXT NOT NULL CHECK (humidity_quality IN ('GOOD', 'SUSPECT', 'MISSING')),
  humidity_reason TEXT,
  humidity_filtered_rh REAL,
  is_replay INTEGER NOT NULL,
  is_simulated INTEGER NOT NULL,
  UNIQUE (node_id, boot_id, seq)      -- the first copy is kept, later ones are duplicates
) STRICT;
CREATE INDEX readings_by_time ON readings (node_id, measured_at);

-- The raw columns of a stored Reading can never change, whatever the code does.
CREATE TRIGGER readings_raw_is_immutable
BEFORE UPDATE OF node_id, boot_id, seq, measured_at, received_at, sensor_error, temperature_c, humidity_rh ON readings
BEGIN SELECT RAISE(ABORT, 'raw readings are immutable'); END;

CREATE TABLE rejected_messages (
  id INTEGER PRIMARY KEY,
  received_at INTEGER NOT NULL,
  topic TEXT NOT NULL,
  payload TEXT NOT NULL,
  reason TEXT NOT NULL
) STRICT;

CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  node_id TEXT NOT NULL,
  boot_id TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  level TEXT NOT NULL,
  code TEXT NOT NULL,
  message TEXT NOT NULL,
  actuator TEXT
) STRICT;

CREATE TABLE commands (
  cmd_id TEXT PRIMARY KEY,            -- the idempotency key
  node_id TEXT NOT NULL,
  type TEXT NOT NULL,
  actuator TEXT,
  power INTEGER,
  config TEXT,
  source TEXT NOT NULL,
  issued_by TEXT NOT NULL,
  is_renewal INTEGER NOT NULL,
  outcome TEXT NOT NULL,
  reason TEXT,
  remaining_ms INTEGER,
  issued_at INTEGER NOT NULL,
  acked_at INTEGER
) STRICT;
CREATE INDEX commands_by_time ON commands (issued_at);
CREATE INDEX commands_pending ON commands (issued_at) WHERE outcome = 'PENDING';

CREATE TABLE threshold_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  is_enabled INTEGER NOT NULL,
  actuator TEXT NOT NULL UNIQUE,      -- at most one per Actuator
  metric TEXT NOT NULL,
  on_when TEXT NOT NULL,
  on_at REAL NOT NULL,
  off_at REAL NOT NULL,
  power INTEGER NOT NULL,
  burst_s INTEGER,
  rest_s INTEGER,
  paused_reason TEXT,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
) STRICT;

CREATE TABLE schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  is_enabled INTEGER NOT NULL,
  actuator TEXT NOT NULL,
  days TEXT NOT NULL,                 -- JSON array, the days a window starts on
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  power INTEGER NOT NULL,
  burst_s INTEGER,
  rest_s INTEGER,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
) STRICT;

CREATE TABLE decisions (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  actuator TEXT NOT NULL,
  kind TEXT NOT NULL,
  rule_id INTEGER,
  rule_name TEXT,
  outcome TEXT NOT NULL,
  reason TEXT NOT NULL,
  inputs TEXT NOT NULL,
  cmd_id TEXT
) STRICT;

CREATE TABLE modes (
  actuator TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  hold_off_until INTEGER
) STRICT;

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE users (
  username TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('VIEWER', 'OPERATOR', 'ADMIN')),
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  username TEXT NOT NULL REFERENCES users (username) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  username TEXT,
  action TEXT NOT NULL,
  result TEXT NOT NULL,
  detail TEXT,
  ip TEXT
) STRICT;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
