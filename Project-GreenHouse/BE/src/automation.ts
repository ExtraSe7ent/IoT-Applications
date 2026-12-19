// The Rules (CONTRACT.md §3). Pure: everything it needs comes in, everything it wants done goes out.
import {
  BURST_DEFAULTS, DAYS, type ActuatorId, type ActuatorsState, type DecisionEntry, type Metric, type Schedule, type ThresholdRule,
} from "@greenhouse/contract";

const VIETNAM_OFFSET_MS = 7 * 3600_000; // no daylight saving time
const DAY_MS = 86_400_000;
const ON_SPACING_MS = 10_000;
const OFF_RETRY_MS = 5_000;
const RENEW_EVERY_MS = 30_000;
const LIGHT_LEASE_S = 90;
const BURST_LEASE_S = 30;
/** A Burst longer than one Lease is kept alive like the light: renewed every 30 s, each Lease leaving 15 s to spare. */
const LONG_BURST_LEASE_S = 45;
const NO_EFFECT_BURSTS = 3;
const NO_EFFECT_RISE = 2;

export interface Snapshot {
  now: number;
  isOnline: boolean;
  /** Newest GOOD Calibrated Value per metric. */
  values: Record<Metric, { value: number; measuredAt: number } | null>;
  staleAfterMs: number;
  actuators: ActuatorsState | null;
  isManual: Record<ActuatorId, boolean>;
  thresholdRules: readonly ThresholdRule[];
  schedules: readonly Schedule[];
  noEffectCheckEnabled: boolean;
  runLimitS: number;
  cooldownS: number;
}

export interface Memory {
  ruleStamp: string | null;
  thresholdOn: boolean;
  /** Which Rule we last switched the Ceiling Light on for; null when we have not. */
  onFor: string | null;
  burst: { phase: "ON" | "REST"; until: number; restMs: number } | null;
  lastOnAt: number;
  lastOffAt: number;
  retryAt: number;
  noEffect: { count: number; baseline: number } | null;
  /** The Rule that last switched this Actuator on wanted no sound; its "off" stays quiet too. */
  quiet: boolean;
}
export const EMPTY_MEMORY: Memory = {
  ruleStamp: null, thresholdOn: false, onFor: null, burst: null, lastOnAt: -Infinity, lastOffAt: -Infinity, retryAt: -Infinity, noEffect: null, quiet: false,
};

export type DecisionCore = Pick<DecisionEntry, "kind" | "ruleId" | "ruleName" | "outcome" | "reason" | "inputs">;
export interface Order { power: number; source: "RULE" | "SCHEDULE"; leaseS?: number; isRenewal: boolean; quiet: boolean }
/** `active`: the Rule or Schedule this Actuator is following now, or null when none wants it on. */
export interface Result { memory: Memory; decision: DecisionCore | null; order: Order | null; pauseRuleId: number | null; active: Pick<DecisionCore, "kind" | "ruleId" | "ruleName"> | null }

interface Wish { kind: "THRESHOLD" | "SCHEDULE"; rule: ThresholdRule | Schedule; reason: string }

const switches = (r: ThresholdRule | Schedule, id: ActuatorId) => r.targets.some((t) => t.actuator === id);
const powerFor = (r: ThresholdRule | Schedule, id: ActuatorId) => r.targets.find((t) => t.actuator === id)?.power ?? 0;

