import { X509Certificate } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, resolve } from "node:path";
import { createApp } from "./app.ts";
import { connectBroker, systemClock } from "./seams.ts";
import { Store } from "./store.ts";

const here = import.meta.dirname;
process.loadEnvFile(resolve(here, "../broker/secrets/accounts.env"));
const { SERVER_USER, SERVER_PASS } = process.env;
if (!SERVER_USER || !SERVER_PASS) throw new Error("SERVER_USER and SERVER_PASS are missing: run BE/broker/scripts/make-accounts.sh");

const port = Number(process.env.PORT ?? 8443);
const dbPath = process.env.DB_PATH ?? resolve(here, "../../DB/data/greenhouse.db");
const certs = resolve(here, "../broker/certs");
const cert = readFileSync(resolve(certs, "server.crt"));
mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 }); // holds password hashes

const store = new Store(dbPath);
const broker = connectBroker({
  url: process.env.BROKER_URL ?? "mqtts://localhost:8883", caFile: resolve(certs, "ca.crt"), username: SERVER_USER, password: SERVER_PASS, log: (m) => console.log(m),
});
const app = await createApp({
  store, broker, clock: systemClock, nodeId: process.env.NODE_ID ?? "farmhouse-01",
  tls: { key: readFileSync(resolve(certs, "server.key")), cert }, webRoot: resolve(here, "../../FE_web/dist"),
});
await app.http.listen({ port, host: "0.0.0.0" });

const x509 = new X509Certificate(cert);
const addresses = Object.values(networkInterfaces()).flat().filter((n) => n?.family === "IPv4" && !n.internal && !n.address.startsWith("169.254.")).map((n) => n!.address);
console.log(`This computer:  https://localhost:${port}`);
for (const ip of addresses) {
  console.log(`Other devices:  https://${ip}:${port}${x509.checkIP(ip) ? "" : "   (not in the certificate: run BE/broker/scripts/make-certs.sh, then restart the broker and this server)"}`);
}
if (store.users().length === 0) console.log("No account yet. Create the first admin with: npm run user:create");

let isClosing = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    if (isClosing) return;
    isClosing = true;
    await app.close();
    await broker.close();
    store.close();
    process.exit(0);
  });
}
