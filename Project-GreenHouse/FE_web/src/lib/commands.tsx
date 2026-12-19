// Sends a person's Command and follows it until the greenhouse itself has answered.
import type { CommandRecord, CommandRequest, DecisionEntry, EventEntry, LiveMessage, ThresholdRule } from "@greenhouse/contract";
import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from "react";
import { ApiError, api } from "./api.ts";
import { useLive } from "./live.tsx";
import { pumpMinOf } from "./power.ts";
import { useCan } from "./session.tsx";
import { describeCommand, errorText, eventText, reasonText, rejectionText } from "./text.ts";
import { useToast, type Toast } from "./toasts.tsx";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type Intent = DistributiveOmit<CommandRequest, "cmdId">;
const CommandContext = createContext<(i: Intent) => Promise<void>>(async () => {});
export const useCommand = () => useContext(CommandContext);

export function outcomeToast(c: CommandRecord, pumpMin: number): Omit<Toast, "id"> {
  const what = describeCommand(c, pumpMin);
  switch (c.outcome) {
    case "PENDING": return { tone: "busy", title: `${what}: đang gửi`, detail: "Chờ nhà kính trả lời." };
    case "CONFIRMED": return { tone: "ok", title: `${what}: đã thực hiện` };
    case "LATE_CONFIRMED": return { tone: "ok", title: `${what}: đã thực hiện`, detail: "Nhà kính trả lời muộn." };
    case "DUPLICATE": return { tone: "warn", title: `${what}: đã nhận từ trước`, detail: "Nhà kính không làm lại lần nữa." };
    case "EXPIRED": return { tone: "warn", title: `${what}: chưa xác nhận sau 5 giây`, detail: "Không rõ lệnh có chạy hay không. Hãy xem trạng thái thiết bị trước khi bấm lại." };
    case "REJECTED": case "LATE_REJECTED": return { tone: "bad", title: `${what}: bị từ chối`, detail: rejectionText(c) };
  }
}

const OLD_EVENT_MS = 60_000;
const ASK_EVERY_MS = 700;
const ASK_TIMES = 12;
/** Over the live link the answer normally comes by itself; ask the server only once the Node's 5 s are over. */
const TRUST_LIVE_TIMES = 8;

export function CommandProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const { subscribe, link, serverNow, state } = useLive();
  const canOperate = useCan("OPERATOR");
  const pumpMin = useRef(60);
  const mine = useRef(new Set<string>());
  const settled = useRef(new Set<string>());
  const linkNow = useRef(link);
  const isMounted = useRef(true);
  useEffect(() => { linkNow.current = link; }, [link]);
  useEffect(() => { pumpMin.current = pumpMinOf(state); }, [state]);
  useEffect(() => { isMounted.current = true; return () => { isMounted.current = false; }; }, []);

  const resume = useCallback((d: DecisionEntry) => {
    api<ThresholdRule>(`/rules/${d.ruleId}`, "PATCH", { isEnabled: true }).then(
      () => toast({ tone: "ok", title: `Đã bật lại luật “${d.ruleName}”` }),
      (e: unknown) => toast({ tone: "bad", title: "Chưa bật lại được luật", detail: errorText(e) }),
    );
  }, [toast]);

  useEffect(() => {
    const onEvent = (e: EventEntry) => {
      if (e.level === "INFO" || serverNow() - Date.parse(e.at) > OLD_EVENT_MS) return;
      toast({ id: `event-${e.code}`, tone: e.level === "ERROR" ? "bad" : "warn", title: eventText(e.code) });
    };
    const onDecision = (d: DecisionEntry) => {
      if (d.outcome === "BLOCKED") toast({ id: `rule-${d.actuator}`, tone: "warn", title: `Luật “${d.ruleName ?? ""}”: nhà kính từ chối`, detail: `Lý do: ${reasonText(d.reason)}.` });
      if (d.outcome === "PAUSED") {
        toast({
          id: `rule-${d.actuator}`, tone: "warn", title: `Đã tạm dừng luật “${d.ruleName}”`, detail: `${d.inputs.bursts} đợt bơm mà độ ẩm không tăng được 2 %.`,
          action: canOperate ? { label: "Bật lại luật", run: () => resume(d) } : undefined,
        });
      }
    };
    return subscribe((m: LiveMessage) => {
      if (m.type === "COMMAND" && mine.current.has(m.data.cmdId)) {
        toast({ ...outcomeToast(m.data, pumpMin.current), id: m.data.cmdId });
        if (m.data.outcome !== "PENDING") settled.current.add(m.data.cmdId);
      }
      if (m.type === "EVENT") onEvent(m.data);
      if (m.type === "DECISION") onDecision(m.data);
    });
  }, [subscribe, toast, canOperate, resume, serverNow]);

  const submit = useCallback(async function trySend(request: CommandRequest): Promise<void> {
    const { cmdId } = request;
    const label = describeCommand({ type: request.type, actuator: "actuator" in request ? request.actuator : null, power: "power" in request ? request.power : null }, pumpMin.current);
    mine.current.add(cmdId);
    toast({ id: cmdId, tone: "busy", title: `${label}: đang gửi`, detail: "Chờ nhà kính trả lời." });
    try {
      await api<CommandRecord>("/commands", "POST", request);
      // Without the live connection nobody tells us the answer, so ask for it. With it, the answer
      // can still be lost if the connection drops for a moment, so ask anyway once it is overdue.
      for (let i = 0; i < ASK_TIMES; i++) {
        await new Promise((r) => setTimeout(r, ASK_EVERY_MS));
        if (!isMounted.current || settled.current.has(cmdId)) break;
        if (linkNow.current === "LIVE" && i < TRUST_LIVE_TIMES) continue;
        const c = await api<CommandRecord>(`/commands/${cmdId}`);
        if (c.outcome !== "PENDING" && !settled.current.has(cmdId)) { settled.current.add(cmdId); toast({ ...outcomeToast(c, pumpMin.current), id: cmdId }); break; }
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "NETWORK") {
        // Same cmdId on purpose: if the first try did arrive, the server will not do it twice.
        toast({ id: cmdId, tone: "warn", title: `${label}: không rõ đã tới máy chủ chưa`, detail: "Thử lại không làm lệnh chạy hai lần.", action: { label: "Thử lại", run: () => void trySend(request) } });
      } else toast({ id: cmdId, tone: "bad", title: `${label}: không gửi được`, detail: errorText(e) });
    }
  }, [toast]);

  const send = useCallback((intent: Intent) => submit({ ...intent, cmdId: crypto.randomUUID() } as CommandRequest), [submit]);
  return <CommandContext value={send}>{children}</CommandContext>;
}
