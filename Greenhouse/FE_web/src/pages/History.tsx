import type { MetricValue, ReadingPoint } from "@greenhouse/contract";
import { Download } from "lucide-react";
import { useMemo, useState } from "react";
import { TimeChart } from "../components/TimeChart.tsx";
import { Field, Status } from "../components/ui.tsx";
import { useLive } from "../lib/live.tsx";
import { number, qualityText } from "../lib/text.ts";
import { formatDateTime, fromLocalInput, toLocalInput } from "../lib/time.ts";
import { useApi } from "../lib/useApi.ts";
import { toChart } from "./Overview.tsx";

const HOUR = 3600_000;
const PRESETS: [string, number][] = [["1 giờ", HOUR], ["6 giờ", 6 * HOUR], ["24 giờ", 24 * HOUR], ["7 ngày", 168 * HOUR]];
const ROWS = 100;

export function History() {
  const { serverNow } = useLive();
  const [range, setRange] = useState(() => { const to = serverNow(); return { from: to - HOUR, to, preset: HOUR as number | null }; });
  const [showRaw, setShowRaw] = useState(false);
  const isRaw = range.to - range.from <= 6 * HOUR;
  const query = `from=${new Date(range.from).toISOString()}&to=${new Date(range.to).toISOString()}`;
  const isValid = range.to > range.from;
  const { data, error, isLoading, reload } = useApi<{ data: ReadingPoint[] }>(isValid ? `/readings?${query}&resolution=${isRaw ? "RAW" : "MINUTE"}` : null);
  const points = useMemo(() => data?.data ?? [], [data]);
  const temperature = useMemo(() => points.map((p) => toChart(p, "temperature")), [points]);
  const humidity = useMemo(() => points.map((p) => toChart(p, "humidity")), [points]);
  const pick = (ms: number) => { const to = serverNow(); setRange({ from: to - ms, to, preset: ms }); reload(); };
  const custom = (key: "from" | "to") => (e: React.ChangeEvent<HTMLInputElement>) => { const t = fromLocalInput(e.target.value); if (!Number.isNaN(t)) setRange((r) => ({ ...r, [key]: t, preset: null })); };
  const chart = { from: range.from, to: range.to, showRaw, isReloading: isLoading, height: 240 };
  const cell = (m: MetricValue, unit: string) => <>{m.calibrated === null ? (m.raw === null ? "––" : `(${number(m.raw)} ${unit})`) : `${number(m.calibrated)} ${unit}`}{m.quality !== "GOOD" && <span className="hint"> {qualityText(m)}</span>}</>;
  return (
    <>
      <div className="filters">
        <fieldset className="choice"><legend>Khoảng thời gian</legend>{PRESETS.map(([label, ms]) => <label key={ms}><input type="radio" name="khoang" checked={range.preset === ms} onChange={() => { /* a click is also what the arrow keys send; it picks again, so the range can be refreshed */ }} onClick={() => pick(ms)} /><span>{label}</span></label>)}</fieldset>
        <Field label="Từ">{(p) => <input {...p} type="datetime-local" value={toLocalInput(range.from)} onChange={custom("from")} />}</Field>
        <Field label="Đến" error={isValid ? undefined : "Phải sau giờ bắt đầu"}>{(p) => <input {...p} type="datetime-local" value={toLocalInput(range.to)} onChange={custom("to")} />}</Field>
        <a className="button plain" href={`/api/readings/export?${query}`} download><Download aria-hidden />Tải CSV</a>
      </div>
      <label className="check"><input type="checkbox" checked={showRaw} onChange={(e) => setShowRaw(e.target.checked)} />Vẽ số đo thô thay cho giá trị đã lọc</label>
      <p className="hint">{isRaw ? "Mỗi điểm là một lần đo." : "Mỗi điểm là trung bình một phút."} File CSV luôn có đủ từng lần đo.</p>
      {error ? <Status isLoading={false} error={error} isEmpty empty={null} retry={reload} /> : (
        <div className="charts stacked">
          <TimeChart title="Nhiệt độ" unit="°C" color="var(--temperature)" minSpan={4} points={temperature} {...chart} />
          <TimeChart title="Độ ẩm" unit="%" color="var(--humidity)" minSpan={10} points={humidity} {...chart} />
        </div>
      )}
      {points.length > 0 && (
        <details>
          <summary>Xem dạng bảng ({Math.min(ROWS, points.length)} dòng mới nhất trong {points.length.toLocaleString("vi-VN")})</summary>
          <table><thead><tr><th scope="col">Đo lúc</th><th scope="col">Nhiệt độ</th><th scope="col">Độ ẩm</th><th scope="col">Ghi chú</th></tr></thead>
            <tbody>{points.slice(-ROWS).reverse().map((p, i) => <tr key={`${p.measuredAt}-${i}`}><td data-label="Đo lúc">{formatDateTime(p.measuredAt)}</td><td data-label="Nhiệt độ">{cell(p.temperature, "°C")}</td><td data-label="Độ ẩm">{cell(p.humidity, "%")}</td><td data-label="Ghi chú">{[p.isReplay && "Gửi bù", p.isSimulated && "Giả lập"].filter(Boolean).join(", ")}</td></tr>)}</tbody></table>
        </details>
      )}
    </>
  );
}
