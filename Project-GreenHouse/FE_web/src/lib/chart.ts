// The arithmetic behind TimeChart, kept apart from the drawing so it can be tested.
import type { ReadingPoint } from "@greenhouse/contract";

/** One list from what is shown and what just came in: in measuring order, each Reading once, none before `from`. */
export function mergeReadings(shown: readonly ReadingPoint[], incoming: readonly ReadingPoint[], from: number): ReadingPoint[] {
  const byTime = new Map<string, ReadingPoint>();
  for (const p of [...shown, ...incoming]) if (Date.parse(p.measuredAt) > from) byTime.set(p.measuredAt, p);
  return [...byTime.values()].sort((a, b) => a.measuredAt.localeCompare(b.measuredAt));
}

export interface ChartPoint { t: number; value: number | null; raw: number | null; quality: "GOOD" | "SUSPECT" | "MISSING"; reason: string | null }

/** Splits into drawable runs: a missing value or a hole in time is a gap, never a line across it. */
export function segments(points: readonly ChartPoint[], maxGapMs: number): ChartPoint[][] {
  const runs: ChartPoint[][] = [];
  let run: ChartPoint[] = [];
  let previous: number | null = null;
  for (const p of points) {
    // A suspect point is marked on its own; it does not cut the line of good values around it.
    if (p.quality === "SUSPECT") continue;
    if (p.value === null || (previous !== null && p.t - previous > maxGapMs)) { if (run.length) runs.push(run); run = []; }
    if (p.value === null) { previous = null; continue; }
    run.push(p);
    previous = p.t;
  }
  if (run.length) runs.push(run);
  return runs;
}

/** Three times the usual distance between points: longer than that, something was lost. */
export function usualGap(points: readonly ChartPoint[]): number {
  const gaps = points.slice(1).map((p, i) => p.t - points[i]!.t).sort((a, b) => a - b);
  return 3 * Math.max(gaps[gaps.length >> 1] ?? 60_000, 5_000);
}

/** A fixed scale, ticks every 20; widened by a step when a value falls outside it, so no point is cut off. */
export function fixedAxis(values: readonly number[], [low, high]: readonly [number, number]): { min: number; max: number; ticks: number[] } {
  const step = 20;
  const min = Math.min(low, Math.floor(Math.min(...values, low) / step) * step);
  const max = Math.max(high, Math.ceil(Math.max(...values, high) / step) * step);
  const ticks: number[] = [];
  for (let v = min; v <= max; v += step) ticks.push(v);
  return { min, max, ticks };
}

const STEPS = [0.5, 1, 2, 5, 10, 20, 50];
export function valueAxis(values: readonly number[], minSpan: number): { min: number; max: number; ticks: number[] } {
  const low = values.length ? values.reduce((a, b) => Math.min(a, b)) : 0;
  const high = values.length ? values.reduce((a, b) => Math.max(a, b)) : minSpan;
  const pad = Math.max(minSpan - (high - low), (high - low) * 0.1) / 2;
  const step = STEPS.find((s) => (high - low + 2 * pad) / s <= 5) ?? 100;
  const min = Math.floor((low - pad) / step) * step;
  const max = Math.ceil((high + pad) / step) * step;
  const ticks: number[] = [];
  for (let v = min; v <= max + step / 1000; v += step) ticks.push(v);
  return { min, max, ticks };
}

const MIN = 60_000;
const TIME_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080].map((m) => m * MIN);
const VN = 7 * 60 * MIN;
export function timeTicks(from: number, to: number, count: number): number[] {
  const step = TIME_STEPS.find((s) => (to - from) / s <= count) ?? TIME_STEPS.at(-1)!;
  const ticks: number[] = [];
  for (let t = Math.ceil((from + VN) / step) * step - VN; t <= to; t += step) ticks.push(t);
  return ticks;
}

/** Index of the point closest in time; points are sorted. */
export function nearest(points: readonly ChartPoint[], t: number): number {
  let lo = 0, hi = points.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (points[mid]!.t < t) lo = mid + 1; else hi = mid; }
  return lo > 0 && t - points[lo - 1]!.t < points[lo]!.t - t ? lo - 1 : lo;
}
