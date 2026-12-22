import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ReadingPoint } from "@greenhouse/contract";
import { mergeReadings, nearest, segments, timeTicks, usualGap, valueAxis, type ChartPoint } from "../src/lib/chart.ts";
import { ALERT, eventText, reasonText, ruleSentence, scheduleSentence } from "../src/lib/text.ts";
import { formatDuration, fromLocalInput, toLocalInput } from "../src/lib/time.ts";

const p = (t: number, value: number | null, quality: ChartPoint["quality"] = value === null ? "MISSING" : "GOOD"): ChartPoint => ({ t, value, raw: value, quality, reason: null });

describe("the chart", () => {
  it("leaves a gap for a missing value and for lost time", () => {
    const runs = segments([p(0, 1), p(5, 2), p(10, null), p(15, 3), p(90, 4)], 20);
    expect(runs.map((r) => r.map((x) => x.t))).toEqual([[0, 5], [15], [90]]);
  });
  it("does not draw a suspect value into the line", () => {
    expect(segments([p(0, 1), p(5, null, "SUSPECT"), p(10, 2)], 20)).toHaveLength(1);
  });
  it("judges a gap by the usual distance", () => { expect(usualGap([p(0, 1), p(10_000, 1), p(20_000, 1), p(500_000, 1)])).toBe(30_000); });
  it("does not blow a flat line up to full height", () => {
    const a = valueAxis([27.1, 27.2], 4);
    expect(a.max - a.min).toBeGreaterThanOrEqual(4);
  });
  it("puts ticks on round Vietnamese hours", () => {
    const t = timeTicks(Date.parse("2026-12-19T00:10:00Z"), Date.parse("2026-12-20T00:10:00Z"), 5);
    expect(new Date(t[0]!).toISOString()).toBe("2026-12-19T05:00:00.000Z");
  });
  it("merges loaded and live readings without losing or doubling one", () => {
    const m = { raw: 1, filtered: 1, calibrated: 1, quality: "GOOD" as const, reason: null };
    const r = (time: string): ReadingPoint => ({ measuredAt: `2026-12-19T${time}Z`, receivedAt: `2026-12-19T${time}Z`, temperature: m, humidity: m, isSimulated: false, isReplay: false });
    const shown = [r("10:00:05.000"), r("10:00:10.000")];
    const loaded = [r("09:00:00.000"), r("10:00:00.000"), r("10:00:05.000")];
    expect(mergeReadings(shown, loaded, Date.parse("2026-12-19T09:30:00Z")).map((x) => x.measuredAt.slice(11, 19))).toEqual(["10:00:00", "10:00:05", "10:00:10"]);
  });
  it("finds the closest point", () => { expect([0, 4, 6, 99].map((t) => nearest([p(0, 1), p(5, 1), p(10, 1)], t))).toEqual([0, 1, 1, 2]); });
});

describe("the words", () => {
  it("covers every code the contract allows", () => {
    const contract = readFileSync(join(import.meta.dirname, "../../plan/CONTRACT.md"), "utf8");
    const codes = (from: string, to: string) => [...contract.split(from)[1]!.split(to)[0]!.matchAll(/`([A-Z][A-Z0-9]+(?:_[A-Z0-9]+)*)`/g)].map((m) => m[1]!);
    const reasons = [...codes("| `reason` (when `REJECTED`) |", "The Node remembers"), ...codes("Decision reasons:", "or the Node"), "SPIKE", "OUT_OF_RANGE", "I2C_TIMEOUT", "SENSOR_ERROR"];
    expect(reasons.length).toBeGreaterThan(20);
    for (const c of reasons) expect(reasonText(c), c).not.toBe(c);
    const events = codes("`ERROR`. Codes:", "\n");
    expect(events).toHaveLength(16);
    for (const c of events) expect(eventText(c), c).not.toBe(c);
    for (const a of Object.values(ALERT)) expect(a.detail.length).toBeGreaterThan(10);
  });
  it("writes rules and schedules as one sentence, pump first, with the pump's power as people see it", () => {
    const rule = { name: "a", isEnabled: true, chime: true, metric: "TEMPERATURE", onWhen: "BELOW", onAt: 18.5, offAt: 20 } as const;
    expect(ruleSentence({ ...rule, targets: [{ actuator: "ceilingLight", power: 40 }] }, 60)).toBe("Khi nhiệt độ dưới 18,5 °C thì bật đèn sưởi 40 %; lên tới 20 °C thì tắt.");
    expect(ruleSentence({ ...rule, targets: [{ actuator: "ceilingLight", power: 80 }, { actuator: "pump", power: 70 }] }, 60)).toBe("Khi nhiệt độ dưới 18,5 °C thì bật bơm 25 % và đèn sưởi 80 %; lên tới 20 °C thì tắt.");
    expect(scheduleSentence({ name: "a", isEnabled: true, chime: true, targets: [{ actuator: "pump", power: 80 }], days: ["MON", "WED", "FRI"], start: "23:15", end: "01:45" }, 60))
      .toBe("Thứ Hai, Thứ Tư, Thứ Sáu, 23:15 – 01:45 hôm sau: bật bơm 50 %.");
  });
});

it("reads and writes form times as Vietnamese time", () => {
  const t = Date.parse("2026-12-19T17:30:00Z");
  expect(toLocalInput(t)).toBe("2026-12-20T00:30");
  expect(fromLocalInput("2026-12-20T00:30")).toBe(t);
  expect(formatDuration(133_000)).toBe("2 phút 13 giây");
});

describe("fixed chart scale", () => {
  it("keeps 0–100 with a tick every 20, and widens only when a value falls outside", async () => {
    const { fixedAxis } = await import("../src/lib/chart.ts");
    expect(fixedAxis([25, 70], [0, 100])).toEqual({ min: 0, max: 100, ticks: [0, 20, 40, 60, 80, 100] });
    expect(fixedAxis([-5], [0, 100]).min).toBe(-20);
  });
});

describe("what a settings Command did", () => {
  it("names the new report period instead of a general 'saved'", async () => {
    const { describeCommand } = await import("../src/lib/text.ts");
    expect(describeCommand({ type: "SET_CONFIG", actuator: null, power: null, config: { reportPeriodS: 30 } }, 60)).toBe("Đổi chu kỳ gửi số đo thành 30 giây");
    expect(describeCommand({ type: "SET_CONFIG", actuator: null, power: null, config: { runLimitS: 20 } }, 60)).toBe("Lưu cài đặt nhà kính");
  });
});
