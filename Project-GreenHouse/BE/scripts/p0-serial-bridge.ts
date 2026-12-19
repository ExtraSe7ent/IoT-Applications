// P0 serial bridge: a stand-in for the product firmware (P6) until it exists.
// Real readings: every 5 s it asks the ESP32 diagnostic firmware for the Uno's 6 bytes over USB serial,
// and publishes them as the Node (account from accounts.env, TLS with our CA) per CONTRACT §2.
// It drives nothing: every Command is rejected with READ_ONLY_BRIDGE, because the diagnostic firmware
// has none of the Pump's safety limits. Every read is also appended to a CSV in Plan/research/p0-data.
//
// Usage: node BE/scripts/p0-serial-bridge.ts [minutes, default 30]
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, closeSync, constants, createReadStream, openSync, readdirSync, readFileSync, writeSync } from "node:fs";
import { resolve } from "node:path";
import mqtt from "mqtt";
import { liveTelemetrySchema, topics, type ActuatorsState } from "@greenhouse/contract";
import { parseUno8, toSensor, type UnoBytes } from "./p0-bridge-decode.ts";

const here = import.meta.dirname;
const minutes = Number(process.argv[2] ?? 30);
if (!(minutes > 0 && minutes <= 24 * 60)) throw new Error("minutes must be between 1 and 1440");
const PERIOD_S = 5;
const REPLY_TIMEOUT_MS = 1500;

process.loadEnvFile(resolve(here, "../broker/secrets/accounts.env"));
const { NODE_USER, NODE_PASS } = process.env;
if (!NODE_USER || !NODE_PASS) throw new Error("NODE_USER and NODE_PASS are missing: run BE/broker/scripts/make-accounts.sh");

const portName = readdirSync("/dev").find((f) => /^cu\.usbserial-[\w-]+$/.test(f));
if (!portName) throw new Error("No /dev/cu.usbserial-* port: plug the ESP32 in");
const port = `/dev/${portName}`;

const startedAt = Date.now();
const day = new Date(startedAt).toISOString().slice(0, 10);
const csv = resolve(here, `../../Plan/research/p0-data/${day}-bridge-${new Date(startedAt).toISOString().slice(11, 16).replace(":", "")}.csv`);
appendFileSync(csv, "time_iso,seq,raw,t10,h10,rain_adc,temperature,humidity,wet_percent,error\n");

// Serial: open first, then set the line while it is open (macOS resets settings on the last close).
const fd = openSync(port, constants.O_RDWR | constants.O_NOCTTY);
execFileSync("stty", ["-f", port, "115200", "raw", "-echo", "-hupcl", "clocal"]);
let waiting: ((line: string) => void) | null = null;
let buffered = "";
createReadStream("", { fd, autoClose: false }).on("data", (chunk) => {
  buffered += chunk.toString("latin1");
  let nl: number;
  while ((nl = buffered.search(/\r?\n/)) >= 0) {
    const line = buffered.slice(0, nl).trim();
    buffered = buffered.slice(nl + 1);
    if (line.startsWith("[uno8]")) waiting?.(line);
  }
});
const askUno = () => new Promise<string | null>((done) => {
  const timer = setTimeout(() => { waiting = null; done(null); }, REPLY_TIMEOUT_MS);
  waiting = (line) => { clearTimeout(timer); waiting = null; done(line); };
  writeSync(fd, "uno8\n");
});

