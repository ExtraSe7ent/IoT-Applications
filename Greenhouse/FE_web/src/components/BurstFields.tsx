import type { SystemState } from "@greenhouse/contract";
import { BURST_DEFAULTS, LIMITS } from "@greenhouse/contract/constants";
import { Field } from "./ui.tsx";

interface Props { burstS: string; restS: string; onChange: (v: { burstS?: string; restS?: string }) => void; errors: Record<string, string>; node: SystemState["nodeSettings"] }
export function BurstFields({ burstS, restS, onChange, errors, node }: Props) {
  const runLimit = node?.runLimitS ?? BURST_DEFAULTS.burstS, cooldown = node?.cooldownS ?? 10;
  return (
    <fieldset>
      <legend>Bơm chạy từng đợt</legend>
      <p className="hint">Nước cần thời gian lan vào không khí, nên bơm chạy một đợt ngắn, nghỉ, rồi xem lại số đo.</p>
      <div className="grid2">
        <Field label="Mỗi đợt chạy (giây)" hint={`${LIMITS.runLimitS.min}–${runLimit} giây`} error={errors.burstS}>{(p) => <input {...p} type="number" inputMode="numeric" min={LIMITS.runLimitS.min} max={runLimit} required value={burstS} onChange={(e) => onChange({ burstS: e.target.value })} />}</Field>
        <Field label="Nghỉ giữa các đợt (giây)" hint={`${cooldown}–${LIMITS.restS.max} giây`} error={errors.restS}>{(p) => <input {...p} type="number" inputMode="numeric" min={cooldown} max={LIMITS.restS.max} required value={restS} onChange={(e) => onChange({ restS: e.target.value })} />}</Field>
      </div>
    </fieldset>
  );
}
