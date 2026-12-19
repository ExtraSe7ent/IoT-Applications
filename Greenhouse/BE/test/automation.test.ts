import type { ActuatorId, ActuatorsState, Schedule, ThresholdRule } from "@greenhouse/contract";
import { describe, expect, it } from "vitest";
import { EMPTY_MEMORY, activeSchedule, afterRejection, decide, missedWindows, type Snapshot } from "../src/automation.ts";

const vn = (s: string) => Date.parse(`${s}+07:00`);
const T0 = vn("2026-12-21T03:00:00"); // a Monday
const stamp = "2026-12-01T00:00:00.000Z";
const mist: ThresholdRule = {
  id: 1, name: "Phun sương", isEnabled: true, actuator: "pump", metric: "HUMIDITY", onWhen: "BELOW", onAt: 60, offAt: 65, power: 70,
  burstS: 15, restS: 60, pausedReason: null, updatedAt: stamp, updatedBy: "an",
};
const night: Schedule = {
  id: 7, name: "Đèn", isEnabled: true, actuator: "ceilingLight", days: ["MON", "WED", "FRI"], start: "03:00", end: "05:00", power: 80, updatedAt: stamp, updatedBy: "an",
};
const outputs = (id: ActuatorId, on: boolean): ActuatorsState => ({
  pump: { power: 0, isOn: id === "pump" && on, source: null, state: "STOPPED", runRemainingMs: 0, cooldownRemainingMs: 0, leaseRemainingMs: null, faultReason: null },
  ceilingLight: { power: 0, isOn: id === "ceilingLight" && on, source: null, leaseRemainingMs: null },
});

/** Runs the Rules second by second against a Node that obeys; returns every order with its time. */
function play(id: ActuatorId, seconds: number, at: (t: number) => Partial<Snapshot> & { humidity?: number | null; temperature?: number }, start = T0) {
  let memory = EMPTY_MEMORY;
  let isOn = false;
  const orders: { t: number; power: number; isRenewal: boolean; reason: string | undefined }[] = [];
  const decisions: string[] = [];
  let pausedAt: number | null = null;
  for (let t = 0; t <= seconds; t++) {
    const now = start + t * 1000;
    const { humidity, temperature, ...over } = at(t);
    const value = (v: number | null | undefined) => (v === undefined || v === null ? null : { value: v, measuredAt: now });
    const r = decide(id, {
      now, isOnline: true, values: { HUMIDITY: value(humidity), TEMPERATURE: value(temperature) }, staleAfterMs: 30_000, actuators: outputs(id, isOn),
      isManual: { pump: false, ceilingLight: false }, thresholdRules: [], schedules: [], noEffectCheckEnabled: true, runLimitS: 15, cooldownS: 10, ...over,
    }, memory);
    memory = r.memory;
    if (r.decision) decisions.push(`${r.decision.outcome}:${r.decision.reason}`);
    if (r.order) { orders.push({ t, power: r.order.power, isRenewal: r.order.isRenewal, reason: r.decision?.reason }); isOn = r.order.power > 0; }
    if (r.pauseRuleId !== null) { pausedAt = t; break; }
  }
  return { orders, decisions: [...new Set(decisions)], pausedAt };
}

describe("threshold rule with two limits", () => {
  const rules = { thresholdRules: [mist], noEffectCheckEnabled: false };
  it("pumps in bursts of 15 s with the chosen rest while it is too dry", () => {
    const { orders } = play("pump", 160, () => ({ ...rules, humidity: 58 }));
    expect(orders.map((o) => [o.t, o.power])).toEqual([[0, 70], [15, 0], [75, 70], [90, 0], [150, 70]]);
  });
  it("does not start inside the band, and starts below the lower limit", () => {
    expect(play("pump", 60, () => ({ ...rules, humidity: 62 })).orders).toEqual([]);
    expect(play("pump", 5, () => ({ ...rules, humidity: 60 })).orders).toEqual([]);
  });
  it("keeps going inside the band until the upper limit is reached", () => {
    const { orders } = play("pump", 300, (t) => ({ ...rules, humidity: t < 20 ? 58 : t < 160 ? 63 : 65 }));
    expect(orders.filter((o) => o.power > 0).map((o) => o.t)).toEqual([0, 75, 150]);
    expect(orders.at(-1)).toMatchObject({ t: 160, power: 0, reason: "REACHED_OFF_LIMIT" });
  });
  it("does not flap when the value swings around the lower limit", () => {
    const { orders } = play("pump", 600, (t) => ({ thresholdRules: [{ ...mist, actuator: "ceilingLight" }], humidity: t % 2 ? 59.9 : 60.1 }));
    expect(orders).toEqual([]);
    const light = play("ceilingLight", 600, (t) => ({ thresholdRules: [{ ...mist, actuator: "ceilingLight" }], humidity: t % 2 ? 59.9 : 60.1 })).orders;
    expect(light.filter((o) => !o.isRenewal)).toHaveLength(1);
  });
  it("works for ABOVE on temperature", () => {
    const hot: ThresholdRule = { ...mist, actuator: "ceilingLight", metric: "TEMPERATURE", onWhen: "ABOVE", onAt: 32, offAt: 30 };
    const { orders } = play("ceilingLight", 60, (t) => ({ thresholdRules: [hot], temperature: t < 10 ? 32 : t < 30 ? 33 : t < 45 ? 31 : 30 }));
    expect(orders.filter((o) => !o.isRenewal).map((o) => [o.t, o.power])).toEqual([[10, 70], [45, 0]]);
  });
  it("stops when the data is missing or too old", () => {
    const { orders, decisions } = play("pump", 100, (t) => ({ ...rules, humidity: t < 5 ? 58 : null }));
    expect(orders.map((o) => [o.t, o.power])).toEqual([[0, 70], [5, 0]]);
    expect(decisions).toContain("KEEP:DATA_STALE");
  });
});

