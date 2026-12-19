import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ackSchema, cmdSchema, commandRequestSchema, eventSchema, scheduleInputSchema, schedulePatchSchema, statusSchema, telemetrySchema, thresholdRuleInputSchema, thresholdRulePatchSchema,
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
  const rule = { name: "Phun sương", isEnabled: true, targets: [{ actuator: "pump", power: 60 }], metric: "HUMIDITY", onWhen: "BELOW", onAt: 60, offAt: 65 };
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
  it("switches one or both Actuators, each once, and beeps unless told not to", () => {
    const both = { ...rule, targets: [{ actuator: "pump", power: 80 }, { actuator: "ceilingLight", power: 30 }] };
    expect(thresholdRuleInputSchema.parse(both).chime).toBe(true);
    expect(thresholdRuleInputSchema.parse({ ...both, chime: false }).chime).toBe(false);
    expect(ok({ ...rule, targets: [] })).toBe(false);
    expect(ok({ ...rule, targets: [{ actuator: "pump", power: 60 }, { actuator: "pump", power: 70 }] })).toBe(false);
  });
  it("takes bursts from 1 s with no small upper limit", () => {
    expect(ok({ ...rule, burstS: 1, restS: 1 })).toBe(true);
    expect(ok({ ...rule, burstS: 3600, restS: 7200 })).toBe(true);
    expect(ok({ ...rule, burstS: 0 })).toBe(false);
  });
  it("leaves the sound alone when a patch does not mention it", () => {
    expect(thresholdRulePatchSchema.parse({ name: "x" })).not.toHaveProperty("chime");
    expect(schedulePatchSchema.parse({ name: "x" })).not.toHaveProperty("chime");
  });
});

describe("schedule", () => {
  const s = { name: "Đêm", isEnabled: true, targets: [{ actuator: "ceilingLight", power: 80 }], days: ["MON"], start: "22:00", end: "02:00" };
  it("may pass midnight but not be empty", () => {
    expect(scheduleInputSchema.safeParse(s).success).toBe(true);
    expect(scheduleInputSchema.safeParse({ ...s, end: "22:00" }).success).toBe(false);
    expect(scheduleInputSchema.safeParse({ ...s, start: "24:00" }).success).toBe(false);
  });
});
