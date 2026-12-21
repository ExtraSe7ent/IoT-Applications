// The Rules (CONTRACT.md §3). Pure: everything it needs comes in, everything it wants done goes out.
import {
  BURST_DEFAULTS, CHECK_GRACE_S, DAYS, type ActuatorId, type ActuatorsState, type DecisionEntry, type Metric, type Schedule, type ThresholdRule,
} from "@greenhouse/contract";

const VIETNAM_OFFSET_MS = 7 * 3600_000; // no daylight saving time
const DAY_MS = 86_400_000;
const ON_SPACING_MS = 10_000;
const OFF_RETRY_MS = 5_000;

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
  /** The admin's no-effect check: this many Bursts in a row without a rise of `noEffectRise` %RH. */
  noEffectBursts: number;
  noEffectRise: number;
  /** The admin's heater check: a light kept on by a temperature Rule or a Schedule must raise the temperature by `heatRise` °C within `heatCheckMinutes`. */
  heatCheckEnabled: boolean;
  heatCheckMinutes: number;
  heatRise: number;
  runLimitS: number;
  cooldownS: number;
  /** The admin's connection check: everything a Rule or Schedule keeps on (light, Pump Burst) is renewed this often, with a Lease of it + grace, like a person's "on". */
  checkS: number;
}

export interface Memory {
  ruleStamp: string | null;
  thresholdOn: boolean;
  /** Which Rule we last switched the Ceiling Light on for; null when we have not. */
  onFor: string | null;
  burst: { phase: "ON" | "REST"; until: number; restMs: number } | null;
  lastOnAt: number;
  /** The check period the Ceiling Light's last Lease was sized for (Lease = it + grace). */
  lastCheckS: number;
  lastOffAt: number;
  retryAt: number;
  /** Bursts in a row without humidity rising, for the Rule or Schedule named by `key`. */
  noEffect: { key: string; count: number; baseline: number } | null;
  /** Since when the Ceiling Light has been on for `key` without the temperature rising, and from which value. */
  heat: { key: string; since: number; baseline: number } | null;
  /** The Rule or Schedule this Actuator followed on the last tick ("THRESHOLD:1"), to say when it is done. */
  following: string | null;
  /** The Rule that last switched this Actuator on wanted no sound; its "off" stays quiet too. */
  quiet: boolean;
}
export const EMPTY_MEMORY: Memory = {
  ruleStamp: null, thresholdOn: false, onFor: null, burst: null, lastOnAt: -Infinity, lastCheckS: Infinity, lastOffAt: -Infinity, retryAt: -Infinity, noEffect: null, heat: null, following: null, quiet: false,
};

export type DecisionCore = Pick<DecisionEntry, "kind" | "ruleId" | "ruleName" | "outcome" | "reason" | "inputs">;
export interface Order { power: number; source: "RULE" | "SCHEDULE"; leaseS?: number; isRenewal: boolean; quiet: boolean }
/** `active`: the Rule or Schedule this Actuator is following now, or null when none wants it on.
 *  `pause`: the Rule or Schedule to switch off because its device has no effect.
 *  `done`: a Rule that reached its off limit, or a Schedule whose window ended, on this tick. */
