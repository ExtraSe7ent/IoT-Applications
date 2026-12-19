import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ackSchema, cmdSchema, commandRequestSchema, eventSchema, scheduleInputSchema, statusSchema, telemetrySchema, thresholdRuleInputSchema,
} from "../src/index.ts";

const schemas = { status: statusSchema, telemetry: telemetrySchema, ack: ackSchema, event: eventSchema, cmd: cmdSchema };

// The firmware's native tests read the same files, so both sides must agree.
describe.each(Object.entries(schemas))("fixtures: %s", (name, schema) => {
  const file = JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), "utf8"));
  it.each(Object.keys(file.valid))("accepts %s", (k) => expect(schema.safeParse(file.valid[k]).error).toBeUndefined());
  it.each(Object.keys(file.invalid))("refuses %s", (k) => expect(schema.safeParse(file.invalid[k]).success).toBe(false));
});

describe("command request from the browser", () => {
  const cmdId = "6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b";
  it("cannot claim to come from a Rule", () => {
    expect(commandRequestSchema.safeParse({ cmdId, type: "SET_ACTUATOR", actuator: "pump", power: 60 }).success).toBe(true);
    expect(commandRequestSchema.safeParse({ cmdId, type: "SET_ACTUATOR", actuator: "pump", power: 60, source: "RULE" }).success).toBe(false);
  });
  it("refuses an empty SET_CONFIG", () => expect(commandRequestSchema.safeParse({ cmdId, type: "SET_CONFIG" }).success).toBe(false));
});

describe("threshold rule", () => {
  const rule = { name: "Phun sương", isEnabled: true, actuator: "pump", metric: "HUMIDITY", onWhen: "BELOW", onAt: 60, offAt: 65, power: 60 };
  const ok = (r: object) => thresholdRuleInputSchema.safeParse(r).success;
  it("needs the lower limit below the upper one, at least 2 %RH apart", () => {
    expect(ok(rule)).toBe(true);
    expect(ok({ ...rule, offAt: 61 })).toBe(false);
    expect(ok({ ...rule, offAt: 55 })).toBe(false);
  });
  it("refuses a limit the sensor can never report", () => expect(ok({ ...rule, onAt: 90, offAt: 97 })).toBe(false));
  it("works the other way round for ABOVE, at least 1 °C apart", () => {
    const hot = { ...rule, metric: "TEMPERATURE", onWhen: "ABOVE", onAt: 32, offAt: 30 };
    expect(ok(hot)).toBe(true);
    expect(ok({ ...hot, offAt: 31.5 })).toBe(false);
    expect(ok({ ...hot, offAt: 33 })).toBe(false);
  });
});

describe("schedule", () => {
  const s = { name: "Đêm", isEnabled: true, actuator: "ceilingLight", days: ["MON"], start: "22:00", end: "02:00", power: 80 };
  it("may pass midnight but not be empty", () => {
    expect(scheduleInputSchema.safeParse(s).success).toBe(true);
    expect(scheduleInputSchema.safeParse({ ...s, end: "22:00" }).success).toBe(false);
    expect(scheduleInputSchema.safeParse({ ...s, start: "24:00" }).success).toBe(false);
  });
});
