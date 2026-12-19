import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { Store } from "../src/store.ts";
import { ORIGIN, start } from "./fakes.ts";

let g: Awaited<ReturnType<typeof start>>;
beforeEach(async () => { g = await start(); g.node.online(); g.node.telemetry(); });

const pumpOn = (cmdId: string = randomUUID(), power = 60) => ({ cmdId, type: "SET_ACTUATOR", actuator: "pump", power });
const send = (body: object, who = "van-hanh") => g.call(who, "POST", "/api/commands", body);
const outcome = async (id: string) => (await g.call("xem", "GET", `/api/commands/${id}`)).body.outcome;
const state = async () => (await g.call("xem", "GET", "/api/state")).body;

describe("command life cycle", () => {
  it("goes PENDING → CONFIRMED and is marked MANUAL by the server", async () => {
    const body = pumpOn();
    const r = await send(body);
    expect([r.status, r.body.outcome]).toEqual([202, "PENDING"]);
    const [cmd] = g.commands();
    expect(cmd).toMatchObject({ v: 1, cmdId: body.cmdId, source: "MANUAL", expiresAt: g.clock.now() + 10_000 });
    g.node.ack(cmd!);
    expect(await outcome(body.cmdId)).toBe("CONFIRMED");
    expect((await state()).modes.pump).toEqual({ mode: "MANUAL", holdOffUntil: null });
  });
  it("becomes EXPIRED after 5 s and LATE_CONFIRMED when the answer still comes; it is sent only once", async () => {
    const body = pumpOn();
    await send(body);
    g.clock.advance(4_999); expect(await outcome(body.cmdId)).toBe("PENDING");
    g.clock.advance(1_001); expect(await outcome(body.cmdId)).toBe("EXPIRED");
    g.clock.advance(60_000); expect(g.commands()).toHaveLength(1);
    g.node.ack(g.commands()[0]!);
    expect(await outcome(body.cmdId)).toBe("LATE_CONFIRMED");
  });
  it("keeps the reason and the waiting time of a rejection, and leaves the mode alone", async () => {
    const body = pumpOn();
    await send(body);
    g.node.ack(g.commands()[0]!, "REJECTED", "COOLDOWN", { remainingMs: 7200 });
    expect((await g.call("xem", "GET", `/api/commands/${body.cmdId}`)).body).toMatchObject({ outcome: "REJECTED", reason: "COOLDOWN", remainingMs: 7200 });
    expect((await state()).modes.pump.mode).toBe("AUTO");
  });
  it("is idempotent: same id and body once, same id and another body refused", async () => {
    const id = randomUUID();
    const all = await Promise.all([1, 2, 3].map(() => send(pumpOn(id))));
    expect(all.map((r) => r.status)).toEqual([202, 202, 202]);
    expect(g.commands()).toHaveLength(1);
    const other = await send(pumpOn(id, 80));
    expect([other.status, other.body.error.code]).toEqual([422, "IDEMPOTENCY_KEY_REUSED"]);
  });
  it("sends nothing while the Node or the broker is away, not even later", async () => {
    g.node.offline();
    expect((await send(pumpOn())).body.error.code).toBe("NODE_OFFLINE");
    g.node.online(); g.broker.setConnected(false);
    expect((await send(pumpOn())).status).toBe(409);
    g.broker.setConnected(true); g.clock.advance(30_000);
    expect(g.commands()).toHaveLength(0);
  });
  it("refuses a pump power below 60 %", async () => {
    expect((await send(pumpOn(undefined, 40))).body.error).toMatchObject({ code: "VALIDATION_ERROR", details: { min: 60 } });
  });
  it("logs an ack for a command it never sent, but not a second ack", async () => {
    await send(pumpOn()); const cmd = g.commands()[0]!;
    g.node.ack(cmd); g.node.ack(cmd, "DUPLICATE"); g.node.ack({ ...cmd, cmdId: randomUUID() });
    expect((await g.call("quan-tri", "GET", "/api/rejected-messages")).body.pagination.totalItems).toBe(1);
  });
});

