import type { ActuatorId, ThresholdRule, ThresholdRuleInput } from "@greenhouse/contract";
import { BURST_DEFAULTS, MIN_BAND, SENSOR_RANGE } from "@greenhouse/contract/constants";
import { BellOff, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { BackButton, BurstFields, ChimeField, TargetsField, draftOf, targetsOf, type TargetDraft } from "../components/RuleParts.tsx";
import { Action, Confirm, Field, Status, Switch } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { useLive } from "../lib/live.tsx";
import { pumpMinOf } from "../lib/power.ts";
import { useCan } from "../lib/session.tsx";
import { DEVICES, errorText, fieldErrors, limits, ruleSentence } from "../lib/text.ts";
import { formatDuration } from "../lib/time.ts";
import { useToast } from "../lib/toasts.tsx";
import { useApi } from "../lib/useApi.ts";

export const VIEW_ONLY = "Tài khoản của bạn chỉ được xem. Hãy nhờ Quản trị cấp quyền Người vận hành.";

/** "Mỗi đợt 10 giây, nghỉ 20 giây." for anything that runs the pump. */
export const burstText = (r: { burstS?: number | undefined; restS?: number | undefined }) =>
  `Mỗi đợt ${formatDuration((r.burstS ?? BURST_DEFAULTS.burstS) * 1000)}, nghỉ ${formatDuration((r.restS ?? BURST_DEFAULTS.restS) * 1000)}.`;

export function Rules() {
  const list = useApi<{ data: ThresholdRule[] }>("/rules");
  const { state } = useLive();
  const pumpMin = pumpMinOf(state);
  const blocked = useCan("OPERATOR") ? null : VIEW_ONLY;
  const toast = useToast();
  const [editing, setEditing] = useState<ThresholdRule | "NEW" | null>(null);
  const [deleting, setDeleting] = useState<ThresholdRule | null>(null);
  const rules = list.data?.data ?? [];
  // Each device has at most one threshold rule: say which rule already has it.
  const takenBy = (self: ThresholdRule | null) => Object.fromEntries(DEVICES.flatMap((id) => {
    const other = rules.find((r) => r.id !== self?.id && r.targets.some((t) => t.actuator === id));
    return other ? [[id, `Đã có trong luật “${other.name}”`]] : [];
  })) as Partial<Record<ActuatorId, string>>;
  const isFull = Object.keys(takenBy(null)).length === DEVICES.length;
  const run = (p: Promise<unknown>, done: string) => p.then(() => { toast({ tone: "ok", title: done }); list.reload(); }, (e: unknown) => toast({ tone: "bad", title: "Chưa lưu được", detail: errorText(e) }));
  const close = (saved: boolean) => { setEditing(null); if (saved) list.reload(); };

  return (
    <>
      <p className="lead">Mỗi luật có hai ngưỡng: qua ngưỡng này thì bật, tới ngưỡng kia mới tắt. Khoảng ở giữa giúp thiết bị không bật tắt liên tục.</p>
      {editing === "NEW"
        ? <RuleForm rule={null} taken={takenBy(null)} onClose={close} />
        : !editing && <Action tone="primary" blocked={blocked ?? (isFull ? "Bơm và đèn đều đã có luật. Mỗi thiết bị chỉ có một luật theo ngưỡng, hãy sửa luật đang có." : null)} onClick={() => setEditing("NEW")}><Plus aria-hidden />Thêm luật</Action>}
      <Status isLoading={list.isLoading} error={list.error} isEmpty={!rules.length} retry={list.reload} empty={<p>Chưa có luật nào. Ví dụ: khi độ ẩm dưới 60 % thì bật bơm, lên tới 65 % thì tắt.</p>} />
      <ul className="rules">
        {rules.map((r) => (editing !== "NEW" && editing?.id === r.id
          ? <li key={r.id} className="is-editing"><RuleForm rule={r} taken={takenBy(r)} onClose={close} /></li>
          : (
            <li key={r.id} className="panel">
              <div className="rule-head"><h2>{r.name}</h2><Switch label={`Dùng luật ${r.name}`} checked={r.isEnabled} blocked={blocked} onChange={(isEnabled) => void run(api(`/rules/${r.id}`, "PATCH", { isEnabled }), isEnabled ? `Đã bật luật “${r.name}”` : `Đã tắt luật “${r.name}”`)} /></div>
              <p>{ruleSentence(r, pumpMin)}</p>
              {r.targets.some((t) => t.actuator === "pump") && <p className="hint">{burstText(r)}</p>}
              {!r.chime && <p className="hint quiet"><BellOff aria-hidden />Không kêu khi chạy</p>}
              {r.pausedReason && <p className="notice">Đang tạm dừng: 3 đợt bơm liên tiếp mà độ ẩm không tăng được 2 %. Kiểm tra nước và vòi phun rồi bật lại công tắc ở trên.</p>}
              <div className="row">
                <Action blocked={blocked} className="small" onClick={() => setEditing(r)}><Pencil aria-hidden />Sửa</Action>
                <Action blocked={blocked} className="small" onClick={() => setDeleting(r)}><Trash2 aria-hidden />Xóa</Action>
              </div>
            </li>
          )))}
      </ul>
      {deleting && <Confirm title="Xóa luật này?" confirmLabel="Xóa luật" onClose={() => setDeleting(null)} onConfirm={() => void run(api(`/rules/${deleting.id}`, "DELETE"), `Đã xóa luật “${deleting.name}”`)}>Luật “{deleting.name}” sẽ mất hẳn và ngừng điều khiển ngay.</Confirm>}
    </>
  );
}

function RuleForm({ rule, taken, onClose }: { rule: ThresholdRule | null; taken: Partial<Record<ActuatorId, string>>; onClose: (saved: boolean) => void }) {
  const { state } = useLive();
  const pumpMin = pumpMinOf(state);
  const toast = useToast();
  const start = rule ? limits(rule) : { low: 60, high: 65 };
  const [f, setF] = useState({
    name: rule?.name ?? "", targets: draftOf(rule?.targets, pumpMin, DEVICES.find((id) => !taken[id]) ?? "pump"), metric: rule?.metric ?? ("HUMIDITY" as const), onWhen: rule?.onWhen ?? ("BELOW" as const),
    low: String(start.low), high: String(start.high), burstS: String(rule?.burstS ?? BURST_DEFAULTS.burstS), restS: String(rule?.restS ?? BURST_DEFAULTS.restS), chime: rule?.chime ?? true,
  });
  const [error, setError] = useState<unknown>(null);
  const [isBusy, setIsBusy] = useState(false);
  const set = (c: Partial<typeof f>) => setF((x) => ({ ...x, ...c }));
  const targets = targetsOf(f.targets, pumpMin);
  const hasPump = f.targets.pump !== null;
  const isHumidity = f.metric === "HUMIDITY";
  const unit = isHumidity ? "%" : "°C";
  const range = SENSOR_RANGE[isHumidity ? "humidity" : "temperature"];
  const band = MIN_BAND[f.metric];
  const isBelow = f.onWhen === "BELOW";
  const body: ThresholdRuleInput = {
    name: f.name, isEnabled: rule?.isEnabled ?? true, targets, chime: f.chime, metric: f.metric, onWhen: f.onWhen,
    onAt: Number(isBelow ? f.low : f.high), offAt: Number(isBelow ? f.high : f.low), ...(hasPump ? { burstS: Number(f.burstS), restS: Number(f.restS) } : {}),
  };
  const isBandOk = Number(f.high) - Number(f.low) >= band;
  const problem = !targets.length ? "Chọn ít nhất một thiết bị." : !isBandOk ? `Ngưỡng trên phải cao hơn ngưỡng dưới ít nhất ${band} ${unit}.` : null;
  const errors = fieldErrors(error);
  const title = rule ? "Sửa luật" : "Thêm luật";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setIsBusy(true); setError(null);
    api(rule ? `/rules/${rule.id}` : "/rules", rule ? "PATCH" : "POST", body).then(
      () => { toast({ tone: "ok", title: `Đã lưu luật “${f.name}”` }); onClose(true); },
      (x: unknown) => { setError(x); setIsBusy(false); toast({ tone: "bad", title: "Chưa lưu được luật", detail: errorText(x) }); },
    );
  };
  const choice = <T extends string>(label: string, value: T, options: [T, string][], onChange: (v: T) => void) => (
    <fieldset className="choice"><legend>{label}</legend>{options.map(([v, text]) => <label key={v}><input type="radio" name={label} checked={v === value} onChange={() => onChange(v)} /><span>{text}</span></label>)}</fieldset>
  );
  return (
    <form className="panel form" onSubmit={submit} aria-label={title}>
      <div className="form-head"><BackButton onClick={() => onClose(false)} /><h2>{title}</h2></div>
      <div className="form-body">
        <div className="form-main">
          <Field label="Tên luật" error={errors.name}>{(p) => <input {...p} required maxLength={60} value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Giữ ẩm cho cây" />}</Field>
          <TargetsField draft={f.targets} taken={taken} onChange={(t: TargetDraft) => set({ targets: t })} error={errors.targets ?? errors.power} />
          {choice("Theo dõi", f.metric, [["HUMIDITY", "Độ ẩm"], ["TEMPERATURE", "Nhiệt độ"]], (metric) => set(metric === "HUMIDITY" ? { metric, onWhen: "BELOW", low: "60", high: "65" } : { metric, onWhen: "ABOVE", low: "30", high: "32" }))}
          {choice("Bật khi", f.onWhen, [["BELOW", "Xuống dưới ngưỡng dưới"], ["ABOVE", "Lên trên ngưỡng trên"]], (onWhen) => set({ onWhen }))}
          <div className="grid2">
            <Field label={`Ngưỡng dưới (${unit})`} hint={isBelow ? "Dưới mức này thì bật" : "Xuống tới mức này thì tắt"} error={errors[isBelow ? "onAt" : "offAt"]}>{(p) => <input {...p} type="number" inputMode="decimal" step="0.5" min={range.min} max={range.max} required value={f.low} onChange={(e) => set({ low: e.target.value })} />}</Field>
            <Field label={`Ngưỡng trên (${unit})`} hint={isBelow ? "Lên tới mức này thì tắt" : "Trên mức này thì bật"} error={errors[isBelow ? "offAt" : "onAt"]}>{(p) => <input {...p} type="number" inputMode="decimal" step="0.5" min={range.min} max={range.max} required value={f.high} onChange={(e) => set({ high: e.target.value })} />}</Field>
          </div>
          {hasPump && <BurstFields burstS={f.burstS} restS={f.restS} onChange={set} errors={errors} node={state?.nodeSettings ?? null} />}
        </div>
        <div className="form-side">
          <p className={problem ? "notice" : "sentence"} role="status">{problem ?? ruleSentence(body, pumpMin)}</p>
          <ChimeField checked={f.chime} onChange={(chime) => set({ chime })} />
          <div className="row"><button type="submit" className="button primary" disabled={isBusy}>Lưu luật</button><button type="button" className="button plain" onClick={() => onClose(false)}>Bỏ qua</button></div>
        </div>
      </div>
    </form>
  );
}
