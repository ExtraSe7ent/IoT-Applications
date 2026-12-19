import type { ActuatorId, SystemState } from "@greenhouse/contract";
import { BellRing, Lightbulb, Waves } from "lucide-react";
import { useState } from "react";
import { Alerts } from "../components/Alerts.tsx";
import { Action, Switch } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { useCommand } from "../lib/commands.tsx";
import { useIsStale, useLive, useNow } from "../lib/live.tsx";
import { ACTUATOR, SOURCE, errorText, reasonText } from "../lib/text.ts";
import { formatDuration } from "../lib/time.ts";
import { useToast } from "../lib/toasts.tsx";
import { useControlBlock } from "../lib/useControlBlock.ts";

export function Control() {
  const { state } = useLive();
  const send = useCommand();
  const blocked = useControlBlock();
  if (!state) return <p className="empty">Đang tải…</p>;
  return (
    <>
      <Alerts />
      <div className="panels">
        <ActuatorPanel id="pump" state={state} />
        <ActuatorPanel id="ceilingLight" state={state} />
      </div>
      <section className="panel" aria-labelledby="am-thanh">
        <h2 id="am-thanh"><BellRing aria-hidden />Âm thanh trên nhà kính</h2>
        <div className="setting"><div><strong>Báo hiệu bằng còi</strong><p>Kêu khi bật, tắt, bị từ chối và khi có cảnh báo.</p></div>
          <Switch label="Báo hiệu bằng còi" checked={state.nodeSettings?.chimesEnabled ?? false} blocked={blocked} onChange={(chimesEnabled) => void send({ type: "SET_CONFIG", chimesEnabled })} /></div>
        <div className="setting"><div><strong>Tìm nhà kính</strong><p>Phát một đoạn nhạc 5 giây để biết bộ nào đang nối với trang này.</p></div>
          <Action blocked={blocked} onClick={() => void send({ type: "LOCATE" })}>Phát nhạc</Action></div>
      </section>
    </>
  );
}

const NAME = { pump: "Bơm phun sương", ceilingLight: "Đèn trần" };