describe("modes", () => {
  it("holds automation off for 10 minutes after a manual off, then returns to AUTO", async () => {
    await send(pumpOn()); g.node.ack(g.commands()[0]!);
    await send(pumpOn(undefined, 0)); g.node.ack(g.commands()[1]!);
    expect((await state()).modes.pump).toEqual({ mode: "MANUAL", holdOffUntil: new Date(g.clock.now() + 600_000).toISOString() });
    g.clock.advance(599_000); expect((await state()).modes.pump.mode).toBe("MANUAL");
    g.clock.advance(2_000); expect((await state()).modes.pump.mode).toBe("AUTO");
  });
  it("starts the hold-off when a manual pump run ends on its own, and STOP_ALL does it for every actuator", async () => {
    await send(pumpOn()); g.node.ack(g.commands()[0]!);
    g.node.actuators = { ...g.node.actuators, pump: { ...g.node.actuators.pump, isOn: false, power: 0, state: "STOPPED" } };
    g.node.telemetry();
    expect((await state()).modes.pump.holdOffUntil).not.toBeNull();
    await g.call("van-hanh", "PUT", "/api/actuators/pump/mode", { mode: "AUTO" });
    expect((await state()).modes.pump.mode).toBe("AUTO");
    await send({ cmdId: randomUUID(), type: "STOP_ALL" }); g.node.ack(g.commands().at(-1)!);
    const s = await state();
    expect([s.modes.pump.mode, s.modes.ceilingLight.mode]).toEqual(["MANUAL", "MANUAL"]);
  });
});

const rule = { name: "Phun sương", isEnabled: true, targets: [{ actuator: "pump", power: 70 }], metric: "HUMIDITY", onWhen: "BELOW", onAt: 60, offAt: 65 };
const decisions = async () => (await g.call("xem", "GET", "/api/decisions")).body.data as { outcome: string; reason: string; cmdId: string | null; inputs: Record<string, unknown> }[];

