import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Store, type NewReading } from "../src/store.ts";

const T0 = Date.parse("2026-12-19T03:00:00Z");
const reading = (seq: number, over: Partial<NewReading> = {}): NewReading => ({
  nodeId: "farmhouse-01", bootId: "boot1", seq, measuredAt: T0 + seq * 5000, receivedAt: T0 + seq * 5000 + 100, sensorError: null,
  temperature: { raw: 24.3, quality: "GOOD", reason: null, filtered: 24.3 }, humidity: { raw: 59, quality: "GOOD", reason: null, filtered: 59.2 },
  isReplay: false, isSimulated: false, ...over,
});

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "gh-")); });
afterEach(() => rmSync(dir, { recursive: true }));

describe("persistence", () => {
  it("returns the same readings for a fixed T0–T1 after the database is closed and reopened", () => {
    const path = join(dir, "a.db");
    const before = new Store(path);
    for (let i = 1; i <= 200; i++) before.insertReading(reading(i));
    const expected = before.readings("farmhouse-01", T0, T0 + 600_000);
    before.close();
    const after = new Store(path);
    expect(expected).toHaveLength(120);
    expect(after.readings("farmhouse-01", T0, T0 + 600_000)).toEqual(expected);
    after.close();
  });

  it("makes a backup that opens on its own and matches, while the original keeps writing", () => {
    const path = join(dir, "a.db"), copy = join(dir, "copy.db"), scripts = resolve(import.meta.dirname, "../../DB/scripts");
    const env = { ...process.env, DB_PATH: path };
    const store = new Store(path);
    for (let i = 1; i <= 50; i++) store.insertReading(reading(i));
    execFileSync(process.execPath, [join(scripts, "backup.ts"), copy], { env });
    store.insertReading(reading(51));
    const out = execFileSync(process.execPath, [join(scripts, "verify.ts"), copy], { env }).toString();
    expect(out).toContain("MATCH");
    expect(out).toContain("rows: 50");
    store.close();
  });
});

describe("readings", () => {
  it("keeps the first copy of a duplicate", () => {
    const s = new Store(":memory:");
    expect(s.insertReading(reading(1))).toBe(true);
    expect(s.insertReading(reading(1, { receivedAt: T0 + 99_000 }))).toBe(false);
    expect(s.latestReading("farmhouse-01")!.receivedAt).toBe(T0 + 5100);
  });
  it("refuses to change a raw value", () => {
    const s = new Store(":memory:");
    s.insertReading(reading(1));
    expect(() => s.db.exec("UPDATE readings SET humidity_rh = 10")).toThrow(/immutable/);
  });
  it("leaves a gap, never 0, for a minute without a good value", () => {
    const s = new Store(":memory:");
    const missing = { raw: null, quality: "MISSING", reason: "SENSOR_ERROR", filtered: null } as const;
    s.insertReading(reading(1));
    s.insertReading(reading(13, { temperature: missing, humidity: missing }));
    const minutes = s.readingsByMinute("farmhouse-01", T0, T0 + 600_000);
    expect(minutes.map((m) => m.humidity.raw)).toEqual([59, null]);
    expect(minutes[1]!.humidity).toMatchObject({ quality: "MISSING", reason: "SENSOR_ERROR", filtered: null });
  });
});

it("never lets the audit log be rewritten", () => {
  const s = new Store(":memory:");
  s.insertAudit({ at: T0, username: "an", action: "LOGIN", result: "OK" });
  expect(() => s.db.exec("DELETE FROM audit_log")).toThrow(/append-only/);
});
