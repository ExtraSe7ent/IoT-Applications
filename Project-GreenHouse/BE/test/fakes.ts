// The second Adapter of each Seam, and a Node that says what we tell it to say.
import { randomUUID } from "node:crypto";
import { topics, type ActuatorsState, type Cmd, type LiveTelemetry } from "@greenhouse/contract";
import { createApp } from "../src/app.ts";
import { SESSION_MS, hashPassword, hashToken } from "../src/auth.ts";
import type { Broker, Clock } from "../src/seams.ts";
import { Store } from "../src/store.ts";

export class FakeClock implements Clock {
  #now: number;
  readonly #timers: { every: number; next: number; fn: () => void }[] = [];
  constructor(start: number) { this.#now = start; }
  now() { return this.#now; }
  every(ms: number, fn: () => void) {
    const t = { every: ms, next: this.#now + ms, fn };
    this.#timers.push(t);
    return () => { this.#timers.splice(this.#timers.indexOf(t), 1); };
  }
  advance(ms: number) {
    const end = this.#now + ms;
    for (;;) {
      const t = this.#timers.filter((x) => x.next <= end).sort((a, b) => a.next - b.next)[0];
      if (!t) break;
      this.#now = t.next; t.next += t.every; t.fn();
    }
    this.#now = end;
  }
  /** The process was not running: time passes, timers do not fire. */
  jump(ms: number) { this.#now += ms; for (const t of this.#timers) if (t.next < this.#now) t.next = this.#now; } // missed timers fire once, now, like setInterval after a freeze
}

export class FakeBroker implements Broker {
  connected = true;
  readonly sent: { topic: string; message: Cmd }[] = [];
  #onMessage: (t: string, p: string) => void = () => {};
  #onConnection: (c: boolean) => void = () => {};
  isConnected() { return this.connected; }
  publish(topic: string, message: object) { this.sent.push({ topic, message: message as Cmd }); }
  onMessage(cb: (t: string, p: string) => void) { this.#onMessage = cb; }
  onConnection(cb: (c: boolean) => void) { this.#onConnection = cb; }
  async close() {}
  deliver(topic: string, payload: unknown) { this.#onMessage(topic, typeof payload === "string" ? payload : JSON.stringify(payload)); }
  setConnected(c: boolean) { this.connected = c; this.#onConnection(c); }
}

export const NODE = "farmhouse-01";
const T = topics(NODE);

export class FakeNode {
  seq = 0; bootId = "boot1"; humidity: number | null = 70; temperature: number | null = 25;
  actuators: ActuatorsState = {
    pump: { power: 0, isOn: false, source: null, state: "STOPPED", runRemainingMs: 0, cooldownRemainingMs: 0, leaseRemainingMs: null, faultReason: null },
    ceilingLight: { power: 0, isOn: false, source: null, leaseRemainingMs: null },
  };
  readonly broker: FakeBroker;
  constructor(broker: FakeBroker) { this.broker = broker; }
  online() { this.broker.deliver(T.status, { v: 1, state: "ONLINE", bootId: this.bootId, firmware: "1.0.0", ip: "172.20.10.4" }); }
  offline() { this.broker.deliver(T.status, { v: 1, state: "OFFLINE" }); }
  telemetry(over: Partial<LiveTelemetry> = {}) {
    this.broker.deliver(T.telemetry, {
      v: 1, bootId: this.bootId, seq: ++this.seq, ageMs: 0, uptimeMs: 1000, reportPeriodS: 5, rssi: -60,
      sensor: { temperature: this.temperature, humidity: this.humidity, error: this.humidity === null ? "SENSOR_ERROR" : null, rain: null },
      actuators: this.actuators, settings: { runLimitS: 15, cooldownS: 10, pumpMinPower: 60, chimesEnabled: true },
      buffer: { pending: 0, dropped: 0 }, diag: { maxLoopMs: 10, freeHeap: 150000 }, alerts: [], ...over,
    });
  }
  replay(seq: number, ageMs: number, humidity: number) {
    this.broker.deliver(T.telemetry, { v: 1, bootId: this.bootId, seq, ageMs, replay: true, sensor: { temperature: 25, humidity, error: null } });
  }
  ack(cmd: Cmd, status = "APPLIED", reason: string | null = null, details: object | null = null) {
    if (status === "APPLIED" && cmd.type === "SET_ACTUATOR") this.#apply(cmd.actuator, cmd.power, cmd.source, cmd.leaseS);
    if (status === "APPLIED" && cmd.type === "STOP_ALL") { this.#apply("pump", 0, "MANUAL"); this.#apply("ceilingLight", 0, "MANUAL"); }
    this.broker.deliver(T.ack, { v: 1, cmdId: cmd.cmdId, status, reason, details, actuators: this.actuators });
  }
  /** As the firmware reports it: a Lease shows its full length right after the Command that set it. */
  #apply(id: "pump" | "ceilingLight", power: number, source: "MANUAL" | "RULE" | "SCHEDULE", leaseS?: number) {
    const on = { power, isOn: power > 0, source: power > 0 ? source : null, leaseRemainingMs: power > 0 && leaseS ? leaseS * 1000 : null };
    if (id === "pump") this.actuators = { ...this.actuators, pump: { ...this.actuators.pump, ...on, state: power > 0 ? "RUNNING" : "STOPPED" } };
    else this.actuators = { ...this.actuators, ceilingLight: { ...this.actuators.ceilingLight, ...on } };
  }
}

const passwordHash = await hashPassword("mat-khau-thu");
export const START = Date.parse("2026-12-21T03:00:00+07:00"); // Monday

export async function start(store = new Store(":memory:"), clock = new FakeClock(START)) {
  for (const [name, role] of [["xem", "VIEWER"], ["van-hanh", "OPERATOR"], ["quan-tri", "ADMIN"]] as const) store.insertUser(name, role, passwordHash, clock.now());
  const broker = new FakeBroker();
  const app = await createApp({ store, broker, clock, nodeId: NODE });
  await app.http.ready(); // listen() does this in production
  const node = new FakeNode(broker);
  const cookies: Record<string, string> = {};
  const login = async (username: string, password = "mat-khau-thu", ip = "10.0.0.2") =>
    app.http.inject({ method: "POST", url: "/api/sessions", headers: ORIGIN, payload: { username, password }, remoteAddress: ip });
  // Real logins are tested on their own; here a ready session saves a slow password hash per test.
  for (const name of ["xem", "van-hanh", "quan-tri"]) {
    const token = randomUUID();
    store.insertSession(hashToken(token), name, clock.now() + SESSION_MS);
    cookies[name] = `__Host-session=${token}`;
  }
  const call = async (who: string | null, method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: object, headers: object = {}) => {
    const r = await app.http.inject({ method, url, headers: { ...ORIGIN, ...(who ? { cookie: cookies[who]! } : {}), ...headers }, ...(payload ? { payload } : {}) });
    return { status: r.statusCode, body: r.body && r.headers["content-type"]?.toString().includes("json") ? r.json() : r.body, headers: r.headers };
  };
  return { app, store, clock, broker, node, call, login, cookies, commands: () => broker.sent.map((s) => s.message) };
}
export const ORIGIN = { host: "greenhouse.local:8443", origin: "https://greenhouse.local:8443" };
