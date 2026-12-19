// Pieces shared by the rule form and the schedule form.
import type { ActuatorId, SystemState, Target } from "@greenhouse/contract";
import { LIMITS } from "@greenhouse/contract/constants";
import { ArrowLeft, Lightbulb, Waves } from "lucide-react";
import { DEVICES } from "../lib/text.ts";
import { toPower, toShown } from "../lib/power.ts";
import { useToast } from "../lib/toasts.tsx";
import { Field, Switch } from "./ui.tsx";

export const DEVICE_NAME: Record<ActuatorId, string> = { pump: "Bơm phun sương", ceilingLight: "Đèn trần" };
export const DeviceIcon = ({ id }: { id: ActuatorId }) => (id === "pump" ? <Waves aria-hidden /> : <Lightbulb aria-hidden />);

/** Power as typed, per device; null = the device is not chosen. */
export type TargetDraft = Record<ActuatorId, string | null>;

export const draftOf = (targets: readonly Target[] | undefined, pumpMin: number, fallback: ActuatorId): TargetDraft => {
  const shown = (id: ActuatorId) => { const t = targets?.find((x) => x.actuator === id); return t ? String(id === "pump" ? toShown(t.power, pumpMin) : t.power) : null; };
  return targets ? { pump: shown("pump"), ceilingLight: shown("ceilingLight") } : { pump: fallback === "pump" ? "100" : null, ceilingLight: fallback === "ceilingLight" ? "100" : null };
};
export const targetsOf = (d: TargetDraft, pumpMin: number): Target[] =>
  DEVICES.flatMap((id) => { const v = d[id]; return v === null ? [] : [{ actuator: id, power: id === "pump" ? toPower(Number(v), pumpMin) : Number(v) }]; });

/** Pick one device or both, each with its own power (1–100 as people see it). */
export function TargetsField({ draft, taken, onChange, error }: { draft: TargetDraft; taken: Partial<Record<ActuatorId, string>>; onChange: (d: TargetDraft) => void; error?: string | undefined }) {
  const toast = useToast();
  const toggle = (id: ActuatorId) => {
    if (draft[id] === null && taken[id]) { toast({ id: "blocked", tone: "warn", title: "Chưa chọn được thiết bị này", detail: taken[id] }); return; }
    onChange({ ...draft, [id]: draft[id] === null ? "100" : null });
  };
  return (
    <fieldset className="targets">
      <legend>Thiết bị</legend>
      <p className="hint">Chọn một hoặc cả hai, mỗi thiết bị có công suất riêng.</p>
      {DEVICES.map((id) => {
        const isOn = draft[id] !== null;
        const value = draft[id] ?? "";
        const isValid = !isOn || (/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 100);
        return (
          <div key={id} className={`target ${isOn ? "is-picked" : ""}`}>
            <label className="target-pick">
              <input type="checkbox" checked={isOn} aria-disabled={!isOn && taken[id] ? true : undefined} onChange={() => toggle(id)} />
              <span><DeviceIcon id={id} />{DEVICE_NAME[id]}</span>
            </label>
            {isOn
              ? <span className="power-box"><input type="number" inputMode="numeric" min={1} max={100} step={1} required aria-label={`Công suất ${DEVICE_NAME[id].toLowerCase()} (%)`} aria-invalid={isValid ? undefined : true}
                  value={value} onChange={(e) => onChange({ ...draft, [id]: e.target.value })} />%</span>
              : <span className="hint">{taken[id] ?? "Không dùng"}</span>}
          </div>
        );
      })}
      {error && <p className="field-error">{error}</p>}
    </fieldset>
  );
}

interface BurstProps { burstS: string; restS: string; onChange: (v: { burstS?: string; restS?: string }) => void; errors: Record<string, string>; node: SystemState["nodeSettings"] }
export function BurstFields({ burstS, restS, onChange, errors, node }: BurstProps) {
  const input = (key: "burstS" | "restS", value: string) => (p: object) =>
    <input {...p} type="number" inputMode="numeric" min={LIMITS[key].min} max={LIMITS[key].max} required value={value} onChange={(e) => onChange({ [key]: e.target.value })} />;
  return (
    <fieldset>
      <legend>Bơm chạy từng đợt</legend>
      <p className="hint">Nước cần thời gian lan vào không khí, nên bơm chạy một đợt, nghỉ, rồi xem lại số đo.</p>
      <div className="grid2">
        <Field label="Mỗi đợt chạy (giây)" hint="Tối thiểu 1 giây" error={errors.burstS}>{input("burstS", burstS)}</Field>
        <Field label="Nghỉ giữa các đợt (giây)" hint="Tối thiểu 1 giây" error={errors.restS}>{input("restS", restS)}</Field>
      </div>
      {node && <p className="hint">Bơm tự tắt sau {node.runLimitS} giây mỗi lần chạy và nghỉ ít nhất {node.cooldownS} giây giữa hai lần tự bật: đó là giới hạn an toàn trong Quản trị.</p>}
    </fieldset>
  );
}

export function ChimeField({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="setting">
      <div><strong>Kêu khi chạy</strong><p>Còi trên nhà kính kêu mỗi lần thiết bị được bật hoặc tắt theo đây. Khi tắt còi chung ở trang Điều khiển thì không kêu.</p></div>
      <Switch label="Kêu khi chạy" checked={checked} onChange={onChange} />
    </div>
  );
}

export function BackButton({ onClick }: { onClick: () => void }) {
  return <button type="button" className="button plain small back" onClick={onClick}><ArrowLeft aria-hidden />Quay lại</button>;
}