describe("no-effect check", () => {
  it("pauses the rule after three bursts without a 2 %RH rise", () => {
    const { orders, pausedAt } = play("pump", 1000, () => ({ thresholdRules: [mist], humidity: 58 }));
    expect(orders.filter((o) => o.power > 0)).toHaveLength(3);
    expect(pausedAt).toBe(225); // 3 × (15 s + 60 s)
  });
  it("counts again from zero when humidity has risen", () => {
    // Three Bursts from 55 % reach 57.5 % at 160 s: a new count starts at 225 s and ends three Bursts later.
    expect(play("pump", 1000, (t) => ({ thresholdRules: [mist], humidity: t < 160 ? 55 : 57.5 })).pausedAt).toBe(450);
  });
  it("can be switched off", () => expect(play("pump", 1000, () => ({ thresholdRules: [mist], noEffectCheckEnabled: false, humidity: 58 })).pausedAt).toBeNull());
  it("does not count bursts the Node refused", () => {
    const m = afterRejection({ ...EMPTY_MEMORY, noEffect: { count: 2, baseline: 58 } }, T0, null);
    expect(m.noEffect!.count).toBe(1);
    expect(m.retryAt).toBe(T0 + 30_000);
  });
});

describe("schedule", () => {
  it("keeps the light on for the whole window, renewing every 30 s, then switches it off", () => {
    const { orders } = play("ceilingLight", 130, () => ({ schedules: [night] }), vn("2026-12-21T04:58:00"));
    expect(orders.map((o) => [o.t, o.power, o.isRenewal])).toEqual([[0, 80, false], [30, 80, true], [60, 80, true], [90, 80, true], [120, 0, false]]);
  });
  it.each([["2026-12-21T02:59:59", false], ["2026-12-21T03:00:00", true], ["2026-12-21T04:59:59", true], ["2026-12-21T05:00:00", false], ["2026-12-22T03:30:00", false]])(
    "at %s is active: %s", (at, want) => expect(activeSchedule([night], "ceilingLight", vn(at)) !== null).toBe(want));
  it("passes midnight, on the day it started", () => {
    const late = { ...night, days: ["MON" as const], start: "22:00", end: "02:00" };
    expect(activeSchedule([late], "ceilingLight", vn("2026-12-22T01:30:00"))).not.toBeNull();
    expect(activeSchedule([late], "ceilingLight", vn("2026-12-21T01:30:00"))).toBeNull();
  });
  it("lets the window that started first decide while two overlap", () => {
    const second = { ...night, id: 8, start: "04:00", end: "06:00", power: 30 };
    expect(activeSchedule([second, night], "ceilingLight", vn("2026-12-21T04:30:00"))!.id).toBe(7);
    expect(activeSchedule([second, night], "ceilingLight", vn("2026-12-21T05:30:00"))!.id).toBe(8);
  });
  it("yields to a threshold rule that has reached its off limit, but runs inside the band", () => {
    const pumpTime = { ...night, actuator: "pump" as const, power: 60 };
    expect(play("pump", 30, () => ({ thresholdRules: [mist], schedules: [pumpTime], humidity: 70 })).orders).toEqual([]);
    expect(play("pump", 5, () => ({ thresholdRules: [mist], schedules: [pumpTime], humidity: 62 })).orders[0]).toMatchObject({ power: 60, reason: "SCHEDULE_ACTIVE" });
  });
  it("reports windows that passed while the server was off, but not one that is still open", () => {
    const off = (from: string, to: string) => missedWindows([night], vn(from), vn(to)).length;
    expect(off("2026-12-20T20:00:00", "2026-12-21T08:00:00")).toBe(1);
    expect(off("2026-12-20T20:00:00", "2026-12-21T04:00:00")).toBe(0);
    expect(off("2026-12-21T03:30:00", "2026-12-21T08:00:00")).toBe(0);
  });
});

describe("who decides", () => {
  it("leaves a manual Actuator and an offline Node alone", () => {
    expect(play("pump", 30, () => ({ thresholdRules: [mist], humidity: 50, isManual: { pump: true, ceilingLight: false } })).orders).toEqual([]);
    expect(play("pump", 30, () => ({ thresholdRules: [mist], humidity: 50, isOnline: false })).orders).toEqual([]);
  });
});
