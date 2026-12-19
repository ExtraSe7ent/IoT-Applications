// npm run db:verify -- backup.db [T0 T1]   opens a backup on its own (the live database is only read) and compares
// keys and values of the readings in a fixed time range with the live database (TH05, TH09).
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const [file, t0, t1] = process.argv.slice(2);
if (!file) { console.error("usage: npm run db:verify -- <backup.db> [T0 ISO] [T1 ISO]"); process.exit(2); }
const live = process.env.DB_PATH ?? resolve(import.meta.dirname, "../data/greenhouse.db");
const restored = new DatabaseSync(resolve(file), { readOnly: true });
const integrity = restored.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
const last = restored.prepare("SELECT max(id) id FROM readings").get() as { id: number | null };
const from = t0 ? Date.parse(t0) : 0;
const to = t1 ? Date.parse(t1) : Number.MAX_SAFE_INTEGER;

function digest(db: DatabaseSync) {
  const hash = createHash("sha256");
  let rows = 0;
  // Only rows that were committed when the backup was made (id <= last id in the backup).
  for (const r of db.prepare("SELECT * FROM readings WHERE id <= ? AND measured_at BETWEEN ? AND ? ORDER BY id").iterate(last.id ?? 0, from, to)) {
    hash.update(JSON.stringify(r)); rows++;
  }
  return { rows, sha256: hash.digest("hex") };
}
const a = digest(restored);
const source = new DatabaseSync(live, { readOnly: true });
const b = digest(source);
const same = integrity.integrity_check === "ok" && a.rows === b.rows && a.sha256 === b.sha256;
console.log({ integrity: integrity.integrity_check, backup: a, live: b, result: same ? "MATCH" : "DIFFERENT" });
process.exit(same ? 0 : 1);
