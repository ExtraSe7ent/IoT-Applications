// Puts the Modules together. main.ts gives it the real Broker and Clock, the tests give it fakes.
import { ACTUATOR_IDS, type ActuatorId, type Alert, type LiveMessage, type ModeState, type SystemState } from "@greenhouse/contract";
import { Commands } from "./commands.ts";
import { buildHttp } from "./http.ts";
import { Ingest } from "./ingest.ts";
import { NodeLink } from "./node-link.ts";
import { Runner } from "./runner.ts";
import type { Broker, Clock } from "./seams.ts";
import { iso, toPoint, type Store } from "./store.ts";

export interface AppOptions { store: Store; broker: Broker; clock: Clock; nodeId: string; tls?: { key: Buffer; cert: Buffer }; webRoot?: string }

export async function createApp(o: AppOptions) {
  const { store, broker, clock } = o;
  let broadcast: (m: LiveMessage) => void = () => {};
  const link = new NodeLink(o.nodeId, store, broker, clock);
  const commands = new Commands(store, broker, clock, link, (c) => broadcast({ type: "COMMAND", data: c }));
  const runner = new Runner(store, clock, link, commands, (x) => broadcast({ type: "DECISION", data: x }));

  let lastPushed = "";
  const pushState = () => { const s = state(); lastPushed = slowParts(s); broadcast({ type: "STATE", data: s }); };
  const ingest = new Ingest(store, clock, link, commands, {
    reading: (r) => { runner.onReading(r); broadcast({ type: "READING", data: toPoint(r, store.settings()) }); if (!r.isReplay) runner.tick(); },
    event: (e) => broadcast({ type: "EVENT", data: e }),
    ack: (c) => runner.onOutcome(c),
    state: pushState,
  });

  function state(): SystemState {
    const now = clock.now();
    const t = link.telemetry;
    const latest = store.latestReading(link.nodeId);
    const isStale = !latest || now - latest.measuredAt > link.staleAfterMs;
    const alerts: Alert[] = (link.isOnline ? (t?.alerts ?? []) : []).map((code) => ({ code }));
    if (!link.isOnline) alerts.push({ code: "NODE_OFFLINE" });
    if (latest && isStale) alerts.push({ code: "DATA_STALE" });
    for (const r of store.thresholdRules()) if (r.pausedReason === "NO_EFFECT") alerts.push({ code: "RULE_NO_EFFECT", ruleId: r.id, ruleName: r.name });
    const modes = Object.fromEntries(ACTUATOR_IDS.map((id): [ActuatorId, ModeState] => {
      const m = store.mode(id);
      return [id, { mode: m.mode, holdOffUntil: m.holdOffUntil === null ? null : iso(m.holdOffUntil) }];
    })) as Record<ActuatorId, ModeState>;
    return {
      serverTime: iso(now), isBrokerConnected: broker.isConnected(),
      node: {
        id: link.nodeId, isOnline: link.isOnline, firmware: link.status?.firmware ?? null, ip: link.status?.ip ?? null, rssi: t?.rssi ?? null,
        lastSeenAt: link.lastSeenAt === null ? (latest && iso(latest.receivedAt)) : iso(link.lastSeenAt), reportPeriodS: t?.reportPeriodS ?? null, bufferPending: t?.buffer.pending ?? 0,
      },
      reading: latest && toPoint(latest, store.settings()), isStale, staleAfterS: link.staleAfterMs / 1000, rain: t?.sensor.rain ?? null,
      actuators: link.actuatorsNow(), nodeSettings: link.settings, modes, alerts, pendingCommands: store.pendingCommands().filter((c) => !c.isRenewal),
      running: runner.running(),
    };
  }
  /** What can change without any message arriving. */
  const slowParts = (s: SystemState) => JSON.stringify([s.isBrokerConnected, s.node.isOnline, s.isStale, s.alerts, s.modes, s.running]);

  function tick() {
    commands.expireDue(clock.now());
    link.endHoldOffs(clock.now());
    runner.tick();
    dropOldSessions();
    if (slowParts(state()) !== lastPushed) pushState();
  }

  const http = await buildHttp({
    store, clock, link, commands, state, onRulesChanged: () => { runner.tick(); pushState(); },
    ...(o.tls ? { tls: o.tls } : {}), ...(o.webRoot ? { webRoot: o.webRoot } : {}),
  });
  broadcast = http.broadcast;
  const { dropOldSessions } = http;

  /** One bad message or one failed tick must not take the server down. */
  const safely = (what: string, fn: () => void) => { try { fn(); } catch (e) { http.app.log.error(e, what); } };
  broker.onMessage((topic, payload) => safely("message", () => ingest.handle(topic, payload)));
  broker.onConnection(() => safely("connection", pushState));
  const stop = clock.every(1000, () => safely("tick", tick));

  return { http: http.app, close: async () => { stop(); await http.app.close(); } };
}
