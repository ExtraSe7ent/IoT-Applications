// What the server currently knows about the Node, plus the Modes that follow from what the Node reports.
import { ACTUATOR_IDS, type ActuatorId, type ActuatorsState, type LiveTelemetry, type NodeSettings, type NodeStatus } from "@greenhouse/contract";
import type { Broker, Clock } from "./seams.ts";
import type { Store } from "./store.ts";

export class NodeLink {
  readonly nodeId: string;
  telemetry: LiveTelemetry | null = null;
  actuators: ActuatorsState | null = null;
  settings: NodeSettings | null = null;
  status: NodeStatus | null = null;
  lastSeenAt: number | null = null;
  #actuatorsAt = 0;
  readonly #store: Store;
  readonly #clock: Clock;
  readonly #broker: Broker;

  constructor(nodeId: string, store: Store, broker: Broker, clock: Clock) {
    this.nodeId = nodeId; this.#store = store; this.#broker = broker; this.#clock = clock;
  }

  get isOnline(): boolean { return this.#broker.isConnected() && this.status?.state === "ONLINE"; }
  get pumpMinPower(): number { return this.settings?.pumpMinPower ?? 60; }

  /** 30 s, or three report periods when the Node reports slowly. */
  get staleAfterMs(): number {
    return Math.max(this.#store.settings().staleS, 3 * (this.telemetry?.reportPeriodS ?? 0)) * 1000;
  }

  /** The last report, with the time since then taken off everything that was counting down. */
  actuatorsNow(): ActuatorsState | null {
    const a = this.actuators;
    if (!a) return null;
    const passed = this.#clock.now() - this.#actuatorsAt;
    const left = <T extends number | null>(ms: T) => (ms === null ? ms : Math.max(0, ms - passed)) as T;
    return {
      pump: { ...a.pump, runRemainingMs: left(a.pump.runRemainingMs), cooldownRemainingMs: left(a.pump.cooldownRemainingMs), leaseRemainingMs: left(a.pump.leaseRemainingMs) },
      ceilingLight: { ...a.ceilingLight, leaseRemainingMs: left(a.ceilingLight.leaseRemainingMs) },
    };
  }

  onStatus(s: NodeStatus) {
    this.status = s;
    if (s.state === "ONLINE") this.lastSeenAt = this.#clock.now();
  }

  onTelemetry(t: LiveTelemetry) {
    this.telemetry = t;
    this.settings = t.settings;
    // Live data proves the Node is there even if the broker lost its retained status.
    if (this.status?.state !== "ONLINE") this.status = { v: 1, state: "ONLINE", bootId: t.bootId };
    this.onActuators(t.actuators);
  }

  onActuators(a: ActuatorsState) {
    this.actuators = a;
    this.lastSeenAt = this.#actuatorsAt = this.#clock.now();
    // A manually started Actuator that went off on its own (Run Limit, FAULT, restart) starts the hold-off.
    for (const id of ACTUATOR_IDS) {
      const m = this.#store.mode(id);
      if (m.mode === "MANUAL" && m.holdOffUntil === null && !a[id].isOn) this.holdOff(id);
    }
  }

  onManualApplied(actuator: ActuatorId, power: number) {
    if (power > 0) this.#store.setMode(actuator, { mode: "MANUAL", holdOffUntil: null });
    else this.holdOff(actuator);
  }

  holdOff(actuator: ActuatorId) {
    const until = this.#clock.now() + this.#store.settings().holdOffMinutes * 60_000;
    this.#store.setMode(actuator, { mode: "MANUAL", holdOffUntil: until });
  }

  setAuto(actuator: ActuatorId) { this.#store.setMode(actuator, { mode: "AUTO", holdOffUntil: null }); }

  /** True when a hold-off ended and the Actuator went back to AUTO. */
  endHoldOffs(now: number): boolean {
    const due = ACTUATOR_IDS.filter((id) => { const u = this.#store.mode(id).holdOffUntil; return u !== null && u <= now; });
    due.forEach((id) => this.setAuto(id));
    return due.length > 0;
  }
}
