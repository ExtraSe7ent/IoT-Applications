import { BURST_DEFAULTS, CHECK_GRACE_S } from "@greenhouse/contract/constants";
import type { ActuatorId, Schedule, ServerSettings, SystemState, ThresholdRule } from "@greenhouse/contract";
import { BellRing } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Alerts } from "../components/Alerts.tsx";
import { DEVICE_NAME, DeviceIcon } from "../components/RuleParts.tsx";
import { Action, Switch } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { useCommand } from "../lib/commands.tsx";
import { useIsStale, useLive, useNow } from "../lib/live.tsx";
import { toPower, toShown } from "../lib/power.ts";
import { ACTUATOR, DEVICES, SOURCE, errorText, number, reasonText } from "../lib/text.ts";
import { formatDuration } from "../lib/time.ts";
import { useToast } from "../lib/toasts.tsx";
import { useApi } from "../lib/useApi.ts";
import { useControlBlock } from "../lib/useControlBlock.ts";

/** While a device is on, a new power is sent once the person has stopped changing it for this long. */
export const SEND_AFTER_MS = 3_000;
const QUICK = [25, 50, 75, 100];

export function Control() {
  const { state } = useLive();
  const send = useCommand();
  const blocked = useControlBlock();
  const toast = useToast();
  const { data: settings } = useApi<ServerSettings>("/settings");
  // The server plays the tune again 3 s after each one ends until it is switched off; the switch follows state.isLocating.
  const locate = (isOn: boolean) => api("/locate", "PUT", { isOn }).then(
    () => toast({ tone: "ok", title: isOn ? "Đang phát nhạc tìm nhà kính" : "Đã tắt nhạc tìm nhà kính" }),
    (e: unknown) => toast({ tone: "bad", title: "Chưa đổi được", detail: errorText(e) }));
  // Only to say how long each running Rule or Schedule runs the pump.
  const rules = useApi<{ data: ThresholdRule[] }>("/rules").data?.data ?? [];
  const schedules = useApi<{ data: Schedule[] }>("/schedules").data?.data ?? [];
  const findRule: FindRule = (kind, ruleId) => (kind === "RULE" ? rules.find((r) => r.id === ruleId) : schedules.find((r) => r.id === ruleId));
  // The Node reports its settings only with its next telemetry, so the switch shows the person's choice at once
  // until the Node reports the same; a refusal or a failed send puts it back to what the Node has.
  const chimes = state?.nodeSettings?.chimesEnabled ?? false;
  const [chimeWish, setChimeWish] = useState<boolean | null>(null);
  if (chimeWish !== null && chimeWish === chimes) setChimeWish(null);
  const setChimes = (v: boolean) => {
    setChimeWish(v);
    void send({ type: "SET_CONFIG", chimesEnabled: v }).then((o) => { if (o !== "CONFIRMED" && o !== "LATE_CONFIRMED" && o !== "DUPLICATE") setChimeWish(null); });
  };
  if (!state) return <p className="empty">Đang tải…</p>;
  return (
    <>
      <Alerts />
      <div className="panels">
        {DEVICES.map((id) => <ActuatorPanel key={id} id={id} state={state} checkS={settings?.manualLeaseS} holdOffMinutes={settings?.holdOffMinutes} findRule={findRule}
          hasAutomation={[...rules, ...schedules].some((r) => r.isEnabled && r.targets.some((t) => t.actuator === id))} />)}
      </div>
      <section className="panel" aria-labelledby="am-thanh">
        <h2 id="am-thanh"><BellRing aria-hidden />Âm thanh trên nhà kính</h2>
        <div className="setting"><div><strong>Báo hiệu bằng còi</strong><p>Kêu khi bật, tắt, bị từ chối và khi có cảnh báo.</p></div>
          <Switch label="Báo hiệu bằng còi" checked={chimeWish ?? chimes} blocked={blocked} onChange={setChimes} /></div>
        <div className="setting"><div><strong>Tìm nhà kính</strong><p>Phát một đoạn nhạc để biết bộ nào đang nối.</p></div>
          <Switch label="Tìm nhà kính" checked={state.isLocating} blocked={blocked} onChange={(isOn) => void locate(isOn)} /></div>
      </section>
    </>
  );
}

