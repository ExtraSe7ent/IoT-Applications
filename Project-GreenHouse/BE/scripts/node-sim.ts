// The demo Node: builds firmware/esp32/sim/node_sim.cpp against the real firmware lib/core, runs it,
// and carries its network to our broker as the Node itself (account from accounts.env, TLS with our CA,
// Last Will "offline", keepalive 15 s, clean session: the same as firmware/esp32/src/net.cpp).
// Every decision (Safety, Leases, Run Limit, Cooldown, command checks, telemetry) is the firmware's own code;
// only the Uno's bytes are fixed, so the three sensors read the same values all the time.
//
// Usage: node BE/scripts/node-sim.ts [temperature °C, default 30] [humidity %, default 70] [rain ADC 0-1023, default 1023 = dry]
// Never run it while the real board is connected to this broker: both would be "farmhouse-01".
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import mqtt from "mqtt";
import { topics } from "@greenhouse/contract";

const here = import.meta.dirname;
const [temperature = "30", humidity = "70", rainAdc = "1023"] = process.argv.slice(2);
for (const [name, v, min, max] of [["temperature", temperature, -20, 60], ["humidity", humidity, 5, 95], ["rain ADC", rainAdc, 0, 1023]] as const) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${name} must be between ${min} and ${max}`);
}

process.loadEnvFile(resolve(here, "../broker/secrets/accounts.env"));
const { NODE_USER, NODE_PASS } = process.env;
if (!NODE_USER || !NODE_PASS) throw new Error("NODE_USER and NODE_PASS are missing: run BE/broker/scripts/make-accounts.sh");

const fw = resolve(here, "../../firmware/esp32");
const json = resolve(fw, ".pio/libdeps/native/ArduinoJson/src");
const bin = resolve(fw, ".pio/node_sim");
execFileSync("c++", ["-std=c++17", "-O1", "-Wall", "-Wextra", `-I${resolve(fw, "lib/core")}`, `-I${json}`,
  resolve(fw, "sim/node_sim.cpp"), ...["feedback", "protocol", "safety", "sensor_track", "types", "uno_decode"].map((f) => resolve(fw, `lib/core/${f}.cpp`)),
  "-o", bin], { stdio: "inherit" });

const t = topics("farmhouse-01");
const OFFLINE = JSON.stringify({ v: 1, state: "OFFLINE" });
const node = spawn(bin, [temperature, humidity, rainAdc], { stdio: ["pipe", "pipe", "inherit"] });
const client = mqtt.connect("mqtts://localhost:8883", {
  ca: readFileSync(resolve(here, "../broker/certs/ca.crt")), rejectUnauthorized: true,
  username: NODE_USER, password: NODE_PASS, clientId: "farmhouse-01", clean: true, keepalive: 15, reconnectPeriod: 5000,
  will: { topic: t.status, payload: Buffer.from(OFFLINE), qos: 1, retain: true },
});
client.on("connect", () => client.subscribe(t.cmd, { qos: 1 }, (e) => { if (!e) node.stdin.write("UP\n"); }));
client.on("close", () => node.stdin.write("DOWN\n"));
client.on("error", (e) => console.error(`[mqtt] ${e.message}`));
client.on("message", (topic, payload) => { if (topic === t.cmd) node.stdin.write(`CMD ${payload.toString().replace(/\n/g, " ")}\n`); });

createInterface({ input: node.stdout }).on("line", (line) => {
  const m = /^PUB (\S+) ([01]) (.*)$/.exec(line);
  if (m) client.publish(m[1]!, m[3]!, { qos: 1, retain: m[2] === "1" });
});

const stop = () => { client.publish(t.status, OFFLINE, { qos: 1, retain: true }, () => { client.end(); node.kill(); process.exit(0); }); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
node.on("exit", (code) => { console.error(`[node] exited ${code}`); client.end(true); process.exit(1); });
