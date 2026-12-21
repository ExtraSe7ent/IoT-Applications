// Feeds the pure Rules with the current state, sends what they decide, and writes the Decision Log.
import { ACTUATOR_IDS, CHECK_GRACE_S, type ActuatorId, type CommandRecord, type DecisionEntry, type Metric, type RunningRule } from "@greenhouse/contract";
import { EMPTY_MEMORY, afterRejection, decide, missedWindows, type DecisionCore, type Memory } from "./automation.ts";
import { Commands } from "./commands.ts";
import type { NodeLink } from "./node-link.ts";
import type { Clock } from "./seams.ts";
import type { NewReading, Store } from "./store.ts";

const GAP_MS = 60_000;
const SAVE_TICK_EVERY_MS = 10_000;
type Named = Pick<DecisionCore, "kind" | "ruleId" | "ruleName">;

export class Runner {
  readonly #store: Store; readonly #clock: Clock; readonly #link: NodeLink; readonly #commands: Commands; readonly #onDecision: (d: DecisionEntry) => void;
  readonly #memory: Record<ActuatorId, Memory> = { pump: EMPTY_MEMORY, ceilingLight: EMPTY_MEMORY };
  readonly #lastLogged: Partial<Record<ActuatorId, string>> = {};
  readonly #lastBlocked: Partial<Record<ActuatorId, string>> = {};
  readonly #lastOrder: Partial<Record<ActuatorId, Named>> = {};
  readonly #active: Partial<Record<ActuatorId, Named | null>> = {};
  readonly #good: Record<Metric, { filtered: number; measuredAt: number } | null> = { HUMIDITY: null, TEMPERATURE: null };
  /** When each person's "on" was last sent or renewed, by whom, and the check period its Lease was sized for (Lease = everyS + grace). */
  readonly #manualSent: Partial<Record<ActuatorId, { at: number; by: string; everyS: number }>> = {};
  /** A person switched it off (or pressed Stop All): no renewal until a person switches it on again, whatever came of that off. */
  readonly #manualStopped: Partial<Record<ActuatorId, boolean>> = {};
  #lastTick: number | null;
  #savedTick = 0;

  constructor(store: Store, clock: Clock, link: NodeLink, commands: Commands, onDecision: (d: DecisionEntry) => void) {
    this.#store = store; this.#clock = clock; this.#link = link; this.#commands = commands; this.#onDecision = onDecision;
    this.#lastTick = store.lastTick();
    for (const r of store.recentReadings(link.nodeId, 30)) this.onReading(r);
  }

  onReading(r: NewReading) {
    if (r.isReplay) return;
    if (r.humidity.filtered !== null) this.#good.HUMIDITY = { filtered: r.humidity.filtered, measuredAt: r.measuredAt };
    if (r.temperature.filtered !== null) this.#good.TEMPERATURE = { filtered: r.temperature.filtered, measuredAt: r.measuredAt };
  }

  /** The Rules and Schedules driving a device right now; one entry per Rule even when it drives both. */
  running(): RunningRule[] {
    const out: RunningRule[] = [];
    for (const id of ACTUATOR_IDS) {
      const a = this.#active[id];
      if (!a || a.ruleId === null || a.kind === "NONE") continue;
      const kind = a.kind === "SCHEDULE" ? "SCHEDULE" : "RULE";
      const same = out.find((x) => x.kind === kind && x.id === a.ruleId);
      const entry = same ?? { kind, id: a.ruleId, name: a.ruleName ?? "", actuators: [] };
      if (!same) out.push(entry);
      entry.actuators.push(id);
      const burst = id === "pump" ? this.#memory.pump.burst : null;
      if (burst) entry.pumpBurst = { phase: burst.phase, until: new Date(burst.until).toISOString() };
    }
    return out;
  }

  /** Every Command a person sent, as it is sent: an "off" or Stop All ends the renewals at once, before any ack. */
  onSent(c: CommandRecord) {
    if (c.source !== "MANUAL" || c.isRenewal || c.outcome !== "PENDING") return;
    if (c.type === "STOP_ALL") for (const id of ACTUATOR_IDS) this.#manualStopped[id] = true;
    if (c.type === "SET_ACTUATOR" && c.actuator) this.#manualStopped[c.actuator] = !c.power;
  }