export function decide(id: ActuatorId, s: Snapshot, previous: Memory): Result {
  const m: Memory = { ...previous };
  const { now } = s;
  const threshold = s.thresholdRules.find((r) => r.isEnabled && switches(r, id)) ?? null;
  const schedule = activeSchedule(s.schedules, id, now);
  const stamp = threshold && `${threshold.id}:${threshold.updatedAt}`;
  if (m.ruleStamp !== stamp) { m.ruleStamp = stamp; m.thresholdOn = false; m.noEffect = null; }

  const inputs: DecisionEntry["inputs"] = {};
  let active: Result["active"] = null;
  const result = (decision: Partial<DecisionCore> & Pick<DecisionCore, "outcome" | "reason"> | null, order: Order | null = null, pauseRuleId: number | null = null): Result => ({
    memory: m, order, pauseRuleId, active, decision: decision && { kind: "NONE", ruleId: null, ruleName: null, inputs, ...decision },
  });
  const forget = () => { m.thresholdOn = false; m.onFor = null; m.burst = null; m.noEffect = null; };

  if (!s.isOnline) { forget(); return result(threshold || schedule ? { outcome: "WAIT", reason: "NODE_OFFLINE" } : null); }
  if (s.isManual[id]) { forget(); return result(threshold || schedule ? { outcome: "WAIT", reason: "MANUAL_MODE" } : null); }

  // ---- What do the Rules want? Threshold outside its band › Schedule › off ----
  let wish: Wish | null = null;
  let offReason = "NOTHING_ACTIVE";
  let value: number | null = null;
  if (threshold) {
    const v = s.values[threshold.metric];
    const isStale = !v || now - v.measuredAt > s.staleAfterMs;
    Object.assign(inputs, {
      metric: threshold.metric, value: v ? Math.round(v.value * 10) / 10 : null, ageS: v ? Math.round((now - v.measuredAt) / 1000) : null,
      isFresh: !isStale, onAt: threshold.onAt, offAt: threshold.offAt,
    });
    if (isStale) { m.thresholdOn = false; offReason = "DATA_STALE"; }
    else {
      value = v.value;
      const below = threshold.onWhen === "BELOW";
      const isPastOn = below ? value < threshold.onAt : value > threshold.onAt;
      const isPastOff = below ? value >= threshold.offAt : value <= threshold.offAt;
      if (isPastOn) m.thresholdOn = true;
      if (isPastOff) m.thresholdOn = false;
      if (m.thresholdOn) wish = { kind: "THRESHOLD", rule: threshold, reason: isPastOn ? (below ? "BELOW_ON_LIMIT" : "ABOVE_ON_LIMIT") : "IN_BAND_KEEPS_ON" };
      else if (isPastOff) offReason = "REACHED_OFF_LIMIT";
      else offReason = "IN_BAND_STAYS_OFF";
    }
  }
  if (!wish && schedule && offReason !== "REACHED_OFF_LIMIT") wish = { kind: "SCHEDULE", rule: schedule, reason: "SCHEDULE_ACTIVE" };
  if (!m.thresholdOn) m.noEffect = null;

  if (wish) active = { kind: wish.kind, ruleId: wish.rule.id, ruleName: wish.rule.name };
  const named = wish
    ? { kind: wish.kind, ruleId: wish.rule.id, ruleName: wish.rule.name }
    : threshold ? { kind: "THRESHOLD" as const, ruleId: threshold.id, ruleName: threshold.name } : {};
  const source = wish?.kind === "SCHEDULE" ? "SCHEDULE" as const : "RULE" as const;
  const isOn = s.actuators?.[id].isOn ?? false;
  const off = (reason: string): Result => { m.lastOffAt = now; return result({ ...named, outcome: "OFF", reason }, { power: 0, source, isRenewal: false, quiet: m.quiet }); };
  const mayStart = now - m.lastOnAt >= ON_SPACING_MS && now >= m.retryAt;

  // ---- Ceiling Light: on for the whole time, kept alive by renewing its Lease ----
  if (id === "ceilingLight") {
    if (!wish) {
      const wasOn = m.onFor !== null;
      m.onFor = null;
      if ((wasOn || isOn) && now - m.lastOffAt >= OFF_RETRY_MS) return off(offReason);
      return result(threshold ? { ...named, outcome: "KEEP", reason: offReason } : null);
    }
    const power = powerFor(wish.rule, id);
    const key = `${wish.kind}:${wish.rule.id}:${power}`;
    const isNew = m.onFor !== key || (!isOn && now - m.lastOnAt >= ON_SPACING_MS);
    if ((isNew && mayStart) || (!isNew && now - m.lastOnAt >= RENEW_EVERY_MS)) {
      m.onFor = key; m.lastOnAt = now; m.quiet = !wish.rule.chime;
      return result(isNew ? { ...named, outcome: "ON", reason: wish.reason } : null, { power, source, leaseS: LIGHT_LEASE_S, isRenewal: !isNew, quiet: m.quiet });
    }
    return result(null);
  }

  // ---- Pump: Bursts ----
  if (m.burst?.phase === "ON" && (!wish || now >= m.burst.until)) {
    m.burst = { phase: "REST", until: now + m.burst.restMs, restMs: m.burst.restMs };
    return off(wish ? "BURST_END" : offReason);
  }
  if (m.burst?.phase === "ON") {
    if (now - m.lastOnAt < RENEW_EVERY_MS) return result(null);
    m.lastOnAt = now;
    return result(null, { power: powerFor(wish!.rule, id), source, leaseS: LONG_BURST_LEASE_S, isRenewal: true, quiet: m.quiet });
  }
  const isResting = m.burst !== null && now < m.burst.until;

  if (m.noEffect && value !== null) {
    if (value >= m.noEffect.baseline + NO_EFFECT_RISE) m.noEffect = null;
    else if (!isResting && m.noEffect.count >= NO_EFFECT_BURSTS && s.noEffectCheckEnabled) {
      Object.assign(inputs, { baseline: Math.round(m.noEffect.baseline * 10) / 10, bursts: m.noEffect.count });
      forget();
      return result({ ...named, outcome: "PAUSED", reason: "NO_EFFECT" }, null, threshold!.id);
    }
  }
  if (!wish) {
    if (isOn && now - m.lastOffAt >= OFF_RETRY_MS) return off(offReason);
    return result(threshold ? { ...named, outcome: "KEEP", reason: offReason } : null);
  }
  if (isResting || !mayStart) return result(null);

  const burstS = Math.min(wish.rule.burstS ?? BURST_DEFAULTS.burstS, s.runLimitS);
  // One second more than the Cooldown, so the next start never reaches the Node a moment too early.
  const restS = Math.max(wish.rule.restS ?? BURST_DEFAULTS.restS, s.cooldownS + 1);
  m.burst = { phase: "ON", until: now + burstS * 1000, restMs: restS * 1000 };
  m.lastOnAt = now; m.quiet = !wish.rule.chime;
  if (wish.kind === "THRESHOLD" && threshold!.metric === "HUMIDITY" && threshold!.onWhen === "BELOW") {
    m.noEffect = m.noEffect ? { ...m.noEffect, count: m.noEffect.count + 1 } : { count: 1, baseline: value! };
  }
  Object.assign(inputs, { burstS, restS });
  const leaseS = burstS > BURST_LEASE_S ? LONG_BURST_LEASE_S : BURST_LEASE_S;
  return result({ ...named, outcome: "ON", reason: wish.reason }, { power: powerFor(wish.rule, id), source, leaseS, isRenewal: false, quiet: m.quiet });
}

