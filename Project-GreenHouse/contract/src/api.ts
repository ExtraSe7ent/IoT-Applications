// CONTRACT.md §4 and §5: what the server and the web app say to each other.
import { z } from "zod";
import { ACTUATOR_IDS, DAYS, LIMITS, MIN_BAND, ROLES, SENSOR_RANGE } from "./constants.ts";
import {
  actuatorIdSchema, type ActuatorId, type ActuatorsState, type CommandSource, type NodeSettings,
} from "./mqtt.ts";

export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

// ---- Rules -----------------------------------------------------------------

const metricSchema = z.enum(["HUMIDITY", "TEMPERATURE"]);
export type Metric = z.infer<typeof metricSchema>;

const name = z.string().trim().min(1).max(60);
const bursts = {
  burstS: z.number().int().min(LIMITS.burstS.min).max(LIMITS.burstS.max).optional(),
  restS: z.number().int().min(LIMITS.restS.min).max(LIMITS.restS.max).optional(),
};
const rulePower = z.number().int().min(1).max(100);
/** The Actuators a Rule switches, each with its own power; at least one, each at most once. */
const targets = z.array(z.strictObject({ actuator: actuatorIdSchema, power: rulePower })).min(1).max(ACTUATOR_IDS.length)
  .refine((t) => new Set(t.map((x) => x.actuator)).size === t.length, "DUPLICATE_ACTUATOR");
export type Target = { actuator: ActuatorId; power: number };
/** Whether the greenhouse beeps when this Rule switches something on or off. */
const chime = z.boolean().default(true);

const thresholdShape = z.strictObject({
  name,
  isEnabled: z.boolean(),
  targets,
  chime,
  metric: metricSchema,
  onWhen: z.enum(["BELOW", "ABOVE"]),
  onAt: z.number().min(-20).max(100),
  offAt: z.number().min(-20).max(100),
  ...bursts,
});
export const thresholdRuleInputSchema = thresholdShape.superRefine((r, ctx) => {
  const gap = r.onWhen === "BELOW" ? r.offAt - r.onAt : r.onAt - r.offAt;
  const range = SENSOR_RANGE[r.metric === "HUMIDITY" ? "humidity" : "temperature"];
  for (const key of ["onAt", "offAt"] as const) {
    // A limit the sensor can never report would leave the Rule on (or off) for ever.
    if (r[key] < range.min || r[key] > range.max) ctx.addIssue({ code: "custom", path: [key], message: "OUTSIDE_SENSOR_RANGE" });
  }
  if (gap < MIN_BAND[r.metric]) ctx.addIssue({ code: "custom", path: ["offAt"], message: "BAND_TOO_SMALL" });
});
export type ThresholdRuleInput = z.infer<typeof thresholdRuleInputSchema>;
// A patch must never fill in the default sound: that would switch an existing Rule's sound back on.
export const thresholdRulePatchSchema = thresholdShape.partial().extend({ chime: z.boolean().optional() });
/** Why the server switched a Rule or Schedule off by itself: the pump had no effect, or the heater did not warm. */
export type PausedReason = "NO_EFFECT" | "NO_HEAT";
export interface ThresholdRule extends ThresholdRuleInput {
  id: number;
  pausedReason: PausedReason | null;
  updatedAt: string;
  updatedBy: string;
}

export type Day = (typeof DAYS)[number];
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const scheduleShape = z.strictObject({
  name,
  isEnabled: z.boolean(),
  targets,
  chime,
  days: z.array(z.enum(DAYS)).min(1).max(7).refine((d) => new Set(d).size === d.length, "DUPLICATE_DAY"),
  start: time,
  end: time,
  ...bursts,
});
export const scheduleInputSchema = scheduleShape.refine((s) => s.start !== s.end, { path: ["end"], message: "EMPTY_WINDOW" });
export type ScheduleInput = z.infer<typeof scheduleInputSchema>;
export const schedulePatchSchema = scheduleShape.partial().extend({ chime: z.boolean().optional() });
export interface Schedule extends ScheduleInput {
  id: number;
  pausedReason: PausedReason | null;
  updatedAt: string;
  updatedBy: string;
}

// ---- Accounts and settings ---------------------------------------------------

const username = z.string().regex(/^[a-z0-9][a-z0-9._-]{1,31}$/);
const password = z.string().min(8).max(128);
export const loginSchema = z.strictObject({ username: z.string().min(1).max(64), password: z.string().min(1).max(128) });
export const userInputSchema = z.strictObject({ username, password, role: roleSchema });
export const userPatchSchema = z.strictObject({ password: password.optional(), role: roleSchema.optional() })
  .refine((p) => p.password !== undefined || p.role !== undefined, "nothing to change");
export interface User { username: string; role: Role; createdAt: string }

