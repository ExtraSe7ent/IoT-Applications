// The two Seams of the server (ARCHITECTURE.md). Real Adapters here, fakes in test/fakes.ts.
import { readFileSync } from "node:fs";
import mqtt from "mqtt";

export interface Clock { now(): number; every(ms: number, fn: () => void): () => void }
export interface Broker {
  isConnected(): boolean;
  publish(topic: string, message: object): void;
  onMessage(cb: (topic: string, payload: string) => void): void;
  onConnection(cb: (connected: boolean) => void): void;
  close(): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  every: (ms, fn) => { const t = setInterval(fn, ms); return () => clearInterval(t); },
};

export function connectBroker(o: { url: string; caFile: string; username: string; password: string; log: (m: string) => void }): Broker {
  const client = mqtt.connect(o.url, {
    ca: readFileSync(o.caFile), rejectUnauthorized: true, username: o.username, password: o.password,
    clientId: `server-${process.pid}`, clean: true, reconnectPeriod: 2000,
  });
  // mqtt.js would re-send an unconfirmed QoS 1 message after reconnecting; an old Command must never run later.
  const inFlight = new Set<number>();
  client.on("close", () => { for (const id of inFlight) client.removeOutgoingMessage(id); inFlight.clear(); });
  client.on("connect", () => { client.subscribe("greenhouse/#", { qos: 1 }); o.log("broker connected"); });
  client.on("error", (e) => o.log(`broker error: ${e.message}`));
  return {
    isConnected: () => client.connected,
    publish: (topic, message) => {
      let id = -1;
      client.publish(topic, JSON.stringify(message), { qos: 1, retain: false }, () => inFlight.delete(id));
      id = client.getLastMessageId();
      inFlight.add(id);
    },
    onMessage: (cb) => { client.on("message", (topic, payload) => cb(topic, payload.toString("utf8"))); },
    onConnection: (cb) => { client.on("connect", () => cb(true)); client.on("close", () => cb(false)); },
    close: () => client.endAsync(true),
  };
}
