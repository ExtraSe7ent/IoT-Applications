import type { MetricValue } from "@greenhouse/contract";
import { AlertTriangle, CircleCheck, CircleSlash, Droplet, Thermometer } from "lucide-react";
import { number, qualityText } from "../lib/text.ts";

const METRIC = { temperature: { name: "Nhiệt độ", unit: "°C", digits: 1 }, /* a DHT11 gives whole percents */ humidity: { name: "Độ ẩm", unit: "%", digits: 0 } };
const ICON = { GOOD: CircleCheck, SUSPECT: AlertTriangle, MISSING: CircleSlash };

export function ReadingTile({ metric, value, isStale }: { metric: "temperature" | "humidity"; value: MetricValue | null; isStale: boolean }) {
  const { name, unit, digits } = METRIC[metric];
  const Icon = isStale ? AlertTriangle : ICON[value?.quality ?? "MISSING"];
  return (
    <div className={`reading ${metric} ${isStale ? "is-stale" : ""}`}>
      <h2>{metric === "temperature" ? <Thermometer aria-hidden /> : <Droplet aria-hidden />}{name}</h2>
      <p className="value">{value?.calibrated == null ? "––" : number(value.calibrated, digits)}<span> {unit}</span></p>
      {value && (
        <p className={`quality ${value.quality.toLowerCase()}`}>
          <Icon aria-hidden />{isStale ? "Đã cũ, không phải hiện tại" : qualityText(value)}
        </p>
      )}
      {value?.raw != null && <p className="raw">Số đo thô {number(value.raw, digits)} {unit}</p>}
    </div>
  );
}
