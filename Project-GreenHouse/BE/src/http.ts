// REST and WebSocket (CONTRACT.md §4, §5). Thin: checks who is asking and what they send, then calls the Modules.
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { Readable } from "node:stream";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import {
  CHECK_GRACE_S, actuatorIdSchema, commandRequestSchema, loginSchema, scheduleInputSchema, schedulePatchSchema, serverSettingsPatchSchema, serverSettingsSchema,
  thresholdRuleInputSchema, thresholdRulePatchSchema, userInputSchema, userPatchSchema, type LiveMessage, type Role, type SystemState, type Target,
} from "@greenhouse/contract";
import Fastify, { type FastifyRequest } from "fastify";
import type { WebSocket } from "ws";
import { z } from "zod";
import { Auth, SESSION_MS, hasRole, hashPassword, hashToken } from "./auth.ts";
import { AppError, Commands } from "./commands.ts";
import type { NodeLink } from "./node-link.ts";
import type { Clock } from "./seams.ts";
import { iso, toPoint, type AlertLogEntry, type Store, type StoredMetric } from "./store.ts";

declare module "fastify" {
  interface FastifyContextConfig { role?: Role | "PUBLIC" | "WATCH" }
  interface FastifyRequest { user: { username: string; role: Role } | null; auditName: string | null }
}

const COOKIE = "__Host-session"; // the prefix makes browsers insist on Secure, Path=/ and no Domain
const MAX_SOCKETS = 100;
const DAY_MS = 86_400_000;
const WATCH_MS = 30 * DAY_MS;
const MAX_STREAMS = 20;
const PING_MS = 15_000;
const bearer = (req: FastifyRequest) => /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.headers.authorization ?? "")?.[1];

export interface HttpDeps {
  store: Store; clock: Clock; link: NodeLink; commands: Commands;
  state: () => SystemState;
  onRulesChanged: () => void;
  /** Starts (sends the tune at once; throws when the greenhouse cannot be reached) or stops "Tìm nhà kính". */
  setLocating: (isOn: boolean, by: string) => void;
  tls?: { key: Buffer; cert: Buffer };
  webRoot?: string;
}

/** Text from the Node must not become a formula when the file is opened in Excel. */
const csvCell = (v: unknown) => {
  if (typeof v !== "string") return v ?? "";
  const safe = /^[=+\-@\t\r]/.test(v) && Number.isNaN(Number(v)) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

const notFound = (what: string) => new AppError(404, "NOT_FOUND", `${what} not found`);
const pageQuery = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50) });
const rangeQuery = z.object({ from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional() });
const idParam = z.object({ id: z.coerce.number().int().positive() });