/** The Node refused an automatic "on": nothing ran, so try again later and do not count the Burst. */
export function afterRejection(m: Memory, now: number, remainingMs: number | null): Memory {
  const count = (m.noEffect?.count ?? 1) - 1;
  return {
    ...m, onFor: null, burst: null, retryAt: now + Math.max(30_000, remainingMs ?? 0),
    noEffect: m.noEffect && count > 0 ? { ...m.noEffect, count } : null,
  };
}

// ---- Schedules, in Vietnam time ----

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Windows of one Schedule Rule that start on the local days touching [from, to]. */
function* windows(s: Schedule, from: number, to: number): Generator<{ start: number; end: number }> {
  const firstDay = Math.floor((from + VIETNAM_OFFSET_MS) / DAY_MS) - 1;
  const lastDay = Math.floor((to + VIETNAM_OFFSET_MS) / DAY_MS);
  const startMin = minutesOf(s.start);
  const endMin = minutesOf(s.end);
  for (let day = firstDay; day <= lastDay; day++) {
    const weekday = DAYS[(day + 3) % 7]!; // 1970-01-01 was a Thursday
    if (!s.days.includes(weekday)) continue;
    const midnight = day * DAY_MS - VIETNAM_OFFSET_MS;
    yield { start: midnight + startMin * 60_000, end: midnight + (endMin + (endMin <= startMin ? 1440 : 0)) * 60_000 };
  }
}

/** Overlapping windows run as one: the window that started first decides until it ends. */
export function activeSchedule(schedules: readonly Schedule[], id: ActuatorId, now: number): Schedule | null {
  let best: { start: number; s: Schedule } | null = null;
  for (const s of schedules) {
    if (!s.isEnabled || !switches(s, id)) continue;
    for (const w of windows(s, now, now)) {
      if (w.start <= now && now < w.end && (!best || w.start < best.start)) best = { start: w.start, s };
    }
  }
  return best?.s ?? null;
}

/** Windows that began and ended while the server was not running. */
export function missedWindows(schedules: readonly Schedule[], from: number, to: number) {
  const missed: { schedule: Schedule; start: number; end: number }[] = [];
  for (const schedule of schedules) {
    // A Schedule created or edited later than the window could not have run in it.
    if (!schedule.isEnabled) continue;
    const since = Math.max(from, Date.parse(schedule.updatedAt));
    for (const w of windows(schedule, from, to)) if (w.start >= since && w.end <= to) missed.push({ schedule, ...w });
  }
  return missed;
}
