// npm run db:backup [-- target.db]   consistent copy, safe while the server is writing (WAL included).
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync, backup } from "node:sqlite";

const source = process.env.DB_PATH ?? resolve(import.meta.dirname, "../data/greenhouse.db");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const target = resolve(process.argv[2] ?? resolve(import.meta.dirname, `../data/backups/greenhouse-${stamp}.db`));
mkdirSync(dirname(target), { recursive: true });
const db = new DatabaseSync(source, { readOnly: true });
await backup(db, target);
db.close();
console.log(`Backup written: ${target}\nCheck it with: npm run db:verify -- "${target}"`);
