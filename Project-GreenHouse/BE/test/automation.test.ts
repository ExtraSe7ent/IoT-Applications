import type { ActuatorId, ActuatorsState, Schedule, ThresholdRule } from "@greenhouse/contract";
import { describe, expect, it } from "vitest";
import { EMPTY_MEMORY, activeSchedule, afterRejection, decide, missedWindows, type Snapshot } from "../src/automation.ts";

const vn = (s: string) => Date.parse(`${s}+07:00`);
const T0 = vn("2026-12-21T03:00:00"); // a Monday
const stamp = "2026-12-01T00:00:00.000Z";
const mist: ThresholdRule = {
  id: 1, name: "Phun sương", isEnabled: true, targets: [{ actuator: "pump", power: 70 }], chime: true, metric: "HUMIDITY", onWhen: "BELOW", onAt: 60, offAt: 65,
  burstS: 15, restS: 60, pausedReason: null, updatedAt: stamp, updatedBy: "an",
};
const night: Schedule = {
  id: 7, name: "Đèn", isEnabled: true, targets: [{ actuator: "ceilingLight", power: 80 }], chime: true, days: ["MON", "WED", "FRI"], start: "03:00", end: "05:00",
  pausedReason: null, updatedAt: stamp, updatedBy: "an",
};
const lightAt = (power: number) => [{ actuator: "ceilingLight" as const, power }];
const outputs = (id: ActuatorId, on: boolean): ActuatorsState => ({
  pump: { power: 0, isOn: id === "pump" && on, source: null, state: "STOPPED", runRemainingMs: 0, cooldownRemainingMs: 0, leaseRemainingMs: null, faultReason: null },
  ceilingLight: { power: 0, isOn: id === "ceilingLight" && on, source: null, leaseRemainingMs: null },
});

/** Runs the Rules second by second against a Node that obeys; returns every order with its time. */
function play(id: ActuatorId, seconds: number, at: (t: number) => Partial<Snapshot> & { humidity?: number | null; temperature?: number }, start = T0) {
  let memory = EMPTY_MEMORY;
  let isOn = false;
  const orders: { t: number; power: number; isRenewal: boolean; reason: string | undefined; leaseS: number | undefined; quiet: boolean }[] = [];
  const decisions: string[] = [];
  const done: { t: number; kind: string; ruleId: number | null; reason: string }[] = [];
  let pausedAt: number | null = null;
  let paused: { kind: string; id: number; reason: string | undefined } | null = null;
  for (let t = 0; t <= seconds; t++) {
    const now = start + t * 1000;
    const { humidity, temperature, ...over } = at(t);
    const value = (v: number | null | undefined) => (v === undefined || v === null ? null : { value: v, measuredAt: now });
    const r = decide(id, {
      now, isOnline: true, values: { HUMIDITY: value(humidity), TEMPERATURE: value(temperature) }, staleAfterMs: 30_000, actuators: outputs(id, isOn),
      isManual: { pump: false, ceilingLight: false }, thresholdRules: [], schedules: [], noEffectCheckEnabled: true, noEffectBursts: 3, noEffectRise: 2,
      heatCheckEnabled: true, heatCheckMinutes: 10, heatRise: 1, runLimitS: 15, cooldownS: 10, checkS: 30, ...over,
    }, memory);
    memory = r.memory;
    if (r.decision) decisions.push(`${r.decision.outcome}:${r.decision.reason}`);
    if (r.done) done.push({ t, kind: r.done.kind, ruleId: r.done.ruleId, reason: r.done.reason });
    if (r.order) {
      orders.push({ t, power: r.order.power, isRenewal: r.order.isRenewal, reason: r.decision?.reason, leaseS: r.order.leaseS, quiet: r.order.quiet });
      isOn = r.order.power > 0;
    }
    if (r.pause) { pausedAt = t; paused = { ...r.pause, reason: r.decision?.reason }; break; }
  }
  return { orders, decisions: [...new Set(decisions)], pausedAt, paused, done };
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
    const { orders } = play("pump", 600, (t) => ({ thresholdRules: [{ ...mist, targets: lightAt(70) }], humidity: t % 2 ? 59.9 : 60.1 }));
    expect(orders).toEqual([]);
    const light = play("ceilingLight", 600, (t) => ({ thresholdRules: [{ ...mist, targets: lightAt(70) }], humidity: t % 2 ? 59.9 : 60.1 })).orders;
    expect(light.filter((o) => !o.isRenewal)).toHaveLength(1);
  });
  it("works for ABOVE on temperature", () => {
    const hot: ThresholdRule = { ...mist, targets: lightAt(70), metric: "TEMPERATURE", onWhen: "ABOVE", onAt: 32, offAt: 30 };
    const { orders } = play("ceilingLight", 60, (t) => ({ thresholdRules: [hot], temperature: t < 10 ? 32 : t < 30 ? 33 : t < 45 ? 31 : 30 }));
    expect(orders.filter((o) => !o.isRenewal).map((o) => [o.t, o.power])).toEqual([[10, 70], [45, 0]]);
  });
  it("stops when the data is missing or too old", () => {
    const { orders, decisions } = play("pump", 100, (t) => ({ ...rules, humidity: t < 5 ? 58 : null }));
    expect(orders.map((o) => [o.t, o.power])).toEqual([[0, 70], [5, 0]]);
    expect(decisions).toContain("KEEP:DATA_STALE");
  });
});