function ActuatorPanel({ id, state }: { id: ActuatorId; state: SystemState }) {
  const send = useCommand();
  const toast = useToast();
  const isStale = useIsStale();
  const now = useNow();
  const generalBlock = useControlBlock();
  const isPump = id === "pump";
  const min = isPump ? (state.nodeSettings?.pumpMinPower ?? 60) : 1;
  const x = state.actuators?.[id];
  const pump = state.actuators?.pump;
  const isOn = x?.isOn ?? false;
  const mode = state.modes[id];

  // What the person is choosing; NaN while the number box is empty.
  const [draft, setDraft] = useState<number | null>(null);
  const power = draft ?? Math.max(min, isOn ? x!.power : 100);
  const isPowerOk = Number.isInteger(power) && power >= min && power <= 100;
  const powerBlock = isPowerOk ? null : `${isPump ? "Bơm" : "Đèn trần"} cần từ ${min} đến 100 %. Muốn ${isPump ? "dừng bơm" : "tắt đèn"} thì bấm Tắt.`;
  const sliderPower = Math.min(100, Math.max(min, Number.isNaN(power) ? min : power));
  const quick = isPump ? [...new Set([min, 80, 100])].filter((v) => v >= min) : [25, 50, 75, 100];
  const [confirmed, setConfirmed] = useState(x?.power);
  if (confirmed !== x?.power) { setConfirmed(x?.power); if (isOn) setDraft(null); }

  // What is left was true at serverTime; count down from there.
  const receivedAt = Date.parse(state.serverTime);
  const left = (ms: number | null | undefined) => Math.max(0, Math.ceil(((ms ?? 0) - Math.max(0, now - receivedAt)) / 1000) * 1000);
  const cooldown = isPump ? left(pump?.cooldownRemainingMs) : 0;
  const pending = state.pendingCommands.some((c) => c.source === "MANUAL" && (c.actuator === id || c.type === "STOP_ALL"));
  const onBlock = generalBlock ?? (pending ? "Lệnh trước đang chờ nhà kính trả lời." : isPump && pump?.state === "FAULT" ? `Bơm đang khóa: ${reasonText(pump.faultReason)}.`
    : cooldown > 0 ? `Bơm đang nghỉ giữa hai lần chạy, còn ${formatDuration(cooldown)}.` : null);

  const status = !x ? "Chưa rõ" : isPump && pump?.state === "FAULT" ? "Đang báo lỗi" : isOn ? `Đang bật ${x.power} %` : "Đang tắt";
  const details = [
    isOn && x?.source && `Do ${SOURCE[x.source].toLowerCase()} bật`,
    isPump && isOn && `tự tắt sau ${formatDuration(left(pump?.runRemainingMs))}`,
    cooldown > 0 && `nghỉ thêm ${formatDuration(cooldown)}`,
    isStale && "theo số liệu lần cuối",
  ].filter(Boolean).join(", ");
  const toAuto = () => api(`/actuators/${id}/mode`, "PUT", { mode: "AUTO" }).then(
    () => toast({ tone: "ok", title: `${NAME[id]}: đã trả về tự động` }), (e: unknown) => toast({ tone: "bad", title: "Chưa đổi được chế độ", detail: errorText(e) }));

  return (
    <section className={`panel actuator ${isOn && !isStale ? "is-on" : ""} ${id}`} aria-labelledby={`${id}-ten`}>
      <h2 id={`${id}-ten`}>{isPump ? <Waves aria-hidden /> : <Lightbulb aria-hidden />}{NAME[id]}</h2>
      <p className="actuator-state">{status}</p>
      <p className="actuator-detail">{details ? `${details}.` : " "}</p>
      <div className="slider">
        <label htmlFor={`${id}-power`}>Công suất</label>
        <span className="power-box">
          <input type="number" inputMode="numeric" min={min} max={100} step={1} aria-label={`Công suất ${ACTUATOR[id]} (%)`} aria-invalid={isPowerOk ? undefined : true}
            value={Number.isNaN(power) ? "" : power} onChange={(e) => setDraft(e.target.value === "" ? NaN : Number(e.target.value))} />%
        </span>
        <input id={`${id}-power`} type="range" min={min} max={100} step={1} value={sliderPower} onChange={(e) => setDraft(Number(e.target.value))} style={{ "--fill": `${((sliderPower - min) / (100 - min)) * 100}%` } as React.CSSProperties} />
        <div className="quick" role="group" aria-label="Chọn nhanh công suất">
          {quick.map((v) => <button key={v} type="button" className="button plain small" aria-pressed={power === v} onClick={() => setDraft(v)}>{v} %</button>)}
        </div>
        {isPump && <p className="hint">Bơm cần ít nhất {min} % mới quay nổi.</p>}
      </div>
      <div className="row">
        {(!isOn || (draft !== null && draft !== x!.power)) && <Action tone="primary" blocked={(isOn ? generalBlock : onBlock) ?? powerBlock} onClick={() => void send({ type: "SET_ACTUATOR", actuator: id, power })}>{isOn ? (isPowerOk ? `Đổi sang ${power} %` : "Đổi công suất") : "Bật"}</Action>}
        <Action blocked={generalBlock} tone={isOn ? "danger" : "plain"} onClick={() => void send({ type: "SET_ACTUATOR", actuator: id, power: 0 })}>Tắt</Action>
      </div>
      <div className="mode">
        {mode.mode === "AUTO"
          ? <p><strong>Tự động.</strong> Luật và lịch được quyền bật tắt. Bấm nút ở trên thì chuyển sang bằng tay.</p>
          : <><p><strong>Bằng tay.</strong> {mode.holdOffUntil ? `Trở về tự động sau ${formatDuration(Math.max(0, Date.parse(mode.holdOffUntil) - now))}.` : "Luật và lịch không được đụng vào cho tới khi tắt."}</p>
            <Action blocked={generalBlock} className="small" onClick={() => void toAuto()}>Trả về tự động ngay</Action></>}
      </div>
    </section>
  );
}