export async function buildHttp(d: HttpDeps) {
  const { store, clock, link } = d;
  const auth = new Auth(store, clock);
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? "warn" },
    bodyLimit: 64 * 1024,
    // The public tunnel (Tailscale Funnel) runs on this Mac and connects from loopback, adding X-Forwarded-For.
    // Only loopback is trusted, so a machine that connects directly cannot choose its address with that header.
    trustProxy: ["127.0.0.1", "::1"],
    ...(d.tls ? { https: { ...d.tls, minVersion: "TLSv1.2" as const } } : {}),
  });

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"], imgSrc: ["'self'", "data:", "blob:"], objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"],
      },
    },
    // With HSTS a browser would no longer let people pass the warning for our own CA.
    strictTransportSecurity: false,
  });
  await app.register(websocket, { options: { maxPayload: 1024 } });

  // ---- Who is asking ----
  app.decorateRequest("user", null);
  app.decorateRequest("auditName", null);
  app.addHook("onRequest", async (req) => {
    if (!req.url.startsWith("/api")) return;
    if (req.is404) throw notFound("route");
    const needed = req.routeOptions.config.role ?? "ADMIN"; // a route that forgot to say is closed, not open
    // A Watch Token comes in a header the browser never adds by itself, so another site cannot use it: no Origin check.
    // It reads alerts and nothing else (decided 2026-12-21).
    if (needed === "WATCH") {
      const token = bearer(req);
      req.user = token ? store.watchTokenUser(hashToken(token), clock.now()) : null;
      if (!req.user) throw new AppError(401, "NOT_LOGGED_IN", "this watch token is not valid");
      return;
    }
    const isUpgrade = req.headers.upgrade !== undefined;
    if ((isUpgrade || (req.method !== "GET" && req.method !== "HEAD")) && req.headers.origin !== `https://${req.headers.host}`) {
      throw new AppError(403, "BAD_ORIGIN", "request from another site");
    }
    if (needed === "PUBLIC") return;
    req.user = auth.userFor(req.cookies[COOKIE]);
    if (!req.user) throw new AppError(401, "NOT_LOGGED_IN", "log in first");
    if (!hasRole(req.user.role, needed)) throw new AppError(403, "FORBIDDEN", "your role may not do this", { needed });
    // Maintenance Lock: while an admin has it on, every change an operator could make is refused; reading stays open.
    if (needed === "OPERATOR" && req.method !== "GET" && req.method !== "HEAD" && req.user.role !== "ADMIN" && store.maintenance()) {
      throw new AppError(423, "MAINTENANCE", "only an admin may control the greenhouse during maintenance");
    }
  });

  // ---- Audit: every change that worked and every refusal ----
  // A switch or delete carries only the id; read the name now, before a delete removes it.
  app.addHook("preHandler", async (req) => {
    if (req.method !== "PATCH" && req.method !== "DELETE") return;
    const id = Number((req.params as { id?: string }).id);
    if (!Number.isInteger(id)) return;
    const url = req.routeOptions.url;
    req.auditName = (url === "/api/rules/:id" ? store.thresholdRule(id) : url === "/api/schedules/:id" ? store.schedule(id) : null)?.name ?? null;
  });
  app.addHook("onResponse", async (req, reply) => {
    if (!req.url.startsWith("/api") || req.is404) return;
    const code = reply.statusCode;
    const isLogin = req.routeOptions.url === "/api/sessions";
    const isDenied = code === 403 || code === 423 || (isLogin && code === 401);
    if (!isDenied && (req.method === "GET" || req.method === "HEAD" || code >= 400)) return;
    const { password, ...body } = (req.body ?? {}) as Record<string, unknown>;
    const detail = { ...(req.params as object), ...(req.auditName ? { name: req.auditName } : {}), ...body, ...(password !== undefined && !isLogin ? { passwordChanged: true } : {}) };
    store.insertAudit({
      at: clock.now(), username: req.user?.username ?? (isLogin ? String(body.username ?? "").slice(0, 64) : null),
      action: `${req.method} ${req.routeOptions.url}`, result: isDenied ? "DENIED" : "OK", detail: JSON.stringify(detail).slice(0, 1000), ip: req.ip,
    });
  });

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof AppError) return reply.code(error.status).send({ error: { code: error.code, message: error.message, details: error.details } });
    if (error instanceof z.ZodError) {
      const fields = error.issues.map((i) => ({ field: i.path.join("."), problem: i.message }));
      return reply.code(422).send({ error: { code: "VALIDATION_ERROR", message: "some fields are not valid", details: { fields } } });
    }
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status < 500) return reply.code(status).send({ error: { code: "BAD_REQUEST", message: "the request could not be read", details: {} } });
    req.log.error(error);
    return reply.code(500).send({ error: { code: "INTERNAL", message: "something went wrong on the server", details: {} } });
  });

  const by = (req: FastifyRequest) => req.user!.username;
  const viewer = { config: { role: "VIEWER" as const } };
  const operator = { config: { role: "OPERATOR" as const } };
  const admin = { config: { role: "ADMIN" as const } };

  // ---- Sessions ----
  app.post("/api/sessions", { config: { role: "PUBLIC" } }, async (req, reply) => {
    const { username, password } = loginSchema.parse(req.body);
    const { token, ...user } = await auth.login(username, password, req.ip);
    return reply.setCookie(COOKIE, token, { path: "/", httpOnly: true, secure: true, sameSite: "strict", maxAge: SESSION_MS / 1000 }).code(201).send(user);
  });
  app.delete("/api/sessions/current", viewer, async (req, reply) => {
    auth.logout(req.cookies[COOKIE]!);
    return reply.clearCookie(COOKIE, { path: "/", secure: true }).code(204).send();
  });
  app.get("/api/me", viewer, async (req) => req.user);

  // ---- State and Commands ----
  app.get("/api/state", viewer, async () => d.state());
  app.post("/api/commands", operator, async (req, reply) => {
    const command = commandRequestSchema.parse(req.body);
    if (command.type === "SET_CONFIG") {
      const isOnlyChimes = Object.keys(command).every((k) => ["cmdId", "type", "chimesEnabled"].includes(k));
      if (!isOnlyChimes && req.user!.role !== "ADMIN") throw new AppError(403, "FORBIDDEN", "only an admin may change these settings", { needed: "ADMIN" });
    }
    // A person's "on" carries a Lease too; the Runner renews it while the device stays on (decided 2026-12-20).
    const leaseS = command.type === "SET_ACTUATOR" && command.power > 0 ? store.settings().manualLeaseS + CHECK_GRACE_S : undefined;
    const record = d.commands.submit(command, { source: "MANUAL", issuedBy: by(req), ...(leaseS ? { leaseS } : {}) });
    // Stop All also switches every Rule and Schedule off, so nothing starts again until a person switches it back on.
    // Only once the Command is on its way: when the greenhouse cannot be reached, submit throws and nothing changes.
    if (command.type === "STOP_ALL" && record.cmdId === command.cmdId && record.outcome === "PENDING") {
      const names = store.switchOffAutomation(by(req), clock.now());
      store.insertAudit({ at: clock.now(), username: by(req), action: "STOP_ALL", result: "OK", detail: names.length ? `switched off: ${names.join(", ")}` : "no Rule or Schedule was on", ip: req.ip });
      d.onRulesChanged();
    }
    return reply.code(202).send(record);
  });
  app.get("/api/commands", admin, async (req) => { const q = pageQuery.parse(req.query); return store.commands(link.nodeId, q.page, q.pageSize); });
  app.get("/api/commands/:cmdId", admin, async (req) => {
    const c = store.command(z.object({ cmdId: z.string().max(64) }).parse(req.params).cmdId);
    if (!c) throw notFound("command");
    return c;
  });
  // Maintenance Lock (decided 2026-12-21): switching it on stops every device and switches every Rule and Schedule off,
  // like a person's Stop All, but it locks even when the greenhouse is away (its devices then end with their Lease).
  // Switching it off restarts nothing.
  app.put("/api/maintenance", admin, async (req) => {
    const { isOn } = z.strictObject({ isOn: z.boolean() }).parse(req.body);
    const was = store.maintenance();
    let isStopSent = false;
    if (isOn && !was) {
      const at = clock.now();
      store.setMaintenance({ since: at, by: by(req) });
      d.setLocating(false, by(req));
      const names = store.switchOffAutomation(by(req), at);
      try {
        d.commands.submit({ cmdId: Commands.newId(), type: "STOP_ALL" }, { source: "MANUAL", issuedBy: by(req) });
        isStopSent = true;
      } catch (e) {
        if (!(e instanceof AppError && e.code === "NODE_OFFLINE")) throw e;
      }
      const detail = `${names.length ? `switched off: ${names.join(", ")}` : "no Rule or Schedule was on"}; ${isStopSent ? "Stop All sent" : "greenhouse away, its devices end with their Lease"}`;
      store.insertAudit({ at, username: by(req), action: "MAINTENANCE_ON", result: "OK", detail, ip: req.ip });
    }
    if (!isOn && was) {
      store.setMaintenance(null);
      store.insertAudit({ at: clock.now(), username: by(req), action: "MAINTENANCE_OFF", result: "OK", detail: null, ip: req.ip });
    }
    d.onRulesChanged();
    return { maintenance: d.state().maintenance, isStopSent };
  });
  app.put("/api/locate", operator, async (req) => {
    const { isOn } = z.strictObject({ isOn: z.boolean() }).parse(req.body);
    d.setLocating(isOn, by(req));
    store.insertAudit({ at: clock.now(), username: by(req), action: "LOCATE", result: "OK", detail: isOn ? "on" : "off", ip: req.ip });
    return { isOn };
  });
  app.put("/api/actuators/:id/mode", operator, async (req) => {
    const { id } = z.object({ id: actuatorIdSchema }).parse(req.params);
    z.strictObject({ mode: z.literal("AUTO") }).parse(req.body);
    link.setAuto(id);
    d.onRulesChanged();
    return { mode: "AUTO", holdOffUntil: null };
  });

  // ---- Readings ----
  const range = (query: unknown, maxDays: number) => {
    const q = rangeQuery.parse(query);
    const to = q.to ? Date.parse(q.to) : clock.now();
    const from = q.from ? Date.parse(q.from) : to - 3600_000;
    if (from >= to) throw new AppError(422, "VALIDATION_ERROR", "from must be before to", { field: "from" });
    if (to - from > maxDays * DAY_MS) throw new AppError(422, "RANGE_TOO_LARGE", "ask for a shorter time range", { maxDays });
    return { from, to };
  };
  app.get("/api/readings", viewer, async (req) => {
    const { resolution } = z.object({ resolution: z.enum(["RAW", "MINUTE"]).default("RAW") }).parse(req.query);
    const { from, to } = range(req.query, resolution === "RAW" ? 1 : 31);
    const rows = resolution === "RAW" ? store.readings(link.nodeId, from, to) : store.readingsByMinute(link.nodeId, from, to);
    const settings = store.settings();
    return { data: rows.map((r) => toPoint(r, settings)) };
  });
  app.get("/api/readings/export", viewer, async (req, reply) => {
    const { from, to } = range(req.query, 366);
    const name = `so-do-${iso(from).slice(0, 10)}-${iso(to).slice(0, 10)}.csv`;
    return reply.type("text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${name}"`).send(Readable.from(csv(from, to)));
  });
  function* csv(from: number, to: number) {
    const s = store.settings();
    yield "measured_at,received_at,node_id,boot_id,seq,temperature_raw_c,temperature_filtered_c,temperature_calibrated_c,temperature_quality,temperature_reason," +
      "humidity_raw_rh,humidity_filtered_rh,humidity_calibrated_rh,humidity_quality,humidity_reason,is_replay,is_simulated\n";
    const metric = (m: StoredMetric, offset: number) => [m.raw, m.filtered?.toFixed(2), m.filtered === null ? null : (m.filtered + offset).toFixed(2), m.quality, m.reason];
    let after = { at: from - 1, id: 0 };
    for (;;) {
      const rows = store.readingsAfter(link.nodeId, from, to, after, 1000);
      if (rows.length === 0) return;
      yield rows.map(({ reading: r }) => [
        iso(r.measuredAt), iso(r.receivedAt), r.nodeId, r.bootId, r.seq, ...metric(r.temperature, s.temperatureOffset), ...metric(r.humidity, s.humidityOffset), r.isReplay, r.isSimulated,
      ].map(csvCell).join(",") + "\n").join("");
      const last = rows.at(-1)!;
      after = { at: last.reading.measuredAt, id: last.id };
    }
  }

  // ---- Rules ----
  // Checked only when the targets are being set, so a Rule can still be switched off after an admin raised the minimum.
  // A pump Burst may not run longer than the Run Limit nor rest less than the Cooldown, for an operator and an admin alike
  // (decided 2026-12-20; before, the server quietly shortened and spaced them). Also checked only when those fields are set.
  const checkPumpLimits = (rule: { targets: readonly Target[]; burstS?: number | undefined; restS?: number | undefined }, changed: object) => {
    const pump = rule.targets.find((t) => t.actuator === "pump");
    if (!pump) return;
    if ("targets" in changed && pump.power < link.pumpMinPower) {
      throw new AppError(422, "VALIDATION_ERROR", "power is outside the pump limits", { field: "power", min: link.pumpMinPower });
    }
    const node = link.settings;
    const setsBurst = ("burstS" in changed && rule.burstS !== undefined) || ("restS" in changed && rule.restS !== undefined);
    // The limits come with the Node's telemetry; until it has reported since the server started, a Burst cannot be checked.
    if (!node) {
      if (setsBurst) throw new AppError(409, "NODE_SETTINGS_UNKNOWN", "the node's run limit and cooldown are not known yet");
      return;
    }
    if ("burstS" in changed && rule.burstS !== undefined && rule.burstS > node.runLimitS) {
      throw new AppError(422, "VALIDATION_ERROR", "a burst may not run longer than the run limit", { field: "burstS", max: node.runLimitS });
    }
    if ("restS" in changed && rule.restS !== undefined && rule.restS < node.cooldownS) {
      throw new AppError(422, "VALIDATION_ERROR", "a rest may not be shorter than the cooldown", { field: "restS", min: node.cooldownS });
    }
  };
  const saveRule = (id: number | null, input: z.infer<typeof thresholdRuleInputSchema>, changed: object, req: FastifyRequest) => {
    checkPumpLimits(input, changed);
    const saved = store.saveThresholdRule(id, input, by(req), clock.now());
    if (!saved) throw new AppError(409, "RULE_EXISTS", "this actuator already has a threshold rule");
    d.onRulesChanged();
    return saved;
  };
  app.get("/api/rules", viewer, async () => ({ data: store.thresholdRules() }));
  app.post("/api/rules", operator, async (req, reply) => {
    const input = thresholdRuleInputSchema.parse(req.body);
    return reply.code(201).send(saveRule(null, input, input, req));
  });
  app.patch("/api/rules/:id", operator, async (req) => {
    const { id } = idParam.parse(req.params);
    const patch = thresholdRulePatchSchema.parse(req.body);
    const old = store.thresholdRule(id);
    if (!old) throw notFound("rule");
    const { id: _, pausedReason, updatedAt, updatedBy, ...current } = old;
    return saveRule(id, thresholdRuleInputSchema.parse({ ...current, ...patch }), patch, req);
  });
  app.delete("/api/rules/:id", operator, async (req, reply) => {
    if (!store.deleteThresholdRule(idParam.parse(req.params).id)) throw notFound("rule");
    d.onRulesChanged();
    return reply.code(204).send();
  });

  app.get("/api/schedules", viewer, async () => ({ data: store.schedules() }));
  app.post("/api/schedules", operator, async (req, reply) => {
    const input = scheduleInputSchema.parse(req.body);
    checkPumpLimits(input, input);
    const saved = store.saveSchedule(null, input, by(req), clock.now());
    d.onRulesChanged();
    return reply.code(201).send(saved);
  });
  app.patch("/api/schedules/:id", operator, async (req) => {
    const { id } = idParam.parse(req.params);
    const patch = schedulePatchSchema.parse(req.body);
    const old = store.schedule(id);
    if (!old) throw notFound("schedule");
    const { id: _, pausedReason, updatedAt, updatedBy, ...current } = old;
    const input = scheduleInputSchema.parse({ ...current, ...patch });
    checkPumpLimits(input, patch);
    const saved = store.saveSchedule(id, input, by(req), clock.now());
    d.onRulesChanged();
    return saved;
  });
  app.delete("/api/schedules/:id", operator, async (req, reply) => {
    if (!store.deleteSchedule(idParam.parse(req.params).id)) throw notFound("schedule");
    d.onRulesChanged();
    return reply.code(204).send();
  });

  // ---- Logs ----
  app.get("/api/decisions", admin, async (req) => { const q = pageQuery.parse(req.query); return store.decisions(q.page, q.pageSize); });
  app.get("/api/events", admin, async (req) => {
    const q = pageQuery.extend({ level: z.enum(["INFO", "WARN", "ERROR"]).optional() }).parse(req.query);
    return store.events(link.nodeId, q.level ?? null, q.page, q.pageSize);
  });
  app.get("/api/rejected-messages", admin, async (req) => { const q = pageQuery.parse(req.query); return store.rejected(q.page, q.pageSize); });
  app.get("/api/audit", admin, async (req) => { const q = pageQuery.parse(req.query); return store.audit(q.page, q.pageSize); });

  // ---- Settings and accounts ----
  app.get("/api/settings", viewer, async () => store.settings());
  app.patch("/api/settings", admin, async (req) => {
    const next = serverSettingsSchema.parse({ ...store.settings(), ...serverSettingsPatchSchema.parse(req.body) });
    store.saveSettings(next);
    d.onRulesChanged();
    return next;
  });

  const nameParam = z.object({ username: z.string().max(64) });
  app.get("/api/users", admin, async () => ({ data: store.users() }));
  app.post("/api/users", admin, async (req, reply) => {
    const u = userInputSchema.parse(req.body);
    if (!store.insertUser(u.username, u.role, await hashPassword(u.password), clock.now())) throw new AppError(409, "USER_EXISTS", "this username is taken");
    return reply.code(201).send({ username: u.username, role: u.role });
  });
  const guardLastAdmin = (username: string) => {
    if (store.users().filter((u) => u.role === "ADMIN" && u.username !== username).length === 0) throw new AppError(409, "LAST_ADMIN", "there must be at least one admin");
  };
  app.patch("/api/users/:username", admin, async (req) => {
    const { username } = nameParam.parse(req.params);
    const { role, password } = userPatchSchema.parse(req.body);
    const passwordHash = password === undefined ? undefined : await hashPassword(password);
    // No await below this line: nothing can change between the check and the write.
    if (!store.userWithHash(username)) throw notFound("user");
    if (role && role !== "ADMIN") guardLastAdmin(username);
    store.updateUser(username, { role, passwordHash });
    if (passwordHash) store.deleteSessionsOf(username);
    return store.users().find((u) => u.username === username);
  });
  app.delete("/api/users/:username", admin, async (req, reply) => {
    const { username } = nameParam.parse(req.params);
    if (!store.userWithHash(username)) throw notFound("user");
    guardLastAdmin(username);
    store.deleteUser(username);
    return reply.code(204).send();
  });

  // ---- Live ----
  const sockets = new Map<WebSocket, string>();
  app.get("/api/live", { ...viewer, websocket: true }, (socket, req) => {
    if (sockets.size >= MAX_SOCKETS) return socket.close(1013, "too many clients");
    sockets.set(socket, req.cookies[COOKIE]!);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.terminate());
    socket.send(JSON.stringify({ type: "STATE", data: d.state() } satisfies LiveMessage));
  });
  const broadcast = (m: LiveMessage) => {
    const text = JSON.stringify(m);
    for (const s of sockets.keys()) {
      if (s.bufferedAmount > 1_000_000) s.terminate(); // a client that stopped reading
      else if (s.readyState === s.OPEN) s.send(text);
    }
  };
  /** Closes the connection of anyone who logged out, expired or was deleted. */
  const dropOldSessions = () => {
    for (const [s, token] of sockets) if (!auth.userFor(token)) s.close(4401, "session ended");
    for (const [res, hash] of streams) if (!store.watchTokenUser(hash, clock.now())) res.end();
  };

  // ---- Phone notifications (the Android app's Watch Service) ----
  const watch = { config: { role: "WATCH" as const } };
  const streams = new Map<ServerResponse, string>();
  app.post("/api/watch-tokens", viewer, async (req, reply) => {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = clock.now() + WATCH_MS;
    store.insertWatchToken(hashToken(token), by(req), clock.now(), expiresAt);
    return reply.code(201).send({ token, expiresAt: iso(expiresAt) });
  });
  app.delete("/api/watch-tokens/current", watch, async (req, reply) => {
    store.deleteWatchToken(hashToken(bearer(req)!));
    return reply.code(204).send();
  });
  app.get("/api/watch/alerts", watch, async (req) => {
    const { after } = z.object({ after: z.coerce.number().int().min(0).default(0) }).parse(req.query);
    return { data: store.alertLogAfter(after, 50), lastId: store.lastAlertLogId() };
  });
  app.get("/api/watch/stream", watch, (req, reply) => {
    if (streams.size >= MAX_STREAMS) throw new AppError(503, "TOO_MANY_CLIENTS", "too many phones are watching");
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.write(": hello\n\n");
    streams.set(res, hashToken(bearer(req)!));
    const stopPing = clock.every(PING_MS, () => res.write(": ping\n\n"));
    res.on("close", () => { stopPing(); streams.delete(res); });
  });
  const pushAlert = (a: AlertLogEntry) => {
    const text = `id: ${a.id}\nevent: alert\ndata: ${JSON.stringify(a)}\n\n`;
    for (const res of streams.keys()) {
      if (res.writableLength > 1_000_000) res.destroy();
      else res.write(text);
    }
  };

  // ---- The web app itself ----
  if (d.webRoot && existsSync(d.webRoot)) {
    await app.register(fastifyStatic, {
      root: d.webRoot, cacheControl: false,
      setHeaders: (reply, path) => { reply.header("cache-control", path.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache"); },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === "GET" && !req.url.startsWith("/api") && !req.url.startsWith("/assets/")) return reply.sendFile("index.html");
      throw notFound("page");
    });
  } else app.setNotFoundHandler(() => { throw notFound("page"); });

  return { app, broadcast, dropOldSessions, pushAlert };
}