type FindRule = (kind: "RULE" | "SCHEDULE", ruleId: number) => ThresholdRule | Schedule | undefined;

function ActuatorPanel({ id, state, checkS, holdOffMinutes, findRule, hasAutomation }: { id: ActuatorId; state: SystemState; checkS: number | undefined; holdOffMinutes: number | undefined; findRule: FindRule; hasAutomation: boolean }) {
  const send = useCommand();
  const toast = useToast();
  const isStale = useIsStale();
  const now = useNow();
  const generalBlock = useControlBlock();
  const isPump = id === "pump";
  // People see 1–100 for both; the pump really runs from its minimum (lib/power.ts).
  const min = isPump ? (state.nodeSettings?.pumpMinPower ?? 60) : 1;
  const x = state.actuators?.[id];
  const pump = state.actuators?.pump;
  const isOn = x?.isOn ?? false;
  const mode = state.modes[id];

  // The last number the person picked, so 26 stays 26 although 25 gives the same pump power.
  const [lastPicked, setLastPicked] = useState<number | undefined>(undefined);
  const shownNow = isOn ? toShown(x!.power, min, lastPicked) : null;
  // What the person is choosing; NaN while the number box is empty.
  const [draft, setDraft] = useState<number | null>(null);
  const [sentFor, setSentFor] = useState<number | null>(null);
  const shown = draft ?? shownNow ?? 100;
  const isPowerOk = Number.isInteger(shown) && shown >= 1 && shown <= 100;
  const powerBlock = isPowerOk ? null : `Chọn công suất từ 1 đến 100 %. Muốn ${isPump ? "dừng bơm" : "tắt đèn"} thì bấm Tắt.`;
  const slider = Math.min(100, Math.max(1, Number.isNaN(shown) ? 1 : shown));
  const [confirmed, setConfirmed] = useState(x?.power);
  if (confirmed !== x?.power) { setConfirmed(x?.power); if (isOn) { setDraft(null); setSentFor(null); } }
  const pick = (v: number) => { setDraft(v); if (Number.isInteger(v)) setLastPicked(v); };

  // What is left was true at serverTime; count down from there.
  const receivedAt = Date.parse(state.serverTime);
  const left = (ms: number | null | undefined) => Math.max(0, Math.ceil(((ms ?? 0) - Math.max(0, now - receivedAt)) / 1000) * 1000);
  const cooldown = isPump ? left(pump?.cooldownRemainingMs) : 0;
  const pending = state.pendingCommands.some((c) => c.source === "MANUAL" && (c.actuator === id || c.type === "STOP_ALL"));
  // A person never waits for the Cooldown: only the Rules do (decided 2026-12-19).
  const onBlock = generalBlock ?? (pending ? "Lệnh trước đang chờ nhà kính trả lời." : isPump && pump?.state === "FAULT" ? `Bơm đang khóa: ${reasonText(pump.faultReason)}.` : null);

  const sendPower = (d: number) => {
    const why = (isOn ? generalBlock : onBlock) ?? powerBlock;
    if (why) { toast({ id: "blocked", tone: "warn", title: "Chưa làm được việc này", detail: why }); return; }
    setSentFor(d);
    void send({ type: "SET_ACTUATOR", actuator: id, power: toPower(d, min) });
  };
  // On: a new power goes out by itself once the person stops changing it. Off: it is only chosen until "Bật".
  const isChanging = isOn && draft !== null && isPowerOk && draft !== sentFor && toPower(draft, min) !== x!.power;
  const latest = useRef(sendPower);
  // Whole seconds since the last change, kept per draft so a new pick starts again at 3.
  const [passed, setPassed] = useState<{ draft: number | null; seconds: number }>({ draft: null, seconds: 0 });
  const secondsLeft = SEND_AFTER_MS / 1000 - (passed.draft === draft ? passed.seconds : 0);
  useEffect(() => { latest.current = sendPower; });
  useEffect(() => {
    if (!isChanging || draft === null) return;
    const ticks = [1, 2].map((n) => setTimeout(() => setPassed({ draft, seconds: n }), n * 1000));
    const t = setTimeout(() => latest.current(draft), SEND_AFTER_MS);
    return () => { clearTimeout(t); ticks.forEach(clearTimeout); };
  }, [isChanging, draft]);

  const status = !x ? "Chưa rõ" : isPump && pump?.state === "FAULT" ? "Đang báo lỗi" : isOn ? `Đang bật ${shownNow} %` : "Đang tắt";
  // What drives this device automatically, and the timing only the server knows (the pump's Burst and rest).
  const driver = state.running.find((r) => r.actuators.includes(id));
  const rule = driver && findRule(driver.kind, driver.id);
  const burst = isPump ? driver?.pumpBurst : undefined;
  const burstLeft = burst ? Math.max(0, Math.ceil((Date.parse(burst.until) - now) / 1000) * 1000) : 0;
  const isAuto = isOn && !!x?.source && x.source !== "MANUAL";
  const lightEnds = !isPump && isAuto && rule && ("end" in rule ? `tự tắt lúc ${rule.end}` : offWhen(rule));
  const resting = isPump && !isOn && mode.mode === "AUTO" && burst?.phase === "REST" && burstLeft > 0;
  const details = [
    isOn && x?.source && `Do ${SOURCE[x.source].toLowerCase()} bật`,
    isPump && isAuto && `tự tắt sau ${formatDuration(burst?.phase === "ON" ? Math.min(burstLeft, left(pump?.runRemainingMs)) : left(pump?.runRemainingMs))}`,
    lightEnds,
    resting && `Đang nghỉ giữa các lần, tự bật lại sau ${formatDuration(burstLeft)}`,
    !resting && cooldown > 0 && mode.mode === "AUTO" && hasAutomation && `luật và lịch chờ thêm ${formatDuration(cooldown)} mới bật lại`,
    isStale && "theo số liệu lần cuối",
  ].filter(Boolean).join(", ");
  const toAuto = () => api(`/actuators/${id}/mode`, "PUT", { mode: "AUTO" }).then(
    () => toast({ tone: "ok", title: `${DEVICE_NAME[id]}: đã trả về tự động` }), (e: unknown) => toast({ tone: "bad", title: "Chưa đổi được chế độ", detail: errorText(e) }));

  return (
    <section className={`panel actuator ${isOn && !isStale ? "is-on" : ""} ${id}`} aria-labelledby={`${id}-ten`}>
      <h2 id={`${id}-ten`}><DeviceIcon id={id} />{DEVICE_NAME[id]}</h2>
      <p className="actuator-state">{status}</p>
      <p className="actuator-detail">{details ? `${details}.` : " "}</p>
      <div className="slider">
        <label htmlFor={`${id}-power`}>Công suất</label>
        <span className="power-box">
          <input type="number" inputMode="numeric" min={1} max={100} step={1} aria-label={`Công suất ${ACTUATOR[id]} (%)`} aria-invalid={isPowerOk ? undefined : true}
            value={Number.isNaN(shown) ? "" : shown} onChange={(e) => pick(e.target.value === "" ? NaN : Number(e.target.value))} />%
        </span>
        <input id={`${id}-power`} type="range" min={1} max={100} step={1} value={slider} onChange={(e) => pick(Number(e.target.value))} style={{ "--fill": `${((slider - 1) / 99) * 100}%` } as React.CSSProperties} />
        <div className="quick" role="group" aria-label="Chọn nhanh công suất">
          {QUICK.map((v) => <button key={v} type="button" className="button plain small" aria-pressed={shown === v} onClick={() => pick(v)}>{v} %</button>)}
        </div>
        <p className="hint power-hint" aria-live="polite">{isChanging ? `Đổi sang công suất ${shown} % sau ${secondsLeft} giây.` : ""}</p>
      </div>
      <div className="onoff" role="group" aria-label={`Bật hoặc tắt ${ACTUATOR[id]}`}>
        <Action aria-pressed={isOn} blocked={(isOn ? generalBlock : onBlock) ?? powerBlock} onClick={() => sendPower(shown)}>Bật</Action>
        <Action aria-pressed={!!x && !isOn} blocked={generalBlock} onClick={() => { setDraft(null); setSentFor(null); void send({ type: "SET_ACTUATOR", actuator: id, power: 0 }); }}>Tắt</Action>
      </div>
      {/* While a device is on by hand, or the light by a Rule or Schedule, the server checks in every checkS; lose the server or
          the network and the greenhouse switches it off. Count down to the next check: the reported Lease less the spare
          CHECK_GRACE_S. Off: nothing to check. A pump Burst is short and ends on its own, so it shows none. */}
      {isOn && (x?.source === "MANUAL" || !isPump) && (x?.leaseRemainingMs != null
        ? <p className="hint">Kiểm tra kết nối trong {Math.max(0, left(x.leaseRemainingMs) / 1000 - CHECK_GRACE_S)} giây.</p>
        : checkS !== undefined && <p className="hint">Kiểm tra kết nối trong {checkS} giây.</p>)}
      <div className="mode">
        {mode.mode === "AUTO"
          ? <><p>{!isOn && !driver ? "Chưa có chức năng được yêu cầu." : <><strong>Chế độ tự động.</strong> Chức năng Luật và Lịch được quyền bật, tắt và điều chỉnh công suất.</>}</p>
            {state.running.filter((r) => r.actuators.includes(id)).map((r) => (
              <p key={`${r.kind}-${r.id}`} className="hint">{SOURCE[r.kind]} “{r.name}” {isPump ? burstText(findRule(r.kind, r.id)) : "đang bật đèn sưởi."}</p>))}</>
          : <><p><strong>{mode.holdOffUntil ? "Thủ công." : "Chế độ thủ công."}</strong> {mode.holdOffUntil ? `Trở về tự động sau ${formatDuration(Math.min(Math.max(0, Date.parse(mode.holdOffUntil) - now), (holdOffMinutes ?? Infinity) * 60_000))}.` : "Tạm thời vô hiệu hóa chức năng Luật và Lịch."}</p>
            <Action blocked={generalBlock} className="small" onClick={() => void toAuto()}>Trả về chế độ tự động</Action></>}
      </div>
    </section>
  );
}

/** "bơm 10 giây, nghỉ 10 giây mỗi lần": the values the user set (the server adds its own 1 s margin to the rest, not shown). */
function burstText(rule: ThresholdRule | Schedule | undefined): string {
  const burstS = rule?.burstS ?? BURST_DEFAULTS.burstS;
  const restS = rule?.restS ?? BURST_DEFAULTS.restS;
  return `bơm ${formatDuration(burstS * 1000)}, nghỉ ${formatDuration(restS * 1000)} mỗi lần.`;
}

/** When a Threshold Rule lets the light go: "tự tắt khi nhiệt độ lên tới 30 °C". */
function offWhen(r: ThresholdRule): string {
  const metric = r.metric === "HUMIDITY" ? "độ ẩm" : "nhiệt độ";
  const unit = r.metric === "HUMIDITY" ? " %" : " °C";
  return `tự tắt khi ${metric} ${r.onWhen === "BELOW" ? "lên tới" : "xuống tới"} ${number(r.offAt, r.offAt % 1 ? 1 : 0)}${unit}`;
}
