import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EMPTY_HISTORY, assess, type History } from "../src/quality.ts";

function run(values: (number | null)[], metric: "humidity" | "temperature" = "humidity") {
  let h: History = EMPTY_HISTORY;
  return values.map((v) => { const a = assess(metric, h, v, v === null ? "SENSOR_ERROR" : null); h = a.next; return a; });
}
const labels = (values: (number | null)[]) => run(values).map((a) => a.reason ?? a.quality);

describe("quality", () => {
  it("averages the last 5 good values", () => expect(run([60, 61, 62, 61, 60, 59]).at(-1)!.filtered).toBeCloseTo(60.6));
  it("labels a missing value with the sensor error and leaves a gap", () => {
    expect(run([60, null]).at(-1)).toMatchObject({ quality: "MISSING", reason: "SENSOR_ERROR", filtered: null });
  });
  it.each([[4, "OUT_OF_RANGE"], [5, "GOOD"], [95, "GOOD"], [96, "OUT_OF_RANGE"]])("humidity %d is %s", (v, want) => expect(labels([v])).toEqual([want]));
  it("drops a single spike and carries on", () => {
    expect(labels([60, 60, 60, 80, 60])).toEqual(["GOOD", "GOOD", "GOOD", "SPIKE", "GOOD"]);
    expect(run([60, 60, 60, 80, 60]).at(-1)!.filtered).toBe(60);
  });
  it("does not take two different spikes for a real change", () => expect(labels([60, 60, 60, 80, 90]).slice(3)).toEqual(["SPIKE", "SPIKE"]));
  it("accepts a real change once two samples agree", () => expect(labels([60, 60, 60, 75, 76])).toEqual(["GOOD", "GOOD", "GOOD", "SPIKE", "GOOD"]));
  it("never calls a constant value wrong", () => expect(new Set(labels(Array(500).fill(59)))).toEqual(new Set(["GOOD"])));
  it("gives no false alarm on the real recording (211 samples at 5 s, see loc-nhieu.md §3)", () => {
    const csv = readFileSync(new URL("../../plan/research/filter-study/old-db-readings.csv", import.meta.url), "utf8").trim().split("\n");
    const cols = csv[0]!.trim().split(",");
    const rows = csv.slice(1).map((l) => Object.fromEntries(l.trim().split(",").map((v, i) => [cols[i]!, v])));
    const real = rows.filter((r) => r.boot_id === "79b3f79f" && r.period_s !== "").sort((a, b) => Number(a.ts_ms) - Number(b.ts_ms));
    let next = Number(real[0]!.ts_ms);
    const at5s = real.filter((r) => { if (Number(r.ts_ms) < next) return false; next += 5000; return true; }).map((r) => Number(r.humidity));
    expect(at5s).toHaveLength(211);
    expect(labels(at5s).filter((l) => l !== "GOOD")).toEqual([]);
  });
});