// MQTT as the Node.
const t = topics("farmhouse-01");
const bootId = randomBytes(4).toString("hex");
const OFFLINE = JSON.stringify({ v: 1, state: "OFFLINE" });
const client = mqtt.connect("mqtts://localhost:8883", {
  ca: readFileSync(resolve(here, "../broker/certs/ca.crt")), rejectUnauthorized: true,
  username: NODE_USER, password: NODE_PASS, clientId: `p0-bridge-${bootId}`, clean: true, reconnectPeriod: 2000,
  will: { topic: t.status, payload: Buffer.from(OFFLINE), qos: 1, retain: true },
});
const actuators: ActuatorsState = {
  pump: { power: 0, isOn: false, source: null, state: "STOPPED", runRemainingMs: 0, cooldownRemainingMs: 0, leaseRemainingMs: null, faultReason: null },
  ceilingLight: { power: 0, isOn: false, source: null, leaseRemainingMs: null },
};
client.on("connect", () => {
  console.log(`broker connected as the Node; boot ${bootId}; reading ${port} every ${PERIOD_S} s for ${minutes} min`);
  client.publish(t.status, JSON.stringify({ v: 1, state: "ONLINE", bootId, firmware: "p0-serial-bridge" }), { qos: 1, retain: true });
  client.subscribe(t.cmd, { qos: 1 });
});
client.on("error", (e) => console.log(`broker error: ${e.message}`));
client.on("message", (_topic, payload) => {
  let cmdId: unknown;
  try { cmdId = (JSON.parse(payload.toString("utf8")) as { cmdId?: unknown }).cmdId; } catch { console.log("command: not JSON, ignored"); return; }
  if (typeof cmdId !== "string" || cmdId.length === 0 || cmdId.length > 64) { console.log("command without a valid cmdId, ignored"); return; }
  client.publish(t.ack, JSON.stringify({ v: 1, cmdId, status: "REJECTED", reason: "READ_ONLY_BRIDGE", details: null, actuators }), { qos: 1 });
  console.log(`command ${cmdId} rejected: READ_ONLY_BRIDGE`);
});

let seq = 0;
async function tick() {
  const line = await askUno();
  const time = new Date().toISOString();
  if (line === null) { console.log(`${time} ESP32 did not reply on serial; nothing published`); return; }
  const parsed = parseUno8(line);
  if (parsed === null) return;
  const readAt = Date.now();
  const sensor = toSensor(parsed);
  seq += 1;
  const b: Partial<UnoBytes> = parsed === "NO_ANSWER" ? {} : parsed;
  appendFileSync(csv, [time, seq, `"${line.replace(/^\[uno8\] got \d+ bytes: /, "")}"`, b.t10 ?? "", b.h10 ?? "", b.rainAdc ?? "",
    sensor.temperature ?? "", sensor.humidity ?? "", sensor.rain?.wetPercent ?? "", sensor.error ?? ""].join(",") + "\n");
  const message = liveTelemetrySchema.parse({
    v: 1, bootId, seq, ageMs: Date.now() - readAt, uptimeMs: Date.now() - startedAt, reportPeriodS: PERIOD_S, rssi: 0,
    sensor, actuators, settings: { runLimitS: 15, cooldownS: 10, pumpMinPower: 60, chimesEnabled: true },
    buffer: { pending: 0, dropped: 0 }, diag: { maxLoopMs: 0, freeHeap: 0 }, alerts: sensor.error && sensor.error !== "OUT_OF_RANGE" ? ["SENSOR_FAULT"] : [],
  });
  if (client.connected) client.publish(t.telemetry, JSON.stringify(message), { qos: 1 });
  console.log(`${time} #${seq} ${sensor.temperature ?? "-"} °C ${sensor.humidity ?? "-"} %RH rain ${sensor.rain?.wetPercent ?? "-"} % wet${sensor.error ? ` ${sensor.error}` : ""}${client.connected ? "" : " (broker down, not sent)"}`);
}

const timer = setInterval(() => void tick(), PERIOD_S * 1000);
void tick();
let isStopping = false;
async function stop() {
  if (isStopping) return;
  isStopping = true;
  clearInterval(timer);
  if (client.connected) await client.publishAsync(t.status, OFFLINE, { qos: 1, retain: true });
  await client.endAsync();
  closeSync(fd);
  console.log(`stopped after ${seq} readings; log: ${csv}`);
  process.exit(0);
}
setTimeout(() => void stop(), minutes * 60_000);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void stop());
