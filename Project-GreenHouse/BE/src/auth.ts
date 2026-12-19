// Passwords, sessions and the login lock.
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { ROLES, type Role } from "@greenhouse/contract";
import { AppError } from "./commands.ts";
import type { Clock } from "./seams.ts";
import type { Store } from "./store.ts";

export const SESSION_MS = 12 * 3600_000;
const LOCK_MS = 60_000;
const MAX_PARALLEL_HASHES = 4; // each one needs 128 MB
// OWASP password storage cheat sheet: scrypt N=2^17, r=8, p=1.
const COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

const derive = (password: string, salt: Buffer) => new Promise<Buffer>((resolve, reject) => {
  scrypt(password.normalize("NFKC"), salt, 32, COST, (e, key) => (e ? reject(e) : resolve(key)));
});

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64url")}$${(await derive(password, salt)).toString("base64url")}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, salt, hash] = stored.split("$");
  return timingSafeEqual(await derive(password, Buffer.from(salt!, "base64url")), Buffer.from(hash!, "base64url"));
}

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
export const hasRole = (role: Role, needed: Role) => ROLES.indexOf(role) >= ROLES.indexOf(needed);

export class Auth {
  readonly #store: Store; readonly #clock: Clock;
  readonly #failures = new Map<string, { count: number; until: number }>();
  #hashing = 0;
  // Compared against when the user does not exist, so both cases take the same time.
  readonly #dummy = hashPassword(randomBytes(16).toString("hex"));

  constructor(store: Store, clock: Clock) { this.#store = store; this.#clock = clock; }

  async login(username: string, password: string, ip: string): Promise<{ token: string; username: string; role: Role }> {
    // Per address, so nobody can lock someone else out; the second key stops one address trying many names.
    const byName = `${ip}|${username}`;
    this.#countAttempt(byName, 5);
    this.#countAttempt(ip, 30);
    if (this.#hashing >= MAX_PARALLEL_HASHES) throw new AppError(429, "TOO_MANY_ATTEMPTS", "busy, try again", { retryAfterS: 2 });

    const user = this.#store.userWithHash(username);
    this.#hashing++;
    let isRight: boolean;
    try { isRight = await verifyPassword(password, user?.passwordHash ?? (await this.#dummy)); } finally { this.#hashing--; }
    if (!user || !isRight) throw new AppError(401, "INVALID_CREDENTIALS", "wrong username or password");

    this.#failures.delete(byName);
    const token = randomBytes(32).toString("base64url");
    this.#store.deleteExpiredSessions(this.#clock.now());
    this.#store.insertSession(hashToken(token), username, this.#clock.now() + SESSION_MS);
    return { token, username, role: user.role };
  }

  /** Counted before the password is checked, so parallel guesses cannot slip past the limit. */
  #countAttempt(key: string, max: number) {
    const now = this.#clock.now();
    for (const [k, f] of this.#failures) if (f.until <= now) this.#failures.delete(k);
    const f = this.#failures.get(key) ?? { count: 0, until: 0 };
    if (f.count >= max) throw new AppError(429, "TOO_MANY_ATTEMPTS", "too many failed logins", { retryAfterS: Math.ceil((f.until - now) / 1000) });
    this.#failures.set(key, { count: f.count + 1, until: now + LOCK_MS });
  }

  userFor(token: string | undefined) {
    return token ? this.#store.sessionUser(hashToken(token), this.#clock.now()) : null;
  }
  logout(token: string) { this.#store.deleteSession(hashToken(token)); }
}
