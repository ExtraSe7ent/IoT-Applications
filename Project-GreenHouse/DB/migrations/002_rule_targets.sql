-- 2026-12-19: a Rule may switch the Pump, the Ceiling Light or both, each with its own power,
-- and may stay quiet on the greenhouse. One Actuator still has at most one Threshold Rule
-- (checked by the server, since the Actuators now sit in a JSON list).
-- targets: JSON array of {"actuator": "...", "power": n}, Pump first.

CREATE TABLE threshold_rules_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  is_enabled INTEGER NOT NULL,
  targets TEXT NOT NULL,
  chime INTEGER NOT NULL DEFAULT 1,
  metric TEXT NOT NULL,
  on_when TEXT NOT NULL,
  on_at REAL NOT NULL,
  off_at REAL NOT NULL,
  burst_s INTEGER,
  rest_s INTEGER,
  paused_reason TEXT,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
) STRICT;
INSERT INTO threshold_rules_new (id, name, is_enabled, targets, chime, metric, on_when, on_at, off_at, burst_s, rest_s, paused_reason, updated_at, updated_by)
  SELECT id, name, is_enabled, json_array(json_object('actuator', actuator, 'power', power)), 1, metric, on_when, on_at, off_at, burst_s, rest_s,
         paused_reason, updated_at, updated_by
  FROM threshold_rules;
DROP TABLE threshold_rules;
ALTER TABLE threshold_rules_new RENAME TO threshold_rules;

CREATE TABLE schedules_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  is_enabled INTEGER NOT NULL,
  targets TEXT NOT NULL,
  chime INTEGER NOT NULL DEFAULT 1,
  days TEXT NOT NULL,                 -- JSON array, the days a window starts on
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  burst_s INTEGER,
  rest_s INTEGER,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
) STRICT;
INSERT INTO schedules_new (id, name, is_enabled, targets, chime, days, start_time, end_time, burst_s, rest_s, updated_at, updated_by)
  SELECT id, name, is_enabled, json_array(json_object('actuator', actuator, 'power', power)), 1, days, start_time, end_time, burst_s, rest_s,
         updated_at, updated_by
  FROM schedules;
DROP TABLE schedules;
ALTER TABLE schedules_new RENAME TO schedules;
