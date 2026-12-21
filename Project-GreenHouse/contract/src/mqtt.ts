// CONTRACT.md §1 and §2: what the Node and the server say to each other over MQTT.
import { z } from "zod";
import { ACTUATOR_IDS, LIMITS, REPORT_PERIODS_S } from "./constants.ts";

export const actuatorIdSchema = z.enum(ACTUATOR_IDS);
export type ActuatorId = z.infer<typeof actuatorIdSchema>;

export const commandSourceSchema = z.enum(["MANUAL", "RULE", "SCHEDULE"]);
export type CommandSource = z.infer<typeof commandSourceSchema>;

export const pumpStateSchema = z.enum(["STOPPED", "RUNNING", "FAULT"]);
export type PumpState = z.infer<typeof pumpStateSchema>;

const v = z.literal(1);
const bootId = z.string().min(1).max(32);
const ms = z.number().int().nonnegative();
const power = z.number().int().min(0).max(100);

export const statusSchema = z.object({
  v,
  state: z.enum(["ONLINE", "OFFLINE"]),
  bootId: bootId.optional(),
  firmware: z.string().max(32).optional(),
  ip: z.string().max(45).optional(),
});
export type NodeStatus = z.infer<typeof statusSchema>;

export const sensorErrorSchema = z.enum(["I2C_TIMEOUT", "SENSOR_ERROR", "OUT_OF_RANGE"]);

const sensorSchema = z.object({
  temperature: z.number().nullable(),
  humidity: z.number().nullable(),
  error: sensorErrorSchema.nullable(),
  sampleAgeMs: ms.optional(),
  rain: z.object({ wetPercent: z.number().min(0).max(100) }).nullable().optional(),
});

const pumpSchema = z.object({
  power,
  isOn: z.boolean(),
  source: commandSourceSchema.nullable(),
  state: pumpStateSchema,
  runRemainingMs: ms,
  cooldownRemainingMs: ms,
  leaseRemainingMs: ms.nullable(),
  faultReason: z.string().max(64).nullable(),
});
const ceilingLightSchema = z.object({
  power,
  isOn: z.boolean(),
  source: commandSourceSchema.nullable(),
  leaseRemainingMs: ms.nullable(),
});
export const actuatorsSchema = z.object({ pump: pumpSchema, ceilingLight: ceilingLightSchema });
export type ActuatorsState = z.infer<typeof actuatorsSchema>;

export const nodeSettingsSchema = z.object({
  runLimitS: z.number().int().min(LIMITS.runLimitS.min).max(LIMITS.runLimitS.max),
  cooldownS: z.number().int().min(LIMITS.cooldownS.min).max(LIMITS.cooldownS.max),
  pumpMinPower: power,
  chimesEnabled: z.boolean(),
});
export type NodeSettings = z.infer<typeof nodeSettingsSchema>;

const readingPart = { v, bootId, seq: z.number().int().positive(), ageMs: ms, sensor: sensorSchema };

export const liveTelemetrySchema = z.object({
  ...readingPart,
  replay: z.literal(false).optional(),
  uptimeMs: ms,
  reportPeriodS: z.number().int().positive(),
  rssi: z.number(),
  actuators: actuatorsSchema,
  settings: nodeSettingsSchema,
  buffer: z.object({ pending: ms, dropped: ms }),
  diag: z.object({ maxLoopMs: z.number().nonnegative(), freeHeap: ms }),
  alerts: z.array(z.enum(["SENSOR_FAULT", "PUMP_FAULT"])),
});
export type LiveTelemetry = z.infer<typeof liveTelemetrySchema>;

export const replayTelemetrySchema = z.object({ ...readingPart, replay: z.literal(true) });
export type ReplayTelemetry = z.infer<typeof replayTelemetrySchema>;

export const telemetrySchema = z.union([replayTelemetrySchema, liveTelemetrySchema]);

export const ackSchema = z.object({
  v,
  cmdId: z.string().min(1).max(64),
  status: z.enum(["APPLIED", "REJECTED", "DUPLICATE"]),
  reason: z.string().max(64).nullable(),
  details: z.object({ remainingMs: ms.optional() }).nullable().optional(),
  actuators: actuatorsSchema.optional(),
});
export type Ack = z.infer<typeof ackSchema>;

export const eventSchema = z.object({
  v,
  bootId,
  level: z.enum(["INFO", "WARN", "ERROR"]),
  code: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
  message: z.string().max(200),
  actuator: actuatorIdSchema.optional(),
  ageMs: ms,
  actuators: actuatorsSchema.optional(),
});
export type NodeEvent = z.infer<typeof eventSchema>;

// §2.3 Commands. The browser sends the "intent" part; the server adds the envelope.
const cmdId = z.uuid();
const setActuator = { type: z.literal("SET_ACTUATOR"), actuator: actuatorIdSchema, power };
const setConfig = {
  type: z.literal("SET_CONFIG"),
  ...nodeSettingsSchema.partial().shape,
  reportPeriodS: z.literal(REPORT_PERIODS_S).optional(),
};
const envelope = { v, cmdId, expiresAt: ms };

export const cmdSchema = z.discriminatedUnion("type", [
  z.object({
    ...envelope,
    ...setActuator,
    source: commandSourceSchema,
    leaseS: z.number().int().min(LIMITS.leaseS.min).max(LIMITS.leaseS.max).optional(),
    /** Automatic Commands only: switch without the on/off chime (the Rule's sound is off). */
    quiet: z.boolean().optional(),
    /** The server renewing a Lease it set (2026-12-20): the Node applies it only while that device is still on, else LEASE_ENDED. */
    renew: z.boolean().optional(),
  }).refine((c) => c.power === 0 || c.leaseS !== undefined, "every \"on\" needs leaseS"),
  z.object({ ...envelope, type: z.literal("STOP_ALL"), source: commandSourceSchema }),
  z.object({ ...envelope, ...setConfig }),
  z.object({ ...envelope, type: z.literal("LOCATE") }),
]);
export type Cmd = z.infer<typeof cmdSchema>;

/** Body of POST /api/commands. Strict: nobody can slip in `source` or `leaseS`. */
export const commandRequestSchema = z.discriminatedUnion("type", [
  z.strictObject({ cmdId, ...setActuator }),
  z.strictObject({ cmdId, type: z.literal("STOP_ALL") }),
  z.strictObject({ cmdId, ...setConfig }).refine((c) => Object.keys(c).length > 2, "no setting given"),
  z.strictObject({ cmdId, type: z.literal("LOCATE") }),
]);
export type CommandRequest = z.infer<typeof commandRequestSchema>;

export const topics = (nodeId: string) => {
  const base = `greenhouse/${nodeId}`;
  return { status: `${base}/status`, telemetry: `${base}/telemetry`, event: `${base}/event`, ack: `${base}/ack`, cmd: `${base}/cmd` };
};