describe("rules on the running server", () => {
  it("switches the pump on and off and writes reading, condition and command in the log", async () => {
    g.node.humidity = 55; for (let i = 0; i < 6; i++) g.node.telemetry();
    expect((await g.call("van-hanh", "POST", "/api/rules", rule)).status).toBe(201);
    const on = g.commands()[0]!;
    expect(on).toMatchObject({ actuator: "pump", power: 70, source: "RULE", leaseS: 30 });
    g.node.ack(on);
    expect((await state()).modes.pump.mode).toBe("AUTO");
    for (let i = 0; i < 3; i++) { g.clock.advance(5_000); g.node.telemetry(); }
    expect(g.commands()[1]).toMatchObject({ actuator: "pump", power: 0 });
    const log = await decisions();
    expect(log.map((d) => d.reason)).toEqual(["BURST_END", "BELOW_ON_LIMIT", "NOTHING_ACTIVE"].slice(0, log.length));
    expect(log[1]).toMatchObject({ outcome: "ON", cmdId: on.cmdId, inputs: { value: 55, onAt: 60, offAt: 65, isFresh: true } });
  });
  it("tells the web which Rule is running a device, and forgets it when the Rule lets go", async () => {
    expect((await state()).running).toEqual([]);
    g.node.humidity = 55; for (let i = 0; i < 6; i++) g.node.telemetry();
    const id = (await g.call("van-hanh", "POST", "/api/rules", rule)).body.id;
    expect((await state()).running).toEqual([{ kind: "RULE", id, name: rule.name, actuators: ["pump"] }]);
    g.node.ack(g.commands()[0]!);
    g.node.humidity = 70; for (let i = 0; i < 12; i++) { g.clock.advance(5_000); g.node.telemetry(); }
    expect((await state()).running).toEqual([]);
  });
  it("logs a refusal once per reason and retries after 30 s at the earliest", async () => {
    g.node.humidity = 55; for (let i = 0; i < 6; i++) g.node.telemetry();
    await g.call("van-hanh", "POST", "/api/rules", rule);
    for (let t = 0; t < 90; t++) {
      const last = g.commands().at(-1)!;
      if (await outcome(last.cmdId) === "PENDING") g.node.ack(last, "REJECTED", "SENSOR_INVALID");
      g.clock.advance(1_000); if (t % 5 === 0) g.node.telemetry();
    }
    expect(g.commands().length).toBeLessThanOrEqual(4);
    expect((await decisions()).filter((d) => d.outcome === "BLOCKED")).toHaveLength(1);
  });
  it("gives the actuator to a person, whatever the rule wants", async () => {
    await send(pumpOn(undefined, 60)); g.node.ack(g.commands()[0]!);
    g.node.humidity = 50; await g.call("van-hanh", "POST", "/api/rules", rule);
    for (let i = 0; i < 6; i++) { g.clock.advance(5_000); g.node.telemetry(); }
    expect(g.commands()).toHaveLength(1);
  });
  it("does not act on a replay", async () => {
    await g.call("van-hanh", "POST", "/api/rules", rule);
    for (let i = 100; i < 110; i++) g.node.replay(i, 20_000, 70 - (i - 99) * 2);
    g.clock.advance(3_000);
    expect(g.commands()).toHaveLength(0);
  });
  it("pauses a rule without effect, shows the alert, and resumes it on request", async () => {
    g.node.humidity = 55; for (let i = 0; i < 6; i++) g.node.telemetry();
    const { body } = await g.call("van-hanh", "POST", "/api/rules", { ...rule, restS: 20 });
    for (let t = 0; t < 130; t++) {
      for (const c of g.commands()) if (await outcome(c.cmdId) === "PENDING") g.node.ack(c);
      g.clock.advance(1_000); if (t % 5 === 4) g.node.telemetry();
    }
    expect((await g.call("xem", "GET", "/api/rules")).body.data[0]).toMatchObject({ isEnabled: false, pausedReason: "NO_EFFECT" });
    expect((await state()).alerts).toContainEqual({ code: "RULE_NO_EFFECT", ruleId: body.id, ruleName: "Phun sương" });
    const resumed = await g.call("van-hanh", "PATCH", `/api/rules/${body.id}`, { isEnabled: true });
    expect(resumed.body).toMatchObject({ isEnabled: true, pausedReason: null });
  });
  it("allows one threshold rule per actuator and checks the two limits and the pump's minimum on edits too", async () => {
    const { body } = await g.call("van-hanh", "POST", "/api/rules", rule);
    expect((await g.call("van-hanh", "POST", "/api/rules", rule)).status).toBe(409);
    const both = { ...rule, name: "Cả hai", targets: [{ actuator: "ceilingLight", power: 50 }, { actuator: "pump", power: 70 }] };
    expect((await g.call("van-hanh", "POST", "/api/rules", both)).status).toBe(409);
    expect((await g.call("van-hanh", "PATCH", `/api/rules/${body.id}`, { onAt: 64 })).status).toBe(422);
    const weak = await g.call("van-hanh", "PATCH", `/api/rules/${body.id}`, { targets: [{ actuator: "pump", power: 50 }] });
    expect(weak.body.error.details).toMatchObject({ field: "power", min: 60 });
    // Bursts are free from 1 s up: the Rules cap a run at the Run Limit and rest it past the Cooldown themselves.
    expect((await g.call("van-hanh", "PATCH", `/api/rules/${body.id}`, { burstS: 120, restS: 1 })).status).toBe(200);
    expect((await g.call("van-hanh", "POST", "/api/rules", { ...rule, name: "Đèn", targets: [{ actuator: "ceilingLight", power: 50 }] })).status).toBe(201);
  });
  it("switches both devices from one rule, quietly when asked, and keeps that choice through an edit", async () => {
    g.node.humidity = 55; for (let i = 0; i < 6; i++) g.node.telemetry();
    const both = { ...rule, chime: false, targets: [{ actuator: "ceilingLight", power: 50 }, { actuator: "pump", power: 70 }] };
    const { status, body } = await g.call("van-hanh", "POST", "/api/rules", both);
    expect(status).toBe(201);
    expect(body.targets).toEqual([{ actuator: "pump", power: 70 }, { actuator: "ceilingLight", power: 50 }]);
    expect(g.commands().map((c) => (c.type === "SET_ACTUATOR" ? [c.actuator, c.power, c.quiet] : c.type))).toEqual([["pump", 70, true], ["ceilingLight", 50, true]]);
    expect((await g.call("van-hanh", "PATCH", `/api/rules/${body.id}`, { onAt: 58 })).body).toMatchObject({ chime: false, onAt: 58 });
    expect((await g.call("van-hanh", "POST", "/api/schedules", { name: "Mặc định", isEnabled: true, targets: [{ actuator: "pump", power: 60 }], days: ["MON"], start: "04:00", end: "05:00" })).body.chime).toBe(true);
  });
});

