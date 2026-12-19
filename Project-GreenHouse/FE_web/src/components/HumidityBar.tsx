import type { MetricValue, ThresholdRule } from "@greenhouse/contract";
import { Leaf } from "lucide-react";
import { useApi } from "../lib/useApi.ts";
import { limits, number } from "../lib/text.ts";

// Where today's humidity sits against the Rule that waters: below its low limit the Pump starts ("Khô"),
// above its high limit the Pump stops ("Ẩm"), in between nothing changes ("Phù hợp"). Shown only.
export function HumidityBar({ humidity, isStale }: { humidity: MetricValue | null; isStale: boolean }) {
  const rules = useApi<{ data: ThresholdRule[] }>("/rules");
  const rule = rules.data?.data.find((r) => r.isEnabled && r.metric === "HUMIDITY" && r.targets.some((t) => t.actuator === "pump"));
  const v = humidity?.quality === "GOOD" ? humidity.calibrated : null;
  const body = () => {
    if (!rules.data) return null;
    if (!rule) return <p className="raw">Chưa có luật độ ẩm nào đang bật để so sánh.</p>;
    if (v === null) return <p className="raw">Chưa có số đo độ ẩm tốt.</p>;
    const { low, high } = limits(rule);
    const zone = v < low ? "Khô" : v > high ? "Ẩm" : "Phù hợp";
    const pct = (x: number) => Math.min(100, Math.max(0, x));
    return (
      <>
        <div className="dryness-bar" role="meter" aria-labelledby="do-am-kk" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-valuetext={`${number(v, 0)} %, ${zone}`}
          style={{ "--low": `${pct(low)}%`, "--high": `${pct(high)}%` } as React.CSSProperties}>
          <span className="dot" style={{ left: `${pct(v)}%` }} />
        </div>
        <p className="dryness-scale" aria-hidden style={{ gridTemplateColumns: `${pct(low)}fr ${pct(high) - pct(low)}fr ${100 - pct(high)}fr` }}><span>Khô</span><span>Phù hợp</span><span>Ẩm</span></p>
        <p className="raw">Theo luật “{rule.name}”: dưới {number(low, 0)} % là khô, trên {number(high, 0)} % là ẩm.</p>
      </>
    );
  };
  return (
    <div className={`dryness${isStale ? " is-stale" : ""}`}>
      <div className="dryness-head">
        <span className="dryness-icon" aria-hidden><Leaf /></span>
        <h2 id="do-am-kk">Độ ẩm không khí</h2>
        {isStale && <span className="tag">Số đo cũ</span>}
      </div>
      {body()}
    </div>
  );
}
