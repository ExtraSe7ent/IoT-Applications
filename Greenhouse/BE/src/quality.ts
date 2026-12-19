// CONTRACT.md §6, per metric. Pure. Why this design: Plan/research/loc-nhieu.md.
import { SENSOR_RANGE, type Quality } from "@greenhouse/contract";

export type MetricName = keyof typeof SENSOR_RANGE;
const FLOOR: Record<MetricName, number> = { temperature: 3, humidity: 4 };
const WINDOW = 5;

/** good: the last 5 GOOD raw values, oldest first. spike: the previous value if it was labelled SPIKE. */
export interface History { good: readonly number[]; spike: number | null }
export const EMPTY_HISTORY: History = { good: [], spike: null };

export interface Assessment { quality: Quality; reason: string | null; filtered: number | null; next: History }

export function median(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export function assess(metric: MetricName, history: History, raw: number | null, sensorError: string | null): Assessment {
  if (raw === null) return { quality: "MISSING", reason: sensorError ?? "NO_VALUE", filtered: null, next: { ...history, spike: null } };

  const { min, max } = SENSOR_RANGE[metric];
  if (raw < min || raw > max) return { quality: "SUSPECT", reason: "OUT_OF_RANGE", filtered: null, next: { ...history, spike: null } };

  let good = history.good;
  if (good.length >= 3) {
    const m = median(good);
    const mad = median(good.map((g) => Math.abs(g - m)));
    if (Math.abs(raw - m) > Math.max(3 * 1.4826 * mad, FLOOR[metric])) {
      const isLevelShift = history.spike !== null && Math.abs(raw - history.spike) <= FLOOR[metric] / 2;
      if (!isLevelShift) return { quality: "SUSPECT", reason: "SPIKE", filtered: null, next: { good, spike: raw } };
      good = [...good, history.spike!];
    }
  }
  good = [...good, raw].slice(-WINDOW);
  return { quality: "GOOD", reason: null, filtered: good.reduce((a, b) => a + b, 0) / good.length, next: { good, spike: null } };
}