export const serverSettingsSchema = z.strictObject({
  holdOffMinutes: z.number().int().min(1).max(120),
  staleS: z.number().int().min(10).max(600),
  temperatureOffset: z.number().min(-10).max(10),
  humidityOffset: z.number().min(-20).max(20),
  noEffectCheckEnabled: z.boolean(),
  /** A humidity Rule pauses after this many Bursts in a row without humidity rising by `noEffectRise` %RH (admin, 2026-12-20). */
  noEffectBursts: z.number().int().min(2).max(10),
  noEffectRise: z.number().int().min(1).max(20),
  /** A light kept on by a temperature Rule or a Schedule pauses it when `heatCheckMinutes` pass without a `heatRise` °C rise (2026-12-21). */
  heatCheckEnabled: z.boolean(),
  heatCheckMinutes: z.number().int().min(2).max(60),
  heatRise: z.number().int().min(1).max(10),
  /** Connection check of a person's "on": the server renews it every this many seconds; the Lease is this + CHECK_GRACE_S. */
  manualLeaseS: z.number().int().min(LIMITS.connectionCheckS.min).max(LIMITS.connectionCheckS.max),
});
export type ServerSettings = z.infer<typeof serverSettingsSchema>;
export const serverSettingsPatchSchema = serverSettingsSchema.partial();

// ---- What the server returns ---------------------------------------------------

export type Quality = "GOOD" | "SUSPECT" | "MISSING";
export interface MetricValue {
  raw: number | null;
  filtered: number | null;
  calibrated: number | null;
  quality: Quality;
  reason: string | null;
}
export interface ReadingPoint {
  measuredAt: string;
  receivedAt: string;
  temperature: MetricValue;
  humidity: MetricValue;
  isSimulated: boolean;
  isReplay: boolean;
}

export type Outcome =
  | "PENDING" | "CONFIRMED" | "REJECTED" | "DUPLICATE" | "EXPIRED" | "LATE_CONFIRMED" | "LATE_REJECTED";
export interface CommandRecord {
  cmdId: string;
  type: "SET_ACTUATOR" | "STOP_ALL" | "SET_CONFIG" | "LOCATE";
  actuator: ActuatorId | null;
  power: number | null;
  config: Record<string, unknown> | null;
  source: CommandSource;
  issuedBy: string;
  isRenewal: boolean;
  outcome: Outcome;
  reason: string | null;
  remainingMs: number | null;
  issuedAt: string;
  ackedAt: string | null;
}

export interface DecisionEntry {
  id: number;
  at: string;
  actuator: ActuatorId;
  kind: "THRESHOLD" | "SCHEDULE" | "NONE";
  ruleId: number | null;
  ruleName: string | null;
  outcome: "ON" | "OFF" | "KEEP" | "WAIT" | "BLOCKED" | "PAUSED" | "MISSED" | "DONE";
  reason: string;
  inputs: Record<string, string | number | boolean | null>;
  cmdId: string | null;
}

export interface EventEntry {
  id: number;
  at: string;
  receivedAt: string;
  level: "INFO" | "WARN" | "ERROR";
  code: string;
  message: string;
  actuator: ActuatorId | null;
}

export type AlertCode = "SENSOR_FAULT" | "PUMP_FAULT" | "NODE_OFFLINE" | "DATA_STALE" | "RULE_NO_EFFECT" | "RULE_NO_HEAT";
/** A Rule or Schedule that is driving at least one device right now (pump between Bursts included). */
/** `pumpBurst`: when this Rule drives the pump, whether its Burst is on or resting, and until when (only the server knows). */
export interface RunningRule { kind: "RULE" | "SCHEDULE"; id: number; name: string; actuators: ActuatorId[]; pumpBurst?: { phase: "ON" | "REST"; until: string } }
export interface Alert { code: AlertCode; ruleKind?: "RULE" | "SCHEDULE"; ruleId?: number; ruleName?: string }

export interface ModeState { mode: "AUTO" | "MANUAL"; holdOffUntil: string | null }

export interface SystemState {
  serverTime: string;
  isBrokerConnected: boolean;
  node: {
    id: string;
    isOnline: boolean;
    firmware: string | null;
    ip: string | null;
    rssi: number | null;
    lastSeenAt: string | null;
    reportPeriodS: number | null;
    bufferPending: number;
  };
  reading: ReadingPoint | null;
  isStale: boolean;
  staleAfterS: number;
  rain: { wetPercent: number } | null;
  actuators: ActuatorsState | null;
  nodeSettings: NodeSettings | null;
  modes: Record<ActuatorId, ModeState>;
  alerts: Alert[];
  pendingCommands: CommandRecord[];
  running: RunningRule[];
  /** A person switched "Tìm nhà kính" on: the find-me tune plays again 3 s after each one ends, until switched off. */
  isLocating: boolean;
  /** An admin's Maintenance Lock: while set, only an admin may control anything (PUT /api/maintenance). */
  maintenance: { since: string; by: string } | null;
}

export interface RejectedMessage { id: number; receivedAt: string; topic: string; payload: string; reason: string }
export interface AuditEntry {
  id: number; at: string; username: string | null; action: string; result: "OK" | "DENIED"; detail: string | null; ip: string | null;
}

export interface Page<T> {
  data: T[];
  pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
}
export interface ApiErrorBody { error: { code: string; message: string; details: Record<string, unknown> } }

export type LiveMessage =
  | { type: "STATE"; data: SystemState }
  | { type: "READING"; data: ReadingPoint }
  | { type: "COMMAND"; data: CommandRecord }
  | { type: "EVENT"; data: EventEntry }
  | { type: "DECISION"; data: DecisionEntry };
