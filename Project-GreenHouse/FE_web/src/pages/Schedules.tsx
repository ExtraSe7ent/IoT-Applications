import type { Day, Schedule, ScheduleInput, ServerSettings } from "@greenhouse/contract";
import { BURST_DEFAULTS, DAYS } from "@greenhouse/contract/constants";
import { BellOff, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { BackButton, BurstFields, ChimeField, TargetsField, draftOf, targetsOf } from "../components/RuleParts.tsx";
import { Action, Confirm, Field, Status, Switch } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { useLive } from "../lib/live.tsx";
import { pumpMinOf } from "../lib/power.ts";
import { useCan } from "../lib/session.tsx";
import { DAY, errorText, fieldErrors, pausedText, scheduleSentence } from "../lib/text.ts";
import { useToast } from "../lib/toasts.tsx";
import { useApi } from "../lib/useApi.ts";
import { VIEW_ONLY, burstText } from "./Rules.tsx";

export function Schedules() {
  const list = useApi<{ data: Schedule[] }>("/schedules");
  const settings = useApi<ServerSettings>("/settings").data;
  const { state } = useLive();
  const pumpMin = pumpMinOf(state);
  const blocked = useCan("OPERATOR") ? null : VIEW_ONLY;
  const toast = useToast();
  const [editing, setEditing] = useState<Schedule | "NEW" | null>(null);
  const [deleting, setDeleting] = useState<Schedule | null>(null);
  const schedules = list.data?.data ?? [];
  const run = (p: Promise<unknown>, done: string) => p.then(() => { toast({ tone: "ok", title: done }); list.reload(); }, (e: unknown) => toast({ tone: "bad", title: "Chưa lưu được", detail: errorText(e) }));
  const close = (saved: boolean) => { setEditing(null); if (saved) list.reload(); };
  return (
    <>
      <p className="lead">Giờ Việt Nam. Lịch chỉ chạy khi máy chủ đang bật; khung giờ đã lỡ sẽ được ghi vào nhật ký chứ không chạy bù.</p>
      {editing === "NEW"
        ? <ScheduleForm schedule={null} onClose={close} />
        : !editing && <Action tone="primary" blocked={blocked} onClick={() => setEditing("NEW")}><Plus aria-hidden />Thêm lịch</Action>}
      <Status isLoading={list.isLoading} error={list.error} isEmpty={!schedules.length} retry={list.reload} empty={<p>Chưa có lịch nào. Ví dụ: Thứ Hai, Thứ Tư, Thứ Sáu từ 03:15 đến 05:45 bật đèn sưởi 80 %.</p>} />
      <ul className="rules">
        {schedules.map((s) => (editing !== "NEW" && editing?.id === s.id
          ? <li key={s.id} className="is-editing"><ScheduleForm schedule={s} onClose={close} /></li>
          : (
            <li key={s.id} className="panel">
              <div className="rule-head"><h2>{s.name}</h2><Switch label={`Dùng lịch ${s.name}`} checked={s.isEnabled} blocked={blocked} onChange={(isEnabled) => void run(api(`/schedules/${s.id}`, "PATCH", { isEnabled }), isEnabled ? `Đã bật lịch “${s.name}”` : `Đã tắt lịch “${s.name}”`)} /></div>
              <p>{scheduleSentence(s, pumpMin)}</p>
              {s.targets.some((t) => t.actuator === "pump") && <p className="hint">{burstText(s)}</p>}
              {!s.chime && <p className="hint quiet"><BellOff aria-hidden />Không kêu khi chạy</p>}
              {s.pausedReason && <p className="notice">{pausedText(s.pausedReason, settings)}</p>}
              <div className="row">
                <Action blocked={blocked} className="small" onClick={() => setEditing(s)}><Pencil aria-hidden />Sửa</Action>
                <Action blocked={blocked} className="small" onClick={() => setDeleting(s)}><Trash2 aria-hidden />Xóa</Action>
              </div>
            </li>
          )))}
      </ul>
      {deleting && <Confirm title="Xóa lịch này?" confirmLabel="Xóa lịch" onClose={() => setDeleting(null)} onConfirm={() => void run(api(`/schedules/${deleting.id}`, "DELETE"), `Đã xóa lịch “${deleting.name}”`)}>Lịch “{deleting.name}” sẽ mất hẳn và ngừng điều khiển ngay.</Confirm>}
    </>
  );
}

function ScheduleForm({ schedule, onClose }: { schedule: Schedule | null; onClose: (saved: boolean) => void }) {
  const { state } = useLive();
  const pumpMin = pumpMinOf(state);
  const toast = useToast();
  const [f, setF] = useState({
    name: schedule?.name ?? "", targets: draftOf(schedule?.targets, pumpMin, null), days: schedule?.days ?? ([] as Day[]), // a new Schedule starts with nothing chosen (2026-12-20)
    start: schedule?.start ?? "06:00", end: schedule?.end ?? "07:00",
    burstS: String(schedule?.burstS ?? BURST_DEFAULTS.burstS), restS: String(schedule?.restS ?? BURST_DEFAULTS.restS), chime: schedule?.chime ?? true,
  });
  const [error, setError] = useState<unknown>(null);
  const [isBusy, setIsBusy] = useState(false);
  const set = (c: Partial<typeof f>) => setF((x) => ({ ...x, ...c }));
  const targets = targetsOf(f.targets, pumpMin);
  const hasPump = f.targets.pump !== null;
  const errors = fieldErrors(error);
  const body: ScheduleInput = {
    name: f.name, isEnabled: schedule?.isEnabled ?? true, targets, chime: f.chime, days: DAYS.filter((d) => f.days.includes(d)), start: f.start, end: f.end,
    ...(hasPump ? { burstS: Number(f.burstS), restS: Number(f.restS) } : {}),
  };
  const problem = !targets.length ? "Chọn ít nhất một thiết bị." : !body.days.length ? "Chọn ít nhất một ngày." : null;
  const title = schedule ? "Sửa lịch" : "Thêm lịch";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (problem) { toast({ tone: "bad", title: "Chưa lưu được lịch", detail: problem }); return; }
    setIsBusy(true); setError(null);
    api(schedule ? `/schedules/${schedule.id}` : "/schedules", schedule ? "PATCH" : "POST", body).then(
      () => { toast({ tone: "ok", title: `Đã lưu lịch “${f.name}”` }); onClose(true); },
      (x: unknown) => { setError(x); setIsBusy(false); toast({ tone: "bad", title: "Chưa lưu được lịch", detail: errorText(x) }); },
    );
  };
  return (
    <form className="panel form" onSubmit={submit} aria-label={title}>
      <div className="form-head"><BackButton onClick={() => onClose(false)} /><h2>{title}</h2></div>
      <div className="form-body">
        <div className="form-main">
          <Field label="Tên lịch" error={errors.name}>{(p) => <input {...p} required maxLength={60} value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Chiếu sáng buổi sớm" />}</Field>
          <TargetsField draft={f.targets} taken={{}} onChange={(t) => set({ targets: t })} error={errors.targets ?? errors.power} />
          <fieldset className="choice"><legend>Ngày bắt đầu</legend>
            {DAYS.map((d) => <label key={d}><input type="checkbox" checked={f.days.includes(d)} onChange={(e) => set({ days: e.target.checked ? [...f.days, d] : f.days.filter((x) => x !== d) })} /><span>{DAY[d]}</span></label>)}
            {errors.days && <p className="field-error">{errors.days}</p>}
          </fieldset>
          <div className="grid2">
            <Field label="Từ" error={errors.start}>{(p) => <input {...p} type="time" required value={f.start} onChange={(e) => set({ start: e.target.value })} />}</Field>
            <Field label="Đến" hint={f.end < f.start ? "Kết thúc vào hôm sau" : undefined} error={errors.end}>{(p) => <input {...p} type="time" required value={f.end} onChange={(e) => set({ end: e.target.value })} />}</Field>
          </div>
          {hasPump && <BurstFields burstS={f.burstS} restS={f.restS} onChange={set} errors={errors} node={state?.nodeSettings ?? null} />}
        </div>
        <div className="form-side">
          <p className={problem ? "notice" : "sentence"} role="status">{problem ?? scheduleSentence(body, pumpMin)}</p>
          <ChimeField checked={f.chime} onChange={(chime) => set({ chime })} />
          <div className="row"><button type="submit" className="button primary" disabled={isBusy}>Lưu lịch</button><button type="button" className="button plain" onClick={() => onClose(false)}>Bỏ qua</button></div>
        </div>
      </div>
    </form>
  );
}
