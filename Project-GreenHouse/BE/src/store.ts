// All SQL lives here. Tests use the same Store on ":memory:".
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import {
  ACTUATOR_IDS, type ActuatorId, type AuditEntry, type CommandRecord, type Day, type DecisionEntry, type EventEntry, type MetricValue, type Outcome,
  type Page, type Quality, type ReadingPoint, type RejectedMessage, type Role, type Schedule, type ScheduleInput, type ServerSettings, type Target,
  type ThresholdRule, type ThresholdRuleInput, type User,
} from "@greenhouse/contract";

type Row = Record<string, unknown>;
const MIGRATIONS = new URL("../../DB/migrations/", import.meta.url);
export const iso = (ms: number) => new Date(ms).toISOString();

export const DEFAULT_SETTINGS: ServerSettings = {
  holdOffMinutes: 10, staleS: 30, temperatureOffset: 0, humidityOffset: 0, noEffectCheckEnabled: true, noEffectBursts: 3, noEffectRise: 2, heatCheckEnabled: true, heatCheckMinutes: 10, heatRise: 1, manualLeaseS: 90,
};

export interface StoredMetric { raw: number | null; quality: Quality; reason: string | null; filtered: number | null }
export interface NewReading {
  nodeId: string; bootId: string; seq: number; measuredAt: number; receivedAt: number; sensorError: string | null;
  temperature: StoredMetric; humidity: StoredMetric; isReplay: boolean; isSimulated: boolean;
}
export interface StoredMode { mode: "AUTO" | "MANUAL"; holdOffUntil: number | null }
/** One line of the alert log the phone app reads (CONTRACT §4, "Phone notifications"). */
export interface AlertLogEntry { id: number; at: string; kind: string; level: "alert" | "ok"; title: string; body: string }
export type NewDecision = Omit<DecisionEntry, "id" | "at"> & { at: number };

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    this.#migrate();
  }

  close() { this.db.close(); }

  #migrate() {
    const { user_version: done } = this.db.prepare("PRAGMA user_version").get() as { user_version: number };
    const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
    files.slice(done).forEach((file, i) => {
      this.transaction(() => {
        this.db.exec(readFileSync(new URL(file, MIGRATIONS), "utf8"));
        this.db.exec(`PRAGMA user_version = ${done + i + 1}`);
      });
    });
  }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  #all(sql: string, ...args: SQLInputValue[]) { return this.db.prepare(sql).all(...args) as Row[]; }
  #get(sql: string, ...args: SQLInputValue[]) { return this.db.prepare(sql).get(...args) as Row | undefined; }
  #run(sql: string, ...args: SQLInputValue[]) { return this.db.prepare(sql).run(...args); }

  #page<T>(table: string, where: string, args: SQLInputValue[], page: number, pageSize: number, map: (r: Row) => T, order = "id"): Page<T> {
    const totalItems = Number(this.#get(`SELECT count(*) n FROM ${table} WHERE ${where}`, ...args)!.n);
    const rows = this.#all(`SELECT * FROM ${table} WHERE ${where} ORDER BY ${order} DESC, rowid DESC LIMIT ? OFFSET ?`, ...args, pageSize, (page - 1) * pageSize);
    return { data: rows.map(map), pagination: { page, pageSize, totalItems, totalPages: Math.max(1, Math.ceil(totalItems / pageSize)) } };
  }

  // ---- Readings ----

  /** False when (node, boot, seq) is already stored. */
  insertReading(r: NewReading): boolean {
    return this.#run(
      `INSERT INTO readings (node_id, boot_id, seq, measured_at, received_at, sensor_error,
         temperature_c, temperature_quality, temperature_reason, temperature_filtered_c,
         humidity_rh, humidity_quality, humidity_reason, humidity_filtered_rh, is_replay, is_simulated)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      r.nodeId, r.bootId, r.seq, r.measuredAt, r.receivedAt, r.sensorError,
      r.temperature.raw, r.temperature.quality, r.temperature.reason, r.temperature.filtered,
      r.humidity.raw, r.humidity.quality, r.humidity.reason, r.humidity.filtered, Number(r.isReplay), Number(r.isSimulated),
    ).changes === 1;
  }

  hasReading(nodeId: string, bootId: string, seq: number): boolean {
    return this.#get("SELECT 1 FROM readings WHERE node_id = ? AND boot_id = ? AND seq = ?", nodeId, bootId, seq) !== undefined;
  }

  /** The newest live Reading; a replay is never shown as live. */
  latestReading(nodeId: string): NewReading | null {
    const r = this.#get("SELECT * FROM readings WHERE node_id = ? AND is_replay = 0 ORDER BY measured_at DESC, id DESC LIMIT 1", nodeId);
    return r ? toReading(r) : null;
  }

  /** Oldest first; used to rebuild the filter history after a restart. */
  recentReadings(nodeId: string, count: number): NewReading[] {
    return this.#all("SELECT * FROM readings WHERE node_id = ? ORDER BY measured_at DESC, id DESC LIMIT ?", nodeId, count).map(toReading).reverse();
  }

  countReadings(nodeId: string, from: number, to: number): number {
    return Number(this.#get("SELECT count(*) n FROM readings WHERE node_id = ? AND measured_at BETWEEN ? AND ?", nodeId, from, to)!.n);
  }

  readings(nodeId: string, from: number, to: number): NewReading[] {
    return this.#all("SELECT * FROM readings WHERE node_id = ? AND measured_at BETWEEN ? AND ? ORDER BY measured_at, id", nodeId, from, to).map(toReading);
  }

  /** For exports: the next rows after a given one, so a long range never sits in memory. */
  readingsAfter(nodeId: string, from: number, to: number, after: { at: number; id: number }, limit: number): { id: number; reading: NewReading }[] {
    return this.#all(
      "SELECT * FROM readings WHERE node_id = ? AND measured_at BETWEEN ? AND ? AND (measured_at, id) > (?, ?) ORDER BY measured_at, id LIMIT ?",
      nodeId, from, to, after.at, after.id, limit,
    ).map((r) => ({ id: r.id as number, reading: toReading(r) }));
  }

  /** One point per minute: means of the GOOD values; a minute without any stays a gap. */
  readingsByMinute(nodeId: string, from: number, to: number): NewReading[] {
    const metric = (c: string, u: string) =>
      `avg(CASE WHEN ${c}_quality = 'GOOD' THEN ${c}_${u} END) ${c}_${u}, avg(${c}_filtered_${u}) ${c}_filtered_${u},
       CASE WHEN sum(${c}_quality = 'GOOD') > 0 THEN 'GOOD' WHEN sum(${c}_quality = 'SUSPECT') > 0 THEN 'SUSPECT' ELSE 'MISSING' END ${c}_quality,
       CASE WHEN sum(${c}_quality = 'GOOD') > 0 THEN NULL ELSE max(${c}_reason) END ${c}_reason`;
    return this.#all(
      `SELECT node_id, '' boot_id, 0 seq, measured_at / 60000 * 60000 measured_at, max(received_at) received_at, NULL sensor_error,
         ${metric("temperature", "c")}, ${metric("humidity", "rh")}, min(is_replay) is_replay, max(is_simulated) is_simulated
       FROM readings WHERE node_id = ? AND measured_at BETWEEN ? AND ? GROUP BY measured_at / 60000 ORDER BY measured_at / 60000`,
      nodeId, from, to,
    ).map(toReading);
  }

  insertRejected(receivedAt: number, topic: string, payload: string, reason: string) {
    this.#run("INSERT INTO rejected_messages (received_at, topic, payload, reason) VALUES (?, ?, ?, ?)", receivedAt, topic, payload, reason);
  }
  rejected(page: number, pageSize: number): Page<RejectedMessage> {
    return this.#page("rejected_messages", "1", [], page, pageSize, (r) => ({
      id: r.id as number, receivedAt: iso(r.received_at as number), topic: r.topic as string, payload: r.payload as string, reason: r.reason as string,
    }));
  }

  // ---- Events ----

  insertEvent(e: { nodeId: string; bootId: string; at: number; receivedAt: number; level: string; code: string; message: string; actuator: string | null }): EventEntry {
    const { lastInsertRowid } = this.#run(
      "INSERT INTO events (node_id, boot_id, occurred_at, received_at, level, code, message, actuator) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      e.nodeId, e.bootId, e.at, e.receivedAt, e.level, e.code, e.message, e.actuator,
    );
    return toEvent(this.#get("SELECT * FROM events WHERE id = ?", lastInsertRowid)!);
  }
  events(nodeId: string, level: string | null, page: number, pageSize: number): Page<EventEntry> {
    return this.#page("events", "node_id = ? AND (? IS NULL OR level = ?)", [nodeId, level, level], page, pageSize, toEvent);
  }

  // ---- Commands ----

  /** False when the cmdId exists: the primary key decides, so two equal requests cannot both win. */
  insertCommand(c: CommandRecord, nodeId: string): boolean {
    return this.#run(
      `INSERT INTO commands (cmd_id, node_id, type, actuator, power, config, source, issued_by, is_renewal, outcome, issued_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      c.cmdId, nodeId, c.type, c.actuator, c.power, c.config && JSON.stringify(c.config), c.source, c.issuedBy, Number(c.isRenewal), c.outcome, Date.parse(c.issuedAt),
    ).changes === 1;
  }
  command(cmdId: string): CommandRecord | null {
    const r = this.#get("SELECT * FROM commands WHERE cmd_id = ?", cmdId);
    return r ? toCommand(r) : null;
  }
  setOutcome(cmdId: string, outcome: Outcome, ack?: { at: number; reason: string | null; remainingMs: number | null }) {
    if (ack) this.#run("UPDATE commands SET outcome = ?, acked_at = ?, reason = ?, remaining_ms = ? WHERE cmd_id = ?", outcome, ack.at, ack.reason, ack.remainingMs, cmdId);
    else this.#run("UPDATE commands SET outcome = ? WHERE cmd_id = ?", outcome, cmdId);
  }
  pendingCommands(): CommandRecord[] {
    return this.#all("SELECT * FROM commands WHERE outcome = 'PENDING' ORDER BY issued_at").map(toCommand);
  }
  commands(nodeId: string, page: number, pageSize: number): Page<CommandRecord> {
    return this.#page("commands", "node_id = ? AND is_renewal = 0", [nodeId], page, pageSize, toCommand, "issued_at");
  }

  // ---- Rules ----

  thresholdRules(): ThresholdRule[] { return this.#all("SELECT * FROM threshold_rules ORDER BY id").map(toThresholdRule); }
  thresholdRule(id: number): ThresholdRule | null {
    const r = this.#get("SELECT * FROM threshold_rules WHERE id = ?", id);
    return r ? toThresholdRule(r) : null;
  }
  /** Null when one of its Actuators already has another Threshold Rule. */
  saveThresholdRule(id: number | null, r: ThresholdRuleInput, by: string, at: number): ThresholdRule | null {
    return this.transaction(() => {
      const mine = new Set(r.targets.map((t) => t.actuator));
      if (this.thresholdRules().some((o) => o.id !== id && o.targets.some((t) => mine.has(t.actuator)))) return null;
      const { lastInsertRowid } = this.#run(
        `INSERT INTO threshold_rules (id, name, is_enabled, targets, chime, metric, on_when, on_at, off_at, burst_s, rest_s, paused_reason, updated_at, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, is_enabled = excluded.is_enabled, targets = excluded.targets, chime = excluded.chime,
           metric = excluded.metric, on_when = excluded.on_when, on_at = excluded.on_at, off_at = excluded.off_at, burst_s = excluded.burst_s,
           rest_s = excluded.rest_s, paused_reason = NULL, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
        id, r.name, Number(r.isEnabled), targetsJson(r.targets), Number(r.chime), r.metric, r.onWhen, r.onAt, r.offAt, r.burstS ?? null, r.restS ?? null, at, by,
      );
      return this.thresholdRule(id ?? Number(lastInsertRowid));
    });
  }
  pauseThresholdRule(id: number, reason: string, at: number) {
    this.#run("UPDATE threshold_rules SET is_enabled = 0, paused_reason = ?, updated_at = ? WHERE id = ?", reason, at, id);
  }
  deleteThresholdRule(id: number): boolean { return this.#run("DELETE FROM threshold_rules WHERE id = ?", id).changes === 1; }

  schedules(): Schedule[] { return this.#all("SELECT * FROM schedules ORDER BY id").map(toSchedule); }
  schedule(id: number): Schedule | null {
    const r = this.#get("SELECT * FROM schedules WHERE id = ?", id);
    return r ? toSchedule(r) : null;
  }
  saveSchedule(id: number | null, s: ScheduleInput, by: string, at: number): Schedule {
    const { lastInsertRowid } = this.#run(
      `INSERT INTO schedules (id, name, is_enabled, targets, chime, days, start_time, end_time, burst_s, rest_s, paused_reason, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, is_enabled = excluded.is_enabled, targets = excluded.targets, chime = excluded.chime,
         days = excluded.days, start_time = excluded.start_time, end_time = excluded.end_time, burst_s = excluded.burst_s, rest_s = excluded.rest_s,
         paused_reason = NULL, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      id, s.name, Number(s.isEnabled), targetsJson(s.targets), Number(s.chime), JSON.stringify(s.days), s.start, s.end, s.burstS ?? null, s.restS ?? null, at, by,
    );
    return this.schedule(id ?? Number(lastInsertRowid))!;
  }
  pauseSchedule(id: number, reason: string, at: number) {
    this.#run("UPDATE schedules SET is_enabled = 0, paused_reason = ?, updated_at = ? WHERE id = ?", reason, at, id);
  }
  deleteSchedule(id: number): boolean { return this.#run("DELETE FROM schedules WHERE id = ?", id).changes === 1; }
  /** Stop All: every Rule and Schedule that is switched on is switched off, in one go. Returns the names switched off. */
  switchOffAutomation(by: string, at: number): string[] {
    return this.transaction(() => {
      const names = [...this.thresholdRules(), ...this.schedules()].filter((x) => x.isEnabled).map((x) => x.name);
      this.#run("UPDATE threshold_rules SET is_enabled = 0, paused_reason = NULL, updated_at = ?, updated_by = ? WHERE is_enabled = 1", at, by);
      this.#run("UPDATE schedules SET is_enabled = 0, paused_reason = NULL, updated_at = ?, updated_by = ? WHERE is_enabled = 1", at, by);
      return names;
    });
  }

  insertDecision(d: NewDecision): DecisionEntry {
    const { lastInsertRowid } = this.#run(
      "INSERT INTO decisions (at, actuator, kind, rule_id, rule_name, outcome, reason, inputs, cmd_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      d.at, d.actuator, d.kind, d.ruleId, d.ruleName, d.outcome, d.reason, JSON.stringify(d.inputs), d.cmdId,
    );
    return { ...d, id: Number(lastInsertRowid), at: iso(d.at) };
  }
  decisions(page: number, pageSize: number): Page<DecisionEntry> {
    return this.#page("decisions", "1", [], page, pageSize, (r) => ({
      id: r.id as number, at: iso(r.at as number), actuator: r.actuator as ActuatorId, kind: r.kind as DecisionEntry["kind"], ruleId: r.rule_id as number | null,
      ruleName: r.rule_name as string | null, outcome: r.outcome as DecisionEntry["outcome"], reason: r.reason as string,
      inputs: JSON.parse(r.inputs as string) as DecisionEntry["inputs"], cmdId: r.cmd_id as string | null,
    }));
  }

  // ---- Modes and settings ----

  mode(actuator: ActuatorId): StoredMode {
    const r = this.#get("SELECT * FROM modes WHERE actuator = ?", actuator);
    return r ? { mode: r.mode as StoredMode["mode"], holdOffUntil: r.hold_off_until as number | null } : { mode: "AUTO", holdOffUntil: null };
  }
  setMode(actuator: ActuatorId, m: StoredMode) {
    this.#run("INSERT INTO modes VALUES (?, ?, ?) ON CONFLICT (actuator) DO UPDATE SET mode = excluded.mode, hold_off_until = excluded.hold_off_until", actuator, m.mode, m.holdOffUntil);
  }

  #setting(key: string): unknown {
    const r = this.#get("SELECT value FROM settings WHERE key = ?", key);
    return r && JSON.parse(r.value as string);
  }
  #setSetting(key: string, value: unknown) {
    this.#run("INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", key, JSON.stringify(value));
  }
  settings(): ServerSettings { return { ...DEFAULT_SETTINGS, ...(this.#setting("server") as Partial<ServerSettings> | undefined) }; }
  saveSettings(s: ServerSettings) { this.#setSetting("server", s); }
  /** The Maintenance Lock, kept over a restart so it never lifts by itself. */
  maintenance(): { since: number; by: string } | null { return (this.#setting("maintenance") as { since: number; by: string } | null | undefined) ?? null; }
  setMaintenance(m: { since: number; by: string } | null) { this.#setSetting("maintenance", m); }
  /** When the Rules last ran, to find schedules missed while the server was off. */
  lastTick(): number | null { return (this.#setting("lastTick") as number | undefined) ?? null; }
  saveLastTick(at: number) { this.#setSetting("lastTick", at); }

  // ---- Accounts ----

  users(): User[] { return this.#all("SELECT * FROM users ORDER BY username").map(toUser); }
  userWithHash(username: string): (User & { passwordHash: string }) | null {
    const r = this.#get("SELECT * FROM users WHERE username = ?", username);
    return r ? { ...toUser(r), passwordHash: r.password_hash as string } : null;
  }
  insertUser(username: string, role: Role, passwordHash: string, at: number): boolean {
    return this.#run("INSERT INTO users VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", username, role, passwordHash, at).changes === 1;
  }
  updateUser(username: string, change: { role?: Role | undefined; passwordHash?: string | undefined }) {
    this.#run("UPDATE users SET role = coalesce(?, role), password_hash = coalesce(?, password_hash) WHERE username = ?", change.role ?? null, change.passwordHash ?? null, username);
  }
  deleteUser(username: string) { this.#run("DELETE FROM users WHERE username = ?", username); }

  insertSession(tokenHash: string, username: string, expiresAt: number) { this.#run("INSERT INTO sessions VALUES (?, ?, ?)", tokenHash, username, expiresAt); }
  sessionUser(tokenHash: string, now: number): { username: string; role: Role } | null {
    const r = this.#get("SELECT u.username, u.role FROM sessions s JOIN users u USING (username) WHERE s.token_hash = ? AND s.expires_at > ?", tokenHash, now);
    return r ? { username: r.username as string, role: r.role as Role } : null;
  }
  deleteSession(tokenHash: string) { this.#run("DELETE FROM sessions WHERE token_hash = ?", tokenHash); }
  /** Also ends the user's Watch Tokens, so a new password stops the phone's notifications too. */
  deleteSessionsOf(username: string) {
    this.#run("DELETE FROM sessions WHERE username = ?", username);
    this.#run("DELETE FROM watch_tokens WHERE username = ?", username);
  }
  deleteExpiredSessions(now: number) { this.#run("DELETE FROM sessions WHERE expires_at <= ?", now); }

  // ---- Phone notifications ----

  insertWatchToken(tokenHash: string, username: string, at: number, expiresAt: number) {
    this.#run("DELETE FROM watch_tokens WHERE expires_at <= ?", at);
    this.#run("INSERT INTO watch_tokens VALUES (?, ?, ?, ?)", tokenHash, username, at, expiresAt);
  }
  watchTokenUser(tokenHash: string, now: number): { username: string; role: Role } | null {
    const r = this.#get("SELECT u.username, u.role FROM watch_tokens w JOIN users u USING (username) WHERE w.token_hash = ? AND w.expires_at > ?", tokenHash, now);
    return r ? { username: r.username as string, role: r.role as Role } : null;
  }
  deleteWatchToken(tokenHash: string) { this.#run("DELETE FROM watch_tokens WHERE token_hash = ?", tokenHash); }
  /** Keeps 30 days. */
  insertAlertLog(a: Omit<AlertLogEntry, "id" | "at"> & { at: number }): AlertLogEntry {
    this.#run("DELETE FROM alert_log WHERE at < ?", a.at - 30 * 86_400_000);
    const id = Number(this.#run("INSERT INTO alert_log (at, kind, level, title, body) VALUES (?, ?, ?, ?, ?)", a.at, a.kind, a.level, a.title, a.body).lastInsertRowid);
    return { ...a, id, at: iso(a.at) };
  }
  alertLogAfter(afterId: number, limit: number): AlertLogEntry[] {
    return this.#all("SELECT * FROM alert_log WHERE id > ? ORDER BY id LIMIT ?", afterId, limit).map((r) => ({
      id: Number(r.id), at: iso(Number(r.at)), kind: r.kind as string, level: r.level as "alert" | "ok", title: r.title as string, body: r.body as string,
    }));
  }
  lastAlertLogId(): number { return Number(this.#get("SELECT coalesce(max(id), 0) n FROM alert_log")!.n); }

  insertAudit(a: { at: number; username: string | null; action: string; result: "OK" | "DENIED"; detail?: string | null; ip?: string | null }) {
    this.#run("INSERT INTO audit_log (at, username, action, result, detail, ip) VALUES (?, ?, ?, ?, ?, ?)", a.at, a.username, a.action, a.result, a.detail ?? null, a.ip ?? null);
  }
  audit(page: number, pageSize: number): Page<AuditEntry> {
    return this.#page("audit_log", "1", [], page, pageSize, (r) => ({
      id: r.id as number, at: iso(r.at as number), username: r.username as string | null, action: r.action as string,
      result: r.result as AuditEntry["result"], detail: r.detail as string | null, ip: r.ip as string | null,
    }));
  }
}

function toReading(r: Row): NewReading {
  const metric = (c: string, u: string): StoredMetric => ({
    raw: r[`${c}_${u}`] as number | null, quality: r[`${c}_quality`] as Quality, reason: r[`${c}_reason`] as string | null, filtered: r[`${c}_filtered_${u}`] as number | null,
  });
  return {
    nodeId: r.node_id as string, bootId: r.boot_id as string, seq: r.seq as number, measuredAt: r.measured_at as number, receivedAt: r.received_at as number,
    sensorError: r.sensor_error as string | null, temperature: metric("temperature", "c"), humidity: metric("humidity", "rh"),
    isReplay: r.is_replay === 1, isSimulated: r.is_simulated === 1,
  };
}

export function toPoint(r: NewReading, s: ServerSettings): ReadingPoint {
  const metric = (m: StoredMetric, offset: number): MetricValue => ({ ...m, calibrated: m.filtered === null ? null : m.filtered + offset });
  return {
    measuredAt: iso(r.measuredAt), receivedAt: iso(r.receivedAt), temperature: metric(r.temperature, s.temperatureOffset),
    humidity: metric(r.humidity, s.humidityOffset), isSimulated: r.isSimulated, isReplay: r.isReplay,
  };
}

const toEvent = (r: Row): EventEntry => ({
  id: r.id as number, at: iso(r.occurred_at as number), receivedAt: iso(r.received_at as number), level: r.level as EventEntry["level"],
  code: r.code as string, message: r.message as string, actuator: r.actuator as ActuatorId | null,
});

const toCommand = (r: Row): CommandRecord => ({
  cmdId: r.cmd_id as string, type: r.type as CommandRecord["type"], actuator: r.actuator as ActuatorId | null, power: r.power as number | null,
  config: r.config === null ? null : (JSON.parse(r.config as string) as Record<string, unknown>), source: r.source as CommandRecord["source"],
  issuedBy: r.issued_by as string, isRenewal: r.is_renewal === 1, outcome: r.outcome as Outcome, reason: r.reason as string | null,
  remainingMs: r.remaining_ms as number | null, issuedAt: iso(r.issued_at as number), ackedAt: r.acked_at === null ? null : iso(r.acked_at as number),
});

const bursts = (r: Row) => ({
  ...(r.burst_s === null ? {} : { burstS: r.burst_s as number }), ...(r.rest_s === null ? {} : { restS: r.rest_s as number }),
});
/** Stored Pump first, the order every screen shows them in. */
const targetsJson = (t: readonly Target[]) =>
  JSON.stringify([...t].sort((a, b) => ACTUATOR_IDS.indexOf(a.actuator) - ACTUATOR_IDS.indexOf(b.actuator)).map(({ actuator, power }) => ({ actuator, power })));
const toThresholdRule = (r: Row): ThresholdRule => ({
  id: r.id as number, name: r.name as string, isEnabled: r.is_enabled === 1, targets: JSON.parse(r.targets as string) as Target[], chime: r.chime === 1,
  metric: r.metric as ThresholdRule["metric"], onWhen: r.on_when as ThresholdRule["onWhen"], onAt: r.on_at as number, offAt: r.off_at as number, ...bursts(r),
  pausedReason: r.paused_reason as ThresholdRule["pausedReason"], updatedAt: iso(r.updated_at as number), updatedBy: r.updated_by as string,
});
const toSchedule = (r: Row): Schedule => ({
  id: r.id as number, name: r.name as string, isEnabled: r.is_enabled === 1, targets: JSON.parse(r.targets as string) as Target[], chime: r.chime === 1,
  days: JSON.parse(r.days as string) as Day[], start: r.start_time as string, end: r.end_time as string, ...bursts(r),
  pausedReason: r.paused_reason as Schedule["pausedReason"], updatedAt: iso(r.updated_at as number), updatedBy: r.updated_by as string,
});
const toUser = (r: Row): User => ({ username: r.username as string, role: r.role as Role, createdAt: iso(r.created_at as number) });