describe("readings", () => {
  it("refuses a broken message without stopping, and tells an admin why", async () => {
    const T = "greenhouse/farmhouse-01/telemetry";
    g.broker.deliver(T, "{not json"); g.broker.deliver(T, { v: 1, bootId: "b", seq: 5 }); g.broker.deliver(T, "null");
    g.node.telemetry();
    const r = (await g.call("quan-tri", "GET", "/api/rejected-messages")).body.data;
    expect(r).toHaveLength(3);
    expect(r.map((x: { reason: string }) => x.reason).join()).toContain("not JSON");
    expect((await state()).reading.humidity.raw).toBe(70);
  });
  it("measures the time from ageMs, keeps the live reading after replays and stores no duplicate", async () => {
    g.node.replay(50, 40_000, 66); g.node.replay(50, 41_000, 66);
    const { body } = await g.call("xem", "GET", "/api/readings");
    expect(body.data).toHaveLength(2);
    expect(body.data[0]).toMatchObject({ measuredAt: new Date(g.clock.now() - 40_000).toISOString(), isReplay: true });
    expect((await state()).reading.humidity.raw).toBe(70);
  });
  it("counts down what the Node said is left, so a page opened later is right too", async () => {
    g.node.actuators = { ...g.node.actuators, pump: { ...g.node.actuators.pump, cooldownRemainingMs: 10_000 } };
    g.node.telemetry();
    g.clock.advance(4_000);
    expect((await state()).actuators.pump.cooldownRemainingMs).toBe(6_000);
    g.clock.advance(20_000);
    expect((await state()).actuators.pump.cooldownRemainingMs).toBe(0);
  });
  it("turns stale after 30 s without saying the Node is offline", async () => {
    g.clock.advance(31_000);
    const s = await state();
    expect([s.isStale, s.node.isOnline]).toEqual([true, true]);
    expect(s.alerts).toEqual([{ code: "DATA_STALE" }]);
  });
  it("waits three report periods when the Node reports slowly", async () => {
    g.node.telemetry({ reportPeriodS: 60 });
    g.clock.advance(170_000); expect((await state()).isStale).toBe(false);
    g.clock.advance(20_000); expect((await state()).isStale).toBe(true);
  });
  it("never shows a replay as the live reading, even a newer one", async () => {
    g.clock.advance(10_000); g.node.replay(60, 2_000, 66);
    expect((await state()).reading.humidity.raw).toBe(70);
  });
  it("applies the calibration offset without touching raw values", async () => {
    await g.call("quan-tri", "PATCH", "/api/settings", { humidityOffset: -3 });
    expect((await state()).reading.humidity).toMatchObject({ raw: 70, filtered: 70, calibrated: 67 });
  });
  it("exports CSV with one line per reading", async () => {
    g.clock.advance(5000); g.node.telemetry();
    const r = await g.call("xem", "GET", "/api/readings/export");
    expect(r.headers["content-type"]).toContain("text/csv");
    expect(r.body.trim().split("\n")).toHaveLength(3);
  });
});