describe("long and short bursts", () => {
  it("keeps a burst longer than one lease alive by renewing it every 30 s", () => {
    const long = { ...mist, burstS: 100 };
    const { orders } = play("pump", 101, () => ({ thresholdRules: [long], noEffectCheckEnabled: false, runLimitS: 600, humidity: 58 }));
    expect(orders.map((o) => [o.t, o.power, o.isRenewal, o.leaseS])).toEqual([
      [0, 70, false, 45], [30, 70, true, 45], [60, 70, true, 45], [90, 70, true, 45], [100, 0, false, undefined],
    ]);
  });
  it("gives every burst the admin's check period plus 15 s as its Lease, like a person's \"on\", and renews a long one on that period", () => {
    const short = play("pump", 20, () => ({ thresholdRules: [mist], noEffectCheckEnabled: false, checkS: 90, humidity: 58 })).orders;
    expect(short.map((o) => [o.t, o.power, o.isRenewal, o.leaseS])).toEqual([[0, 70, false, 105], [15, 0, false, undefined]]);
    const long = play("pump", 200, () => ({ thresholdRules: [{ ...mist, burstS: 200 }], noEffectCheckEnabled: false, runLimitS: 600, checkS: 90, humidity: 58 })).orders;
    expect(long.map((o) => [o.t, o.isRenewal, o.leaseS])).toEqual([[0, false, 105], [90, true, 105], [180, true, 105], [200, false, undefined]]);
  });
  it("still ends a burst at the run limit the admin set", () => {
    const long = { ...mist, burstS: 100 };
    const { orders } = play("pump", 61, () => ({ thresholdRules: [long], noEffectCheckEnabled: false, runLimitS: 60, humidity: 58 }));
    expect(orders.filter((o) => !o.isRenewal).map((o) => [o.t, o.power])).toEqual([[0, 70], [60, 0]]);
  });
  it("rests at least one second more than the pump's cooldown, even when the rule asks for less", () => {
    const quick = { ...mist, burstS: 1, restS: 1 };
    const { orders } = play("pump", 30, () => ({ thresholdRules: [quick], noEffectCheckEnabled: false, cooldownS: 10, humidity: 58 }));
    expect(orders.map((o) => [o.t, o.power])).toEqual([[0, 70], [1, 0], [12, 70], [13, 0], [24, 70], [25, 0]]);
  });
});

