// The life of a Command: PENDING → CONFIRMED | REJECTED | DUPLICATE | EXPIRED → LATE_* (CONTRACT.md §3).
import { createHash, randomUUID } from "node:crypto";
import { ACTUATOR_IDS, topics, type Ack, type CommandRecord, type CommandRequest, type CommandSource, type Outcome } from "@greenhouse/contract";
import type { NodeLink } from "./node-link.ts";
import type { Broker, Clock } from "./seams.ts";
import { iso, type Store } from "./store.ts";

export const ACK_TIMEOUT_MS = 5_000;
export const COMMAND_LIFETIME_MS = 10_000;

export class AppError extends Error {
  readonly status: number; readonly code: string; readonly details: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message); this.status = status; this.code = code; this.details = details;
  }
}

export interface Origin { source: CommandSource; issuedBy: string; leaseS?: number; isRenewal?: boolean; quiet?: boolean }

export class Commands {
  readonly #store: Store; readonly #broker: Broker; readonly #clock: Clock; readonly #link: NodeLink;
  readonly #onChange: (c: CommandRecord) => void;

  constructor(store: Store, broker: Broker, clock: Clock, link: NodeLink, onChange: (c: CommandRecord) => void) {
    this.#store = store; this.#broker = broker; this.#clock = clock; this.#link = link; this.#onChange = onChange;
  }

  submit(request: CommandRequest, origin: Origin): CommandRecord {
    const { cmdId, type, ...body } = request;
    const existing = this.#store.command(cmdId);
    if (existing) return this.#replay(existing, request);

    if (request.type === "SET_ACTUATOR" && request.actuator === "pump" && request.power > 0 && request.power < this.#link.pumpMinPower) {
      throw new AppError(422, "VALIDATION_ERROR", "pump power is below its minimum", { field: "power", min: this.#link.pumpMinPower });
    }
    if (!this.#link.isOnline) throw new AppError(409, "NODE_OFFLINE", "the node is not connected");

    const now = this.#clock.now();
    const record: CommandRecord = {
      cmdId, type, actuator: request.type === "SET_ACTUATOR" ? request.actuator : null, power: request.type === "SET_ACTUATOR" ? request.power : null,
      config: request.type === "SET_CONFIG" ? body : null, source: origin.source, issuedBy: origin.issuedBy, isRenewal: origin.isRenewal ?? false,
      outcome: "PENDING", reason: null, remainingMs: null, issuedAt: iso(now), ackedAt: null,
    };
    if (!this.#store.insertCommand(record, this.#link.nodeId)) return this.#replay(this.#store.command(cmdId)!, request);

    this.#broker.publish(topics(this.#link.nodeId).cmd, {
      v: 1, cmdId, type, ...body,
      ...(type === "SET_ACTUATOR" || type === "STOP_ALL" ? { source: origin.source } : {}),
      ...(origin.leaseS === undefined ? {} : { leaseS: origin.leaseS }),
      ...(origin.quiet ? { quiet: true } : {}),
      // A renewal never switches on a device the Node already turned off (its Lease ended while the link was down).
      ...(origin.isRenewal && request.type === "SET_ACTUATOR" && request.power > 0 ? { renew: true } : {}),
      expiresAt: now + COMMAND_LIFETIME_MS,
    });
    this.#onChange(record);
    return record;
  }

  static newId = () => randomUUID();

  #replay(existing: CommandRecord, request: CommandRequest): CommandRecord {
    const same = fingerprint(request) === fingerprint({
      cmdId: existing.cmdId, type: existing.type, ...(existing.actuator ? { actuator: existing.actuator, power: existing.power } : {}), ...existing.config,
    });
    if (!same) throw new AppError(422, "IDEMPOTENCY_KEY_REUSED", "this cmdId was used for another command");
    return existing;
  }

  /** Returns the updated record; "UNKNOWN" for a Command we never sent; null for a second ack of the same Command. */
  onAck(ack: Ack): CommandRecord | "UNKNOWN" | null {
    const c = this.#store.command(ack.cmdId);
    if (!c) return "UNKNOWN";
    if (c.outcome !== "PENDING" && c.outcome !== "EXPIRED") return null;
    const late = c.outcome === "EXPIRED";
    let outcome: Outcome;
    if (ack.status === "REJECTED") outcome = late ? "LATE_REJECTED" : "REJECTED";
    else if (ack.status === "DUPLICATE" && !late) outcome = "DUPLICATE";
    else outcome = late ? "LATE_CONFIRMED" : "CONFIRMED";
    this.#store.setOutcome(c.cmdId, outcome, { at: this.#clock.now(), reason: ack.reason, remainingMs: ack.details?.remainingMs ?? null });

    if (ack.status === "APPLIED" && c.source === "MANUAL") {
      if (c.type === "SET_ACTUATOR") this.#link.onManualApplied(c.actuator!, c.power!);
      if (c.type === "STOP_ALL") ACTUATOR_IDS.forEach((id) => this.#link.onManualApplied(id, 0));
    }
    if (ack.actuators) this.#link.onActuators(ack.actuators);

    const updated = this.#store.command(c.cmdId)!;
    this.#onChange(updated);
    return updated;
  }

  expireDue(now: number) {
    for (const c of this.#store.pendingCommands()) {
      if (Date.parse(c.issuedAt) + ACK_TIMEOUT_MS > now) continue;
      this.#store.setOutcome(c.cmdId, "EXPIRED");
      this.#onChange(this.#store.command(c.cmdId)!);
    }
  }
}

function fingerprint(body: Record<string, unknown>): string {
  const sorted = Object.entries(body).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}
