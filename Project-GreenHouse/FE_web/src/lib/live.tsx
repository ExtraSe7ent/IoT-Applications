// The current state of the greenhouse, kept fresh by /api/live, or by polling where the WebSocket cannot open.
import type { LiveMessage, SystemState } from "@greenhouse/contract";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, SESSION_ENDED, api } from "./api.ts";

export type Link = "LIVE" | "POLLING" | "DOWN";
type Listener = (m: LiveMessage) => void;
interface Live { state: SystemState | null; link: Link; serverNow: () => number; subscribe: (l: Listener) => () => void }
const LiveContext = createContext<Live | null>(null);
export const useLive = () => useContext(LiveContext)!;

const POLL_MS = 3_000;
const MAX_RETRY_MS = 15_000;

export function LiveProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SystemState | null>(null);
  const [link, setLink] = useState<Link>("DOWN");
  const offset = useRef(0);
  const listeners = useRef(new Set<Listener>());

  const accept = useCallback((s: SystemState) => { offset.current = Date.parse(s.serverTime) - Date.now(); setState(s); }, []);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let retry = 1_000;
    let timer = 0;
    let isDone = false;
    const open = () => {
      socket = new WebSocket(`wss://${location.host}/api/live`);
      socket.onopen = () => { retry = 1_000; setLink("LIVE"); };
      socket.onmessage = (e) => {
        const m = JSON.parse(e.data as string) as LiveMessage;
        if (m.type === "STATE") accept(m.data);
        listeners.current.forEach((l) => l(m));
      };
      socket.onclose = (e) => {
        if (isDone) return;
        if (e.code === 4401) { window.dispatchEvent(new Event(SESSION_ENDED)); return; }
        setLink((l) => (l === "LIVE" ? "DOWN" : l));
        timer = window.setTimeout(open, retry);
        retry = Math.min(retry * 2, MAX_RETRY_MS);
      };
    };
    open();
    return () => { isDone = true; clearTimeout(timer); socket?.close(); };
  }, [accept]);

  useEffect(() => {
    if (link === "LIVE") return;
    let isDone = false;
    const poll = () => api<SystemState>("/state").then(
      (s) => { if (!isDone) { accept(s); setLink((l) => (l === "LIVE" ? l : "POLLING")); } },
      (e: unknown) => { if (!isDone && e instanceof ApiError && e.status !== 401) setLink((l) => (l === "LIVE" ? l : "DOWN")); },
    );
    void poll();
    const t = setInterval(poll, POLL_MS);
    return () => { isDone = true; clearInterval(t); };
  }, [link, accept]);

  const serverNow = useCallback(() => Date.now() + offset.current, []);
  const subscribe = useCallback((l: Listener) => { listeners.current.add(l); return () => { listeners.current.delete(l); }; }, []);
  return <LiveContext value={{ state, link, serverNow, subscribe }}>{children}</LiveContext>;
}

/** Re-renders every second with the server's time, for clocks, ages and countdowns. */
export function useNow(): number {
  const { serverNow } = useLive();
  const [now, setNow] = useState(serverNow);
  useEffect(() => { const t = setInterval(() => setNow(serverNow()), 1_000); return () => clearInterval(t); }, [serverNow]);
  return now;
}

/** Judged here as well as on the server: when the server itself is gone, nobody else can say the data is old. */
export function useIsStale(): boolean {
  const { state } = useLive();
  const now = useNow();
  if (!state?.reading) return true;
  return state.isStale || now - Date.parse(state.reading.measuredAt) > state.staleAfterS * 1000;
}