export interface Result {
  memory: Memory; decision: DecisionCore | null; order: Order | null; pause: { kind: "THRESHOLD" | "SCHEDULE"; id: number } | null;
  active: Pick<DecisionCore, "kind" | "ruleId" | "ruleName"> | null; done: DecisionCore | null;
}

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
  let done: DecisionCore | null = null;
  const result = (decision: Partial<DecisionCore> & Pick<DecisionCore, "outcome" | "reason"> | null, order: Order | null = null, pause: Result["pause"] = null): Result => ({
    memory: m, order, pause, active, done, decision: decision && { kind: "NONE", ruleId: null, ruleName: null, inputs, ...decision },
  });
  const forget = () => { m.thresholdOn = false; m.onFor = null; m.burst = null; m.noEffect = null; m.heat = null; m.following = null; };

  if (!s.isOnline) { forget(); return result(threshold || schedule ? { outcome: "WAIT", reason: "NODE_OFFLINE" } : null); }
  if (s.isManual[id]) { forget(); return result(threshold || schedule ? { outcome: "WAIT", reason: "MANUAL_MODE" } : null); }

  // ---- What do the Rules want? Schedule in its window › Threshold outside its band › off (Manual already returned above) ----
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
  // The threshold memory above is still kept up to date, so the Rule picks up where it is once the window closes.
  if (schedule) wish = { kind: "SCHEDULE", rule: schedule, reason: "SCHEDULE_ACTIVE" };
  const wishKey = wish && `${wish.kind}:${wish.rule.id}`;
  // A count belongs to one Rule or Schedule as it was saved: another one, or an edit, starts again from zero.
  const countKey = wish && `${wishKey}:${wish.rule.updatedAt}`;
  if (m.noEffect?.key !== countKey) m.noEffect = null;
  if (m.heat?.key !== countKey) m.heat = null;

  // Done: the Rule it followed reached its off limit, or the Schedule's window ended (not switched off, not taken over by a person).
  if (m.following && m.following !== wishKey) {
    const [kind, ruleId] = [m.following.split(":")[0], Number(m.following.split(":")[1])];
    const sched = kind === "SCHEDULE" ? s.schedules.find((x) => x.id === ruleId && x.isEnabled && switches(x, id)) : undefined;
    if (sched) done = { kind: "SCHEDULE", ruleId, ruleName: sched.name, outcome: "DONE", reason: "WINDOW_ENDED", inputs: {} };
    if (kind === "THRESHOLD" && threshold?.id === ruleId && !wish && offReason === "REACHED_OFF_LIMIT") {
      done = { kind: "THRESHOLD", ruleId, ruleName: threshold.name, outcome: "DONE", reason: "REACHED_OFF_LIMIT", inputs: {} };
    }
  }
  m.following = wishKey;
  const fresh = (metric: Metric) => { const v = s.values[metric]; return v && now - v.measuredAt <= s.staleAfterMs ? v.value : null; };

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
    const heats = wish.kind === "SCHEDULE" || (threshold!.metric === "TEMPERATURE" && threshold!.onWhen === "BELOW");
    const temperature = fresh("TEMPERATURE");
    if (!s.heatCheckEnabled || !heats || temperature === null) m.heat = null;
    else if (!m.heat || temperature >= m.heat.baseline + s.heatRise) m.heat = { key: countKey!, since: now, baseline: temperature };
    else if (now - m.heat.since >= s.heatCheckMinutes * 60_000) {
      Object.assign(inputs, { baseline: Math.round(m.heat.baseline * 10) / 10, temperature: Math.round(temperature * 10) / 10, minutes: s.heatCheckMinutes, rise: s.heatRise });
      const quiet = m.quiet;
      forget(); m.lastOffAt = now;
      return result({ ...named, outcome: "PAUSED", reason: "NO_HEAT" }, { power: 0, source, isRenewal: false, quiet }, { kind: wish.kind, id: wish.rule.id });
    }
    const power = powerFor(wish.rule, id);
    const key = `${wish.kind}:${wish.rule.id}:${power}`;
    const isNew = m.onFor !== key || (!isOn && now - m.lastOnAt >= ON_SPACING_MS);
    if ((isNew && mayStart) || (!isNew && now - m.lastOnAt >= Math.min(s.checkS, m.lastCheckS) * 1000)) {
      m.onFor = key; m.lastOnAt = now; m.lastCheckS = s.checkS; m.quiet = !wish.rule.chime;
      return result(isNew ? { ...named, outcome: "ON", reason: wish.reason } : null, { power, source, leaseS: s.checkS + CHECK_GRACE_S, isRenewal: !isNew, quiet: m.quiet });
    }
    return result(null);
  }

  // ---- Pump: Bursts ----
  if (m.burst?.phase === "ON" && (!wish || now >= m.burst.until)) {
    m.burst = { phase: "REST", until: now + m.burst.restMs, restMs: m.burst.restMs };
    return off(wish ? "BURST_END" : offReason);
  }
  if (m.burst?.phase === "ON") {
    if (now - m.lastOnAt < Math.min(s.checkS, m.lastCheckS) * 1000) return result(null);
    m.lastOnAt = now; m.lastCheckS = s.checkS;
    return result(null, { power: powerFor(wish!.rule, id), source, leaseS: s.checkS + CHECK_GRACE_S, isRenewal: true, quiet: m.quiet });
  }
  const isResting = m.burst !== null && now < m.burst.until;

  const humidity = fresh("HUMIDITY");
  if (m.noEffect && humidity !== null) {
    if (humidity >= m.noEffect.baseline + s.noEffectRise) m.noEffect = null;
    else if (!isResting && m.noEffect.count >= s.noEffectBursts && s.noEffectCheckEnabled && wish) {
      Object.assign(inputs, { baseline: Math.round(m.noEffect.baseline * 10) / 10, bursts: m.noEffect.count, rise: s.noEffectRise });
      forget();
      return result({ ...named, outcome: "PAUSED", reason: "NO_EFFECT" }, null, { kind: wish.kind, id: wish.rule.id });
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
  m.lastOnAt = now; m.lastCheckS = s.checkS; m.quiet = !wish.rule.chime;
  // A pump Schedule, or a Rule that pumps because it is too dry, should make the humidity rise.
  if (wish.kind === "SCHEDULE" || (threshold!.metric === "HUMIDITY" && threshold!.onWhen === "BELOW")) {
    if (m.noEffect) m.noEffect = { ...m.noEffect, count: m.noEffect.count + 1 };
    else if (humidity !== null) m.noEffect = { key: countKey!, count: 1, baseline: humidity };
  }
  Object.assign(inputs, { burstS, restS });
  return result({ ...named, outcome: "ON", reason: wish.reason }, { power: powerFor(wish.rule, id), source, leaseS: s.checkS + CHECK_GRACE_S, isRenewal: false, quiet: m.quiet });
}

/** The Node refused an automatic "on": nothing ran, so try again later and do not count the Burst. */
export function afterRejection(m: Memory, now: number, remainingMs: number | null): Memory {
  const count = (m.noEffect?.count ?? 1) - 1;
  return {
    ...m, onFor: null, burst: null, heat: null, retryAt: now + Math.max(30_000, remainingMs ?? 0),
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