describe("who may do what", () => {
  const cases: [string, "GET" | "POST" | "PATCH" | "PUT" | "DELETE", string, object | undefined, number, number, number, number][] = [
    // who:                                                                      nobody viewer operator admin
    ["read state", "GET", "/api/state", undefined, 401, 200, 200, 200],
    ["send a command", "POST", "/api/commands", { type: "LOCATE" }, 401, 403, 202, 202],
    ["chimes", "POST", "/api/commands", { type: "SET_CONFIG", chimesEnabled: false }, 401, 403, 202, 202],
    ["run limit", "POST", "/api/commands", { type: "SET_CONFIG", chimesEnabled: false, runLimitS: 20 }, 401, 403, 403, 202],
    ["write a rule", "POST", "/api/rules", rule, 401, 403, 201, 409],
    ["mode", "PUT", "/api/actuators/pump/mode", { mode: "AUTO" }, 401, 403, 200, 200],
    ["settings", "PATCH", "/api/settings", { holdOffMinutes: 5 }, 401, 403, 403, 200],
    ["audit", "GET", "/api/audit", undefined, 401, 403, 403, 200],
    ["rejected messages", "GET", "/api/rejected-messages", undefined, 401, 403, 403, 200],
    ["users", "GET", "/api/users", undefined, 401, 403, 403, 200],
  ];
  it.each(cases)("%s", async (_name, method, url, body, ...want) => {
    const got = [];
    for (const who of [null, "xem", "van-hanh", "quan-tri"]) {
      got.push((await g.call(who, method, url, body && (url === "/api/commands" ? { cmdId: randomUUID(), ...body } : body))).status);
    }
    expect(got).toEqual(want);
  });
  it("refuses changes and live connections from another site", async () => {
    const evil = { origin: "https://evil.example" };
    const r = await g.call("van-hanh", "POST", "/api/commands", pumpOn(), evil);
    expect([r.status, r.body.error.code]).toEqual([403, "BAD_ORIGIN"]);
    await expect(g.app.http.injectWS("/api/live", { headers: { ...ORIGIN, ...evil, cookie: g.cookies["xem"]! } })).rejects.toThrow(/403/);
    await expect(g.app.http.injectWS("/api/live", { headers: ORIGIN })).rejects.toThrow(/401/);
  });
  it("records changes and refusals, never passwords", async () => {
    await g.call("xem", "POST", "/api/commands", pumpOn());
    await g.login("quan-tri", "sai-mat-khau");
    await g.call("quan-tri", "POST", "/api/users", { username: "moi", password: "rat-bi-mat-123", role: "VIEWER" });
    const text = JSON.stringify((await g.call("quan-tri", "GET", "/api/audit")).body.data);
    expect(text).toContain("DENIED"); expect(text).toContain("moi");
    expect(text).not.toContain("rat-bi-mat"); expect(text).not.toContain("sai-mat-khau");
  });
});

