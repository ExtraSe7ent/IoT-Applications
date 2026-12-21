// The server as the browser sees it: fetch and WebSocket. Everything behind them is the real app.
import type { CommandRecord, LiveMessage, Role, SystemState } from "@greenhouse/contract";
import { act, render } from "@testing-library/react";
import { vi } from "vitest";
import { App } from "../src/App.tsx";

export function makeState(): SystemState {
  const now = new Date().toISOString();
  const good = (v: number) => ({ raw: v, filtered: v, calibrated: v, quality: "GOOD" as const, reason: null });
  return {
    serverTime: now, isBrokerConnected: true, running: [], isLocating: false, maintenance: null, node: { id: "farmhouse-01", bufferPending: 0, isOnline: true, firmware: "1.0.0", ip: "10.0.0.2", rssi: -58, reportPeriodS: 5, lastSeenAt: now },
    reading: { measuredAt: now, receivedAt: now, temperature: good(27.4), humidity: good(61), isReplay: false, isSimulated: false }, rain: null, isStale: false, staleAfterS: 30,
    actuators: {
      pump: { power: 0, isOn: false, source: null, state: "STOPPED", runRemainingMs: 0, cooldownRemainingMs: 0, leaseRemainingMs: null, faultReason: null },
      ceilingLight: { power: 0, isOn: false, source: null, leaseRemainingMs: null },
    },
    modes: { pump: { mode: "AUTO", holdOffUntil: null }, ceilingLight: { mode: "AUTO", holdOffUntil: null } },
    nodeSettings: { runLimitS: 15, cooldownS: 10, pumpMinPower: 60, chimesEnabled: true }, pendingCommands: [], alerts: [],
  } as SystemState;
}

export interface Sent { method: string; path: string; body: Record<string, unknown> | undefined }
export interface Server { state: SystemState; sent: Sent[]; role: Role; isDown: boolean; answer: (path: string, method: string) => [number, unknown] | undefined; push: (m: LiveMessage) => void; drop: (code?: number) => void }

export async function open(path: string, setUp: (s: Server) => void = () => {}): Promise<Server> {
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    onopen?: () => void; onmessage?: (e: { data: string }) => void; onclose?: (e: { code: number }) => void;
    constructor() { sockets.push(this); if (!server.isDown) queueMicrotask(() => { this.onopen?.(); this.onmessage?.({ data: JSON.stringify({ type: "STATE", data: server.state }) }); }); else queueMicrotask(() => this.onclose?.({ code: 1006 })); }
    close() {}
  }
  const server: Server = {
    state: makeState(), sent: [], role: "OPERATOR", isDown: false, answer: () => undefined,
    push: (m) => act(() => sockets.at(-1)!.onmessage?.({ data: JSON.stringify(m) })),
    drop: (code = 1006) => act(() => sockets.at(-1)!.onclose?.({ code })),
  };
  setUp(server);
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal("fetch", async (url: string, o: RequestInit = {}) => {
    const p = url.replace(/^\/api/, "").split("?")[0]!, method = o.method ?? "GET";
    if (method !== "GET") server.sent.push({ method, path: p, body: o.body ? (JSON.parse(o.body as string) as Record<string, unknown>) : undefined });
    if (server.isDown) throw new TypeError("network");
    const special = server.answer(p, method);
    const [status, body] = special ?? (p === "/me" ? [200, { username: "lan", role: server.role }] : p === "/state" ? [200, server.state]
      : p === "/commands" && method === "POST" ? [202, {}] : method === "GET" ? [200, { data: [], pagination: { page: 1, pageSize: 25, totalItems: 0, totalPages: 1 } }] : [200, {}]);
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  });
  window.history.replaceState(null, "", path);
  await act(async () => { render(<App />); });
  return server;
}

export const record = (cmdId: string, more: Partial<CommandRecord>): LiveMessage => ({
  type: "COMMAND", data: { cmdId, type: "SET_ACTUATOR", actuator: "pump", power: 60, config: null, source: "MANUAL", issuedBy: "lan", isRenewal: false, outcome: "CONFIRMED", reason: null, remainingMs: null, issuedAt: new Date().toISOString(), ackedAt: null, ...more } as CommandRecord,
});
