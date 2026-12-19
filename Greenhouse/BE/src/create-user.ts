// npm run user:create   creates an account, or sets a new password and role for an existing one.
// The password is typed here by its owner and never appears on screen, in arguments or in logs.
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { ROLES, userInputSchema, type Role } from "@greenhouse/contract";
import { hashPassword } from "./auth.ts";
import { Store } from "./store.ts";

let isHidden = false;
const output = new Writable({ write(chunk, _enc, done) { if (!isHidden) process.stdout.write(chunk); done(); } });
const rl = createInterface({ input: process.stdin, output, terminal: true });
async function askHidden(question: string) {
  process.stdout.write(question);
  isHidden = true;
  const answer = await rl.question("");
  isHidden = false;
  process.stdout.write("\n");
  return answer;
}

const dbPath = process.env.DB_PATH ?? resolve(import.meta.dirname, "../../DB/data/greenhouse.db");
mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
const store = new Store(dbPath);

const username = (await rl.question("Tên đăng nhập (chữ thường, số, . _ -): ")).trim();
const role = ((await rl.question(`Vai trò ${ROLES.join(" / ")} [ADMIN]: `)).trim().toUpperCase() || "ADMIN") as Role;
const password = await askHidden("Mật khẩu (ít nhất 8 ký tự, không hiện khi gõ): ");
const again = await askHidden("Gõ lại mật khẩu: ");
rl.close();

const parsed = userInputSchema.safeParse({ username, role, password });
if (!parsed.success || password !== again) {
  console.error(password !== again ? "Hai lần gõ mật khẩu không giống nhau." : `Chưa hợp lệ: ${parsed.error!.issues.map((i) => i.path.join(".")).join(", ")}`);
  process.exit(1);
}
const passwordHash = await hashPassword(password);
const isNew = store.insertUser(username, role, passwordHash, Date.now());
if (!isNew) { store.updateUser(username, { role, passwordHash }); store.deleteSessionsOf(username); }
store.insertAudit({ at: Date.now(), username, action: isNew ? "CLI user created" : "CLI user changed", result: "OK", detail: JSON.stringify({ role }) });
store.close();
console.log(isNew ? `Đã tạo tài khoản ${username} (${role}).` : `Đã đặt lại mật khẩu và vai trò cho ${username} (${role}).`);