describe("one rule, both devices", () => {
  const both = { ...mist, targets: [{ actuator: "pump" as const, power: 70 }, ...lightAt(40)] };
  it("bursts the pump and keeps the light on, each at its own power", () => {
    const at = () => ({ thresholdRules: [both], noEffectCheckEnabled: false, humidity: 58 });
    expect(play("pump", 20, at).orders.map((o) => [o.t, o.power])).toEqual([[0, 70], [15, 0]]);
    expect(play("ceilingLight", 20, at).orders.map((o) => [o.t, o.power])).toEqual([[0, 40]]);
  });
  it("is found by a schedule for either device", () => {
    const sched = { ...night, targets: [{ actuator: "pump" as const, power: 60 }, ...lightAt(80)] };
    expect(activeSchedule([sched], "pump", vn("2026-12-21T03:30:00"))).not.toBeNull();
    expect(activeSchedule([sched], "ceilingLight", vn("2026-12-21T03:30:00"))).not.toBeNull();
  });
});

describe("sound", () => {
  it("asks the Node to stay quiet, on and off, when the rule says so", () => {
    const silent = { ...mist, chime: false };
    const { orders } = play("pump", 20, () => ({ thresholdRules: [silent], noEffectCheckEnabled: false, humidity: 58 }));
    expect(orders.map((o) => [o.power, o.quiet])).toEqual([[70, true], [0, true]]);
  });
  it("chimes by default", () => {
    const { orders } = play("ceilingLight", 5, () => ({ schedules: [night] }), vn("2026-12-21T03:00:00"));
    expect(orders[0]).toMatchObject({ power: 80, quiet: false });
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
  it("uses the admin's number of bursts and rise: 5 bursts without a 6 %RH rise", () => {
    const admin = { thresholdRules: [mist], noEffectBursts: 5, noEffectRise: 6 };
    expect(play("pump", 1000, () => ({ ...admin, humidity: 58 })).pausedAt).toBe(375); // 5 × (15 s + 60 s)
    // a 2.5 %RH rise was enough before; under a 6 %RH rule it still counts as no effect
    expect(play("pump", 1000, (t) => ({ ...admin, humidity: t < 160 ? 55 : 57.5 })).pausedAt).toBe(375);
    expect(play("pump", 1000, (t) => ({ ...admin, humidity: t < 160 ? 55 : 61 })).pausedAt).toBe(600);
  });
  const pumpTime: Schedule = { ...night, targets: [{ actuator: "pump", power: 60 }], burstS: 15, restS: 60 };
  it("pauses a pump schedule too, with the same numbers, and names the schedule", () => {
    const { orders, paused, pausedAt } = play("pump", 1000, () => ({ schedules: [pumpTime], humidity: 58 }));
    expect(orders.filter((o) => o.power > 0)).toHaveLength(3);
    expect(pausedAt).toBe(225);
    expect(paused).toEqual({ kind: "SCHEDULE", id: 7, reason: "NO_EFFECT" });
  });
  it("leaves a pump schedule running while humidity rises, or when the check is off", () => {
    expect(play("pump", 1000, (t) => ({ schedules: [pumpTime], humidity: 50 + Math.floor(t / 75) * 2 })).pausedAt).toBeNull();
    expect(play("pump", 1000, () => ({ schedules: [pumpTime], noEffectCheckEnabled: false, humidity: 58 })).pausedAt).toBeNull();
  });
  it("does not judge a pump schedule without a humidity reading", () => {
    expect(play("pump", 1000, () => ({ schedules: [pumpTime], humidity: null })).pausedAt).toBeNull();
  });
  it("does not count a threshold rule's bursts toward a schedule, or the other way round", () => {
    // The rule bursts at 0 s and 75 s; the window opens at 120 s, while the pump rests until 150 s.
    // The schedule counts its own bursts from zero (150, 225, 300 s) and pauses after the third one's rest.
    const at = () => ({ thresholdRules: [mist], schedules: [{ ...pumpTime, start: "03:02", end: "05:00" }], humidity: 58 });
    const { paused, pausedAt } = play("pump", 2000, at);
    expect(paused).toMatchObject({ kind: "SCHEDULE" });
    expect(pausedAt).toBe(375);
  });
  it("does not count bursts the Node refused", () => {
    const m = afterRejection({ ...EMPTY_MEMORY, noEffect: { key: "THRESHOLD:1:x", count: 2, baseline: 58 } }, T0, null);
    expect(m.noEffect!.count).toBe(1);
    expect(m.retryAt).toBe(T0 + 30_000);
  });
});

describe("heater check", () => {
  const cold: ThresholdRule = { ...mist, targets: lightAt(100), metric: "TEMPERATURE", onWhen: "BELOW", onAt: 20, offAt: 25 };
  it("switches the light off and pauses the rule when it has been on 10 min without a 1 °C rise", () => {
    const { orders, paused, pausedAt } = play("ceilingLight", 1000, () => ({ thresholdRules: [cold], temperature: 18 }));
    expect(pausedAt).toBe(600);
    expect(paused).toEqual({ kind: "THRESHOLD", id: 1, reason: "NO_HEAT" });
    expect(orders.at(-1)).toMatchObject({ t: 600, power: 0 });
  });
  it("starts the 10 min again each time the temperature has risen 1 °C", () => {
    // +1 °C every 8 min: never 10 min without a rise.
    expect(play("ceilingLight", 1800, (t) => ({ thresholdRules: [cold], temperature: 15 + Math.floor(t / 480) })).pausedAt).toBeNull();
  });
  it("uses the admin's minutes and rise, and can be switched off", () => {
    expect(play("ceilingLight", 1000, () => ({ thresholdRules: [cold], heatCheckMinutes: 5, temperature: 18 })).pausedAt).toBe(300);
    // a 1 °C rise is not enough when the admin asks for 2 °C
    expect(play("ceilingLight", 1000, (t) => ({ thresholdRules: [cold], heatRise: 2, temperature: t < 300 ? 17 : 18 })).pausedAt).toBe(600);
    expect(play("ceilingLight", 1000, () => ({ thresholdRules: [cold], heatCheckEnabled: false, temperature: 18 })).pausedAt).toBeNull();
  });
  it("pauses a light schedule too", () => {
    const { paused, pausedAt } = play("ceilingLight", 1000, () => ({ schedules: [night], temperature: 22 }));
    expect([pausedAt, paused]).toEqual([600, { kind: "SCHEDULE", id: 7, reason: "NO_HEAT" }]);
  });
  it("does not judge without a temperature reading, or a light rule that follows humidity or cools", () => {
    expect(play("ceilingLight", 1000, () => ({ schedules: [night] })).pausedAt).toBeNull();
    expect(play("ceilingLight", 1000, () => ({ thresholdRules: [{ ...mist, targets: lightAt(70) }], humidity: 50, temperature: 18 })).pausedAt).toBeNull();
    const hot = { ...cold, onWhen: "ABOVE" as const, onAt: 32, offAt: 30 };
    expect(play("ceilingLight", 1000, () => ({ thresholdRules: [hot], temperature: 35 })).pausedAt).toBeNull();
  });
});

describe("done", () => {
  it("says a threshold rule is done when it reaches its off limit, once", () => {
    const { done } = play("pump", 300, (t) => ({ thresholdRules: [mist], noEffectCheckEnabled: false, humidity: t < 100 ? 58 : 66 }));
    expect(done).toEqual([{ t: 100, kind: "THRESHOLD", ruleId: 1, reason: "REACHED_OFF_LIMIT" }]);
  });
  it("says a schedule is done when its window ends, for the light and for a resting pump", () => {
    expect(play("ceilingLight", 130, () => ({ schedules: [night], heatCheckEnabled: false }), vn("2026-12-21T04:58:00")).done)
      .toEqual([{ t: 120, kind: "SCHEDULE", ruleId: 7, reason: "WINDOW_ENDED" }]);
    const pumpTime = { ...night, targets: [{ actuator: "pump" as const, power: 60 }], burstS: 15, restS: 60 };
    expect(play("pump", 130, () => ({ schedules: [pumpTime], humidity: 58 }), vn("2026-12-21T04:58:00")).done).toEqual([{ t: 120, kind: "SCHEDULE", ruleId: 7, reason: "WINDOW_ENDED" }]);
  });
  it("does not call it done when the data went stale, a person took over, or the schedule was switched off", () => {
    expect(play("pump", 300, (t) => ({ thresholdRules: [mist], noEffectCheckEnabled: false, humidity: t < 100 ? 58 : null })).done).toEqual([]);
    expect(play("pump", 300, (t) => ({ thresholdRules: [mist], noEffectCheckEnabled: false, humidity: 58, isManual: { pump: t >= 100, ceilingLight: false } })).done).toEqual([]);
    expect(play("ceilingLight", 100, (t) => ({ schedules: [{ ...night, isEnabled: t < 50 }], heatCheckEnabled: false })).done).toEqual([]);
  });
});

describe("schedule", () => {
  it("keeps the light on for the whole window, checking in every period the admin set with 15 s to spare, then switches it off", () => {
    const { orders } = play("ceilingLight", 130, () => ({ schedules: [night] }), vn("2026-12-21T04:58:00"));
    expect(orders.map((o) => [o.t, o.power, o.isRenewal, o.leaseS])).toEqual([[0, 80, false, 45], [30, 80, true, 45], [60, 80, true, 45], [90, 80, true, 45], [120, 0, false, undefined]]);
    const slow = play("ceilingLight", 130, () => ({ schedules: [night], checkS: 90 }), vn("2026-12-21T04:58:00")).orders;
    expect(slow.map((o) => [o.t, o.isRenewal, o.leaseS])).toEqual([[0, false, 105], [90, true, 105], [120, false, undefined]]);
  });
  it("a longer check period set while the light is on renews on the old period once, so the Lease on the Node never runs out", () => {
    const { orders } = play("ceilingLight", 130, (t) => ({ schedules: [night], checkS: t < 5 ? 10 : 90 }), vn("2026-12-21T04:58:00"));
    expect(orders.map((o) => [o.t, o.isRenewal, o.leaseS])).toEqual([[0, false, 25], [10, true, 105], [100, true, 105], [120, false, undefined]]);
  });
  it.each([["2026-12-21T02:59:59", false], ["2026-12-21T03:00:00", true], ["2026-12-21T04:59:59", true], ["2026-12-21T05:00:00", false], ["2026-12-22T03:30:00", false]])(
    "at %s is active: %s", (at, want) => expect(activeSchedule([night], "ceilingLight", vn(at)) !== null).toBe(want));
  it("passes midnight, on the day it started", () => {
    const late = { ...night, days: ["MON" as const], start: "22:00", end: "02:00" };
    expect(activeSchedule([late], "ceilingLight", vn("2026-12-22T01:30:00"))).not.toBeNull();
    expect(activeSchedule([late], "ceilingLight", vn("2026-12-21T01:30:00"))).toBeNull();
  });
  it("lets the window that started first decide while two overlap", () => {
    const second = { ...night, id: 8, start: "04:00", end: "06:00", targets: lightAt(30) };
    expect(activeSchedule([second, night], "ceilingLight", vn("2026-12-21T04:30:00"))!.id).toBe(7);
    expect(activeSchedule([second, night], "ceilingLight", vn("2026-12-21T05:30:00"))!.id).toBe(8);
  });
  it("outranks a threshold rule while its window is open: Manual › Schedule › Threshold", () => {
    const pumpTime = { ...night, targets: [{ actuator: "pump" as const, power: 60 }] };
    // Humid enough for the threshold rule to want the pump off: the schedule still runs it.
    expect(play("pump", 5, () => ({ thresholdRules: [mist], schedules: [pumpTime], humidity: 70 })).orders[0]).toMatchObject({ power: 60, reason: "SCHEDULE_ACTIVE" });
    // Dry enough for the threshold rule to want its own power: the schedule's power wins.
    expect(play("pump", 5, () => ({ thresholdRules: [mist], schedules: [pumpTime], humidity: 40 })).orders[0]).toMatchObject({ power: 60, reason: "SCHEDULE_ACTIVE" });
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