  onOutcome(c: CommandRecord) {
    if (c.source === "MANUAL" && c.actuator && c.power && (c.outcome === "CONFIRMED" || c.outcome === "LATE_CONFIRMED")) {
      this.#manualSent[c.actuator] = { at: Date.parse(c.issuedAt), by: c.issuedBy, everyS: this.#store.settings().manualLeaseS };
    }
    if (c.source === "MANUAL" || !c.actuator || !c.power) return;
    const id = c.actuator;
    if (c.outcome === "CONFIRMED") delete this.#lastBlocked[id];
    if (c.outcome !== "REJECTED" && c.outcome !== "LATE_REJECTED") return;
    this.#memory[id] = afterRejection(this.#memory[id], this.#clock.now(), c.remainingMs);
    const reason = c.reason ?? "UNKNOWN";
    if (this.#lastBlocked[id] === reason) return;
    this.#lastBlocked[id] = reason;
    const named = this.#lastOrder[id] ?? { kind: "NONE", ruleId: null, ruleName: null };
    this.#log(id, { ...named, outcome: "BLOCKED", reason, inputs: { remainingMs: c.remainingMs } }, c.cmdId);
  }

  tick() {
    const now = this.#clock.now();
    this.#findMissed(now);
    const settings = this.#store.settings();
    const offset = { HUMIDITY: settings.humidityOffset, TEMPERATURE: settings.temperatureOffset };
    const value = (m: Metric) => { const g = this.#good[m]; return g && { value: g.filtered + offset[m], measuredAt: g.measuredAt }; };
    const pending = this.#store.pendingCommands().filter((c) => c.source === "MANUAL");
    const isManual = (id: ActuatorId) =>
      this.#store.mode(id).mode === "MANUAL" || pending.some((c) => c.type === "STOP_ALL" || c.actuator === id);

    for (const id of ACTUATOR_IDS) {
      this.#renewManual(id, now, settings.manualLeaseS, pending);
      const r = decide(id, {
        now, isOnline: this.#link.isOnline, values: { HUMIDITY: value("HUMIDITY"), TEMPERATURE: value("TEMPERATURE") },
        staleAfterMs: this.#link.staleAfterMs, actuators: this.#link.actuators,
        isManual: { pump: isManual("pump"), ceilingLight: isManual("ceilingLight") },
        thresholdRules: this.#store.thresholdRules(), schedules: this.#store.schedules(), noEffectCheckEnabled: settings.noEffectCheckEnabled, noEffectBursts: settings.noEffectBursts, noEffectRise: settings.noEffectRise,
        heatCheckEnabled: settings.heatCheckEnabled, heatCheckMinutes: settings.heatCheckMinutes, heatRise: settings.heatRise,
        runLimitS: this.#link.settings?.runLimitS ?? 15, cooldownS: this.#link.settings?.cooldownS ?? 10, checkS: settings.manualLeaseS,
      }, this.#memory[id]);
      this.#memory[id] = r.memory;
      this.#active[id] = r.active;

      let cmdId: string | null = null;
      if (r.order) {
        cmdId = Commands.newId();
        const power = id === "pump" && r.order.power > 0 ? Math.max(r.order.power, this.#link.pumpMinPower) : r.order.power;
        if (r.decision) this.#lastOrder[id] = { kind: r.decision.kind, ruleId: r.decision.ruleId, ruleName: r.decision.ruleName };
        this.#commands.submit({ cmdId, type: "SET_ACTUATOR", actuator: id, power }, {
          source: r.order.source, issuedBy: this.#lastOrder[id]?.ruleName ?? "AUTO", isRenewal: r.order.isRenewal, ...(r.order.leaseS ? { leaseS: r.order.leaseS } : {}),
          quiet: r.order.quiet,
        });
      }
      if (r.pause && r.decision) {
        if (r.pause.kind === "THRESHOLD") this.#store.pauseThresholdRule(r.pause.id, r.decision.reason, now);
        else this.#store.pauseSchedule(r.pause.id, r.decision.reason, now);
      }
      if (r.done) this.#log(id, r.done, null);
      if (r.decision) this.#logIfNew(id, r.decision, cmdId);
    }
  }

  /** A person's device stays on while the server lives: it is checked on every `checkS`, with a Lease that has some time to spare. */
  #renewManual(id: ActuatorId, now: number, checkS: number, pending: CommandRecord[]) {
    const a = this.#link.actuators?.[id];
    if (!a?.isOn || a.source !== "MANUAL" || this.#store.mode(id).mode !== "MANUAL") return;
    if (this.#manualStopped[id] || pending.some((c) => c.actuator === id || c.type === "STOP_ALL")) return;
    // A Lease that has already run out on the Node means the Node switched the device off (lost connection, frozen server):
    // renewing now would switch it on again by itself. Wait for the Node's report instead.
    const lease = this.#link.actuatorsNow()?.[id].leaseRemainingMs;
    if (lease !== null && lease !== undefined && lease < 1000) return;
    const sent = this.#manualSent[id];
    // The Lease on the Node was sized for the period in force when it was sent: renew by the shorter one,
    // so raising the period while the device is on never lets that Lease run out.
    if (sent && now - sent.at < Math.min(sent.everyS, checkS) * 1000) return;
    this.#manualSent[id] = { at: now, by: sent?.by ?? "AUTO", everyS: checkS };
    this.#commands.submit({ cmdId: Commands.newId(), type: "SET_ACTUATOR", actuator: id, power: a.power },
      { source: "MANUAL", issuedBy: sent?.by ?? "AUTO", isRenewal: true, leaseS: checkS + CHECK_GRACE_S, quiet: true });
  }

  #findMissed(now: number) {
    if (this.#lastTick !== null && now - this.#lastTick > GAP_MS) {
      for (const { schedule, start, end } of missedWindows(this.#store.schedules(), this.#lastTick, now)) {
        for (const { actuator } of schedule.targets) {
          this.#log(actuator, {
            kind: "SCHEDULE", ruleId: schedule.id, ruleName: schedule.name, outcome: "MISSED", reason: "SERVER_WAS_OFF",
            inputs: { start: new Date(start).toISOString(), end: new Date(end).toISOString() },
          }, null);
        }
      }
    }
    this.#lastTick = now;
    if (now - this.#savedTick >= SAVE_TICK_EVERY_MS) { this.#store.saveLastTick(now); this.#savedTick = now; }
  }

  /** A decision that repeats every second is written once; one that sent a Command is always written. */
  #logIfNew(id: ActuatorId, d: DecisionCore, cmdId: string | null) {
    const calm = d.reason === "IN_BAND_STAYS_OFF" || d.reason === "REACHED_OFF_LIMIT";
    const key = `${d.kind}:${d.ruleId}:${calm ? "NOT_NEEDED" : d.reason}`;
    if (!cmdId && key === this.#lastLogged[id]) return;
    this.#lastLogged[id] = key;
    this.#log(id, d, cmdId);
  }

  #log(actuator: ActuatorId, d: DecisionCore, cmdId: string | null) {
    this.#onDecision(this.#store.insertDecision({ ...d, at: this.#clock.now(), actuator, cmdId }));
  }
}
