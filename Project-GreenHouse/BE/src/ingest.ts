// Everything the Node sends comes in here: shape check → duplicate check → quality → store (CONTRACT.md §6).
import {
  ackSchema, eventSchema, statusSchema, telemetrySchema, topics, type CommandRecord, type EventEntry, type LiveTelemetry, type ReplayTelemetry,
} from "@greenhouse/contract";
import type { z } from "zod";
import type { Commands } from "./commands.ts";
import type { NodeLink } from "./node-link.ts";
import { EMPTY_HISTORY, assess, type History, type MetricName } from "./quality.ts";
import type { Clock } from "./seams.ts";
import type { NewReading, Store, StoredMetric } from "./store.ts";

export interface IngestEvents {
  reading(r: NewReading): void;
  event(e: EventEntry): void;
  ack(c: CommandRecord): void;
  state(): void;
}
const MAX_STORED_PAYLOAD = 4096;

export class Ingest {
  duplicates = 0;
  readonly #history: Record<MetricName, History> = { temperature: EMPTY_HISTORY, humidity: EMPTY_HISTORY };
  readonly #store: Store; readonly #clock: Clock; readonly #link: NodeLink; readonly #commands: Commands; readonly #out: IngestEvents;

  constructor(store: Store, clock: Clock, link: NodeLink, commands: Commands, out: IngestEvents) {
    this.#store = store; this.#clock = clock; this.#link = link; this.#commands = commands; this.#out = out;
    // Continue the filter where it stopped before a restart, but only after a short break: readings older than the
    // stale limit say nothing about the air now, and judging fresh readings against them flags them SUSPECT.
    const recent = store.recentReadings(link.nodeId, 30);
    const isFresh = recent.length > 0 && clock.now() - recent.at(-1)!.measuredAt <= store.settings().staleS * 1000;
    for (const r of isFresh ? recent : []) {
      for (const m of ["temperature", "humidity"] as const) {
        if (r[m].quality === "GOOD") this.#history[m] = { good: [...this.#history[m].good, r[m].raw!].slice(-5), spike: null };
        else this.#history[m] = { ...this.#history[m], spike: r[m].reason === "SPIKE" ? r[m].raw : null };
      }
    }
  }

  handle(topic: string, payload: string) {
    const t = topics(this.#link.nodeId);
    // Other nodes and our own commands also match greenhouse/#.
    if (topic === t.status) this.#parsed(topic, payload, statusSchema, (m) => { this.#link.onStatus(m); this.#out.state(); });
    else if (topic === t.telemetry) this.#parsed(topic, payload, telemetrySchema, (m) => this.#telemetry(m));
    else if (topic === t.ack) {
      this.#parsed(topic, payload, ackSchema, (m) => {
        const c = this.#commands.onAck(m);
        if (c === "UNKNOWN") this.#reject(topic, payload, "ack for a command this server never sent");
        else if (c) this.#out.ack(c);
        this.#out.state();
      });
    } else if (topic === t.event) {
      this.#parsed(topic, payload, eventSchema, (m) => {
        const receivedAt = this.#clock.now();
        const entry = this.#store.insertEvent({
          nodeId: this.#link.nodeId, bootId: m.bootId, at: receivedAt - m.ageMs, receivedAt, level: m.level, code: m.code, message: m.message, actuator: m.actuator ?? null,
        });
        // An event kept during an outage describes the past, not what the outputs do now.
        if (m.actuators && m.ageMs < 2000) this.#link.onActuators(m.actuators);
        this.#out.event(entry);
        this.#out.state();
      });
    }
  }

  #reject(topic: string, payload: string, reason: string) {
    this.#store.insertRejected(this.#clock.now(), topic, payload.slice(0, MAX_STORED_PAYLOAD), reason);
  }

  #parsed<S extends z.ZodType>(topic: string, payload: string, schema: S, use: (m: z.output<S>) => void) {
    let json: unknown;
    try { json = JSON.parse(payload); } catch { return this.#reject(topic, payload, "not JSON"); }
    const result = schema.safeParse(json);
    if (result.success) return use(result.data);
    // For a union, name the problem in the branch the message was meant for.
    const issue = result.error.issues[0]!;
    const branch = issue.code === "invalid_union" ? issue.errors[(json as { replay?: unknown } | null)?.replay === true ? 0 : 1]?.[0] : undefined;
    const { path, message } = branch ?? issue;
    this.#reject(topic, payload, `${path.join(".") || "message"}: ${message}`);
  }

  #telemetry(m: LiveTelemetry | ReplayTelemetry) {
    const { nodeId } = this.#link;
    if (!m.replay) this.#link.onTelemetry(m);
    if (this.#store.hasReading(nodeId, m.bootId, m.seq)) { this.duplicates++; if (!m.replay) this.#out.state(); return; }

    const receivedAt = this.#clock.now();
    const metric = (name: MetricName): StoredMetric => {
      const { next, ...label } = assess(name, this.#history[name], m.sensor[name], m.sensor.error);
      this.#history[name] = next;
      return { raw: m.sensor[name], ...label };
    };
    const reading: NewReading = {
      nodeId, bootId: m.bootId, seq: m.seq, measuredAt: receivedAt - m.ageMs, receivedAt, sensorError: m.sensor.error,
      temperature: metric("temperature"), humidity: metric("humidity"), isReplay: m.replay === true, isSimulated: nodeId.startsWith("sim-"),
    };
    this.#store.insertReading(reading);
    this.#out.reading(reading);
    this.#out.state();
  }
}
