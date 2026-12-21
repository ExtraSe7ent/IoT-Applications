// Puts the Modules together. main.ts gives it the real Broker and Clock, the tests give it fakes.
import { ACTUATOR_IDS, type ActuatorId, type Alert, type AlertCode, type LiveMessage, type ModeState, type SystemState } from "@greenhouse/contract";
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
  const commands = new Commands(store, broker, clock, link, (c) => { runner.onSent(c); broadcast({ type: "COMMAND", data: c }); });
  const runner = new Runner(store, clock, link, commands, (x) => broadcast({ type: "DECISION", data: x }));

  // "Tìm nhà kính": the 5 s tune again 3 s after it ends, until a person switches it off or the greenhouse goes away.
  const LOCATE_EVERY_MS = 8_000;
  let locate: { by: string; lastAt: number } | null = null;
  const sendLocate = (by: string, isRepeat: boolean) =>
    commands.submit({ cmdId: Commands.newId(), type: "LOCATE" }, { source: "MANUAL", issuedBy: by, isRenewal: isRepeat });
  function setLocating(isOn: boolean, by: string) {
    if (isOn && !locate) { sendLocate(by, false); locate = { by, lastAt: clock.now() }; }
    if (!isOn) locate = null;
    pushState();
  }
  function repeatLocate(now: number) {
    if (!locate || now - locate.lastAt < LOCATE_EVERY_MS) return;
    if (!link.isOnline) { locate = null; return; }
    locate.lastAt = now;
    sendLocate(locate.by, true);
  }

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
    const paused = [...store.thresholdRules().map((r) => ({ r, ruleKind: "RULE" as const })), ...store.schedules().map((r) => ({ r, ruleKind: "SCHEDULE" as const }))];
    for (const { r, ruleKind } of paused) {
      if (r.pausedReason) alerts.push({ code: r.pausedReason === "NO_HEAT" ? "RULE_NO_HEAT" : "RULE_NO_EFFECT", ruleKind, ruleId: r.id, ruleName: r.name });
    }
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
      running: runner.running(), isLocating: locate !== null, maintenance: maintenanceNow(),
    };
  }
  function maintenanceNow() {
    const m = store.maintenance();
    return m && { since: iso(m.since), by: m.by };
  }
  /** What can change without any message arriving. */
  const slowParts = (s: SystemState) => JSON.stringify([s.isBrokerConnected, s.node.isOnline, s.isStale, s.alerts, s.modes, s.running, s.isLocating, s.maintenance]);

  // ---- Alert log for phone notifications ----
  // The phone shows these texts as they are, so they live on the server; they match the web's (FE_web/src/lib/text.ts).
  const ALERT_TEXT: Record<AlertCode, { title: string; body: string; okTitle: string }> = {
    NODE_OFFLINE: { title: "Nhà kính chưa kết nối", body: "Chưa thể gửi lệnh; hãy kiểm tra nguồn điện và Wi-Fi của nhà kính.", okTitle: "Nhà kính đã kết nối lại" },
    DATA_STALE: { title: "Dữ liệu đã cũ", body: "Chưa có số đo mới trong thời gian cho phép.", okTitle: "Đã có số đo mới" },
    SENSOR_FAULT: { title: "Cảm biến không cho số đo", body: "Bơm bị khóa cho tới khi cảm biến đo lại được.", okTitle: "Cảm biến đã đo lại được" },
    PUMP_FAULT: { title: "Bơm đang báo lỗi", body: "Nhà kính đã tự tắt bơm để an toàn và sẽ tự mở khóa khi hết lỗi.", okTitle: "Bơm đã hết lỗi" },
    RULE_NO_EFFECT: { title: "Đã tạm dừng vì bơm không có tác dụng", body: "Bơm nhiều lượt liên tiếp mà độ ẩm không tăng lên. Kiểm tra nước và vòi phun rồi bật lại.", okTitle: "Đã bật lại" },
    RULE_NO_HEAT: { title: "Đã tạm dừng vì đèn sưởi không làm ấm", body: "Đèn sưởi bật lâu mà nhiệt độ không tăng lên. Kiểm tra bóng đèn rồi bật lại.", okTitle: "Đã bật lại" },
  };
  /** The first 30 s after a start only learn what is on, so a restart does not send "kết nối lại" for the Node it has not heard yet. */
  const QUIET_START_MS = 30_000;
  const startedAt = clock.now();
  let shownAlerts = new Map<string, Alert>();
  const alertKey = (a: Alert) => `${a.code}|${a.ruleKind ?? ""}|${a.ruleId ?? ""}`;
  function logAlertChanges(alerts: Alert[]) {
    const now = new Map(alerts.map((a) => [alertKey(a), a]));
    const isQuiet = clock.now() - startedAt < QUIET_START_MS;
    const log = (a: Alert, level: "alert" | "ok") => {
      if (isQuiet) return;
      const t = ALERT_TEXT[a.code];
      const name = a.ruleName ? `${a.ruleKind === "SCHEDULE" ? "Lịch" : "Luật"} "${a.ruleName}": ` : "";
      http.pushAlert(store.insertAlertLog({ at: clock.now(), kind: a.code, level, title: level === "alert" ? `${name}${t.title}` : `${name}${t.okTitle}`, body: level === "alert" ? t.body : "" }));
    };
    for (const [k, a] of now) if (!shownAlerts.has(k)) log(a, "alert");
    for (const [k, a] of shownAlerts) if (!now.has(k)) log(a, "ok");
    shownAlerts = now;
  }

  function tick() {
    commands.expireDue(clock.now());
    link.endHoldOffs(clock.now());
    runner.tick();
    repeatLocate(clock.now());
    dropOldSessions();
    const s = state();
    logAlertChanges(s.alerts);
    if (slowParts(s) !== lastPushed) pushState();
  }

  const http = await buildHttp({
    store, clock, link, commands, state, onRulesChanged: () => { runner.tick(); pushState(); }, setLocating,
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
