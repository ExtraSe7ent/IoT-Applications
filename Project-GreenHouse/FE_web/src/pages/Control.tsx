import type { ActuatorId, SystemState } from "@greenhouse/contract";
import { BellRing } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Alerts } from "../components/Alerts.tsx";
import { DEVICE_NAME, DeviceIcon } from "../components/RuleParts.tsx";
import { Action, Switch } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { useCommand } from "../lib/commands.tsx";
import { useIsStale, useLive, useNow } from "../lib/live.tsx";
import { toPower, toShown } from "../lib/power.ts";
import { ACTUATOR, DEVICES, SOURCE, errorText, reasonText } from "../lib/text.ts";
import { formatDuration } from "../lib/time.ts";
import { useToast } from "../lib/toasts.tsx";
import { useControlBlock } from "../lib/useControlBlock.ts";

/** While a device is on, a new power is sent once the person has stopped changing it for this long. */
export const SEND_AFTER_MS = 3_000;
const QUICK = [25, 50, 75, 100];

export function Control() {
  const { state } = useLive();
  const send = useCommand();
  const blocked = useControlBlock();
  if (!state) return <p className="empty">Đang tải…</p>;
  return (
    <>
      <Alerts />
      <div className="panels">
        {DEVICES.map((id) => <ActuatorPanel key={id} id={id} state={state} />)}
      </div>
      <section className="panel" aria-labelledby="am-thanh">
        <h2 id="am-thanh"><BellRing aria-hidden />Âm thanh trên nhà kính</h2>
        <div className="setting"><div><strong>Báo hiệu bằng còi</strong><p>Kêu khi bật, tắt, bị từ chối và khi có cảnh báo. Từng luật, từng lịch còn có công tắc “Kêu khi chạy” riêng.</p></div>
          <Switch label="Báo hiệu bằng còi" checked={state.nodeSettings?.chimesEnabled ?? false} blocked={blocked} onChange={(chimesEnabled) => void send({ type: "SET_CONFIG", chimesEnabled })} /></div>
        <div className="setting"><div><strong>Tìm nhà kính</strong><p>Phát một đoạn nhạc 5 giây để biết bộ nào đang nối với trang này.</p></div>
          <Action blocked={blocked} onClick={() => void send({ type: "LOCATE" })}>Phát nhạc</Action></div>
      </section>
    </>
  );
}

function ActuatorPanel({ id, state }: { id: ActuatorId; state: SystemState }) {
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
  useEffect(() => { latest.current = sendPower; });
  useEffect(() => {
    if (!isChanging || draft === null) return;
    const t = setTimeout(() => latest.current(draft), SEND_AFTER_MS);
    return () => clearTimeout(t);
  }, [isChanging, draft]);

  const status = !x ? "Chưa rõ" : isPump && pump?.state === "FAULT" ? "Đang báo lỗi" : isOn ? `Đang bật ${shownNow} %` : "Đang tắt";
  const details = [
    isOn && x?.source && `Do ${SOURCE[x.source].toLowerCase()} bật`,
    isPump && isOn && `tự tắt sau ${formatDuration(left(pump?.runRemainingMs))}`,
    cooldown > 0 && mode.mode === "AUTO" && `luật và lịch chờ thêm ${formatDuration(cooldown)} mới bật lại`,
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
        <p className="hint" aria-live="polite">{isChanging ? `Sẽ đổi sang ${shown} % khi bạn ngừng chỉnh 3 giây.` : !isOn ? "Chọn mức rồi bấm Bật." : " "}</p>
      </div>
      <div className="onoff" role="group" aria-label={`Bật hoặc tắt ${ACTUATOR[id]}`}>
        <Action aria-pressed={isOn} blocked={(isOn ? generalBlock : onBlock) ?? powerBlock} onClick={() => sendPower(shown)}>Bật</Action>
        <Action aria-pressed={!!x && !isOn} blocked={generalBlock} onClick={() => { setDraft(null); setSentFor(null); void send({ type: "SET_ACTUATOR", actuator: id, power: 0 }); }}>Tắt</Action>
      </div>
      {isPump && state.nodeSettings && <p className="hint">Mỗi lần bật, bơm tự tắt sau {formatDuration(state.nodeSettings.runLimitS * 1000)}: giới hạn an toàn trong Quản trị.</p>}
      <div className="mode">
        {mode.mode === "AUTO"
          ? <p><strong>Tự động.</strong> Luật và lịch được quyền bật tắt. Bấm Bật hoặc Tắt ở trên thì chuyển sang thủ công.</p>
          : <><p><strong>Thủ công.</strong> {mode.holdOffUntil ? `Trở về tự động sau ${formatDuration(Math.max(0, Date.parse(mode.holdOffUntil) - now))}.` : "Luật và lịch không được đụng vào cho tới khi tắt."}</p>
            <Action blocked={generalBlock} className="small" onClick={() => void toAuto()}>Trả về tự động ngay</Action></>}
      </div>
    </section>
  );
}