describe("accounts", () => {
  it("locks an address for 60 s after 5 wrong passwords, without locking others out", async () => {
    for (let i = 0; i < 5; i++) expect((await g.login("quan-tri", "sai", "10.0.0.66")).statusCode).toBe(401);
    expect((await g.login("quan-tri", undefined, "10.0.0.66")).statusCode).toBe(429);
    expect((await g.login("quan-tri", undefined, "10.0.0.7")).statusCode).toBe(201);
    g.clock.advance(61_000);
    expect((await g.login("quan-tri", undefined, "10.0.0.66")).statusCode).toBe(201);
  });
  it("behind the tunnel on this Mac, tells visitors apart by the address the tunnel forwards, and nobody else can fake it", async () => {
    const via = (remoteAddress: string, forwarded: string, password = "sai") => g.app.http.inject({
      method: "POST", url: "/api/sessions", headers: { ...ORIGIN, "x-forwarded-for": forwarded }, payload: { username: "quan-tri", password }, remoteAddress,
    });
    // The tunnel connects from 127.0.0.1 and appends the visitor's address; a visitor's own fake entry comes before it.
    for (let i = 0; i < 5; i++) expect((await via("127.0.0.1", `1.1.1.1, 203.0.113.9`)).statusCode).toBe(401);
    expect((await via("127.0.0.1", "203.0.113.9", "mat-khau-thu")).statusCode).toBe(429);
    expect((await via("127.0.0.1", "198.51.100.4", "mat-khau-thu")).statusCode).toBe(201);
    // A machine on the network that connects directly cannot pick another address with the header.
    for (let i = 0; i < 5; i++) expect((await via("10.0.0.66", `198.51.100.${i}`)).statusCode).toBe(401);
    expect((await via("10.0.0.66", "198.51.100.200", "mat-khau-thu")).statusCode).toBe(429);
    const ips = (await g.call("quan-tri", "GET", "/api/audit?pageSize=200")).body.data.map((e: { ip: string | null }) => e.ip);
    expect(ips).toContain("203.0.113.9"); expect(ips).not.toContain("1.1.1.1");
  });
  it("does not let parallel guesses pass the lock", async () => {
    const codes = (await Promise.all(Array.from({ length: 12 }, () => g.login("quan-tri", "sai", "10.0.0.66")))).map((r) => r.statusCode);
    expect(codes.filter((c) => c === 401).length).toBeLessThanOrEqual(5);
  });
  it("ends a session on logout, after 12 hours and when the password changes", async () => {
    expect((await g.call("xem", "DELETE", "/api/sessions/current")).status).toBe(204);
    expect((await g.call("xem", "GET", "/api/me")).status).toBe(401);
    await g.call("quan-tri", "PATCH", "/api/users/van-hanh", { password: "mat-khau-moi" });
    expect((await g.call("van-hanh", "GET", "/api/me")).status).toBe(401);
    g.clock.jump(12 * 3600_000 + 1);
    expect((await g.call("quan-tri", "GET", "/api/me")).status).toBe(401);
  });
  it("sets a cookie scripts cannot read", async () => {
    const c = (await g.login("xem")).headers["set-cookie"]!.toString();
    for (const part of ["__Host-session=", "HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) expect(c).toContain(part);
  });
  it("always keeps one admin", async () => {
    expect((await g.call("quan-tri", "DELETE", "/api/users/quan-tri")).body.error.code).toBe("LAST_ADMIN");
    expect((await g.call("quan-tri", "PATCH", "/api/users/quan-tri", { role: "VIEWER" })).status).toBe(409);
  });
});

describe("live connection", () => {
  it("pushes the state, then every step of a command, and closes when the session ends", async () => {
    const got: { type: string; data: { outcome?: string } }[] = [];
    const ws = await g.app.http.injectWS("/api/live", { headers: { ...ORIGIN, cookie: g.cookies["xem"]! } }, { onInit: (s) => s.on("message", (m: Buffer) => got.push(JSON.parse(m.toString()))) });
    const closed = new Promise<number>((r) => ws.on("close", r));
    await send(pumpOn()); g.node.ack(g.commands()[0]!);
    await expect.poll(() => got.filter((m) => m.type === "COMMAND").map((m) => m.data.outcome)).toEqual(["PENDING", "CONFIRMED"]);
    expect(got[0]!.type).toBe("STATE");
    await g.call("xem", "DELETE", "/api/sessions/current");
    g.clock.advance(1000);
    expect(await closed).toBe(4401);
  });
});

it("loses nothing over a restart, and logs the schedule it missed instead of making it up", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "gh-")), "a.db");
  const a = await start(new Store(path));
  a.node.online();
  for (let i = 0; i < 20; i++) { a.node.telemetry(); a.clock.advance(5_000); }
  await a.call("van-hanh", "POST", "/api/schedules", { name: "Đèn sáng", isEnabled: true, targets: [{ actuator: "ceilingLight", power: 80 }], days: ["MON"], start: "04:00", end: "05:00" });
  const before = a.store.readings("farmhouse-01", 0, a.clock.now());
  await a.app.close(); a.store.close();
  a.clock.jump(3 * 3600_000);
  const b = await start(new Store(path), a.clock);
  expect(b.store.readings("farmhouse-01", 0, b.clock.now())).toEqual(before);
  b.node.online(); b.clock.advance(2_000);
  const log = (await b.call("xem", "GET", "/api/decisions")).body.data;
  expect(log.filter((d: { outcome: string }) => d.outcome === "MISSED")).toHaveLength(1);
  expect(b.commands()).toHaveLength(0);
});
