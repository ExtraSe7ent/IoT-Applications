import type { ReadingPoint, SystemState } from "@greenhouse/contract";
import { CloudRain, Lightbulb, Waves } from "lucide-react";
import { Suspense, lazy, useEffect, useState } from "react";
import { Link } from "wouter";
import { Alerts } from "../components/Alerts.tsx";
import { ReadingTile } from "../components/ReadingTile.tsx";
import { TimeChart } from "../components/TimeChart.tsx";
import { api } from "../lib/api.ts";
import { mergeReadings, type ChartPoint } from "../lib/chart.ts";
import { useIsStale, useLive, useNow } from "../lib/live.tsx";
import { SOURCE } from "../lib/text.ts";
import { formatDuration, formatTime } from "../lib/time.ts";

const GreenhouseModel = lazy(() => import("../components/GreenhouseModel.tsx"));
const HOUR = 3600_000;
export const toChart = (p: ReadingPoint, m: "temperature" | "humidity"): ChartPoint => ({ t: Date.parse(p.measuredAt), value: p[m].calibrated, raw: p[m].raw, quality: p[m].quality, reason: p[m].reason });

export function Overview() {
  const { state, link } = useLive();
  const isStale = useIsStale();
  // Drawn in one go: filling it in piece by piece would move buttons under people's fingers.
  if (!state) return <p className="empty">{link === "DOWN" ? "Đang nối máy chủ…" : "Đang tải…"}</p>;
  return (
    <>
      <Alerts />
      <div className="overview">
        <section className="model" aria-label="Mô hình nhà kính">
          <Model state={state} isFaded={isStale || !state.node.isOnline || link === "DOWN"} />
        </section>
        <div className="side">
          <section aria-label="Số đo mới nhất" className="readings">
            <ReadingTile metric="temperature" value={state.reading?.temperature ?? null} isStale={isStale} />
            <ReadingTile metric="humidity" value={state.reading?.humidity ?? null} isStale={isStale} />
            <Freshness />
          </section>
          <Devices state={state} isCurrent={!isStale && state.node.isOnline && link !== "DOWN"} />
        </div>
      </div>
      <LastHour />
    </>
  );
}

function Model({ state, isFaded }: { state: SystemState; isFaded: boolean }) {
  const a = state.actuators;
  const t = state.reading?.temperature.calibrated ?? null, h = state.reading?.humidity.calibrated ?? null;
  const pump = a?.pump.isOn ? a.pump.power : 0, light = a?.ceilingLight.isOn ? a.ceilingLight.power : 0;
  return (
    <>
      <div className="model-view">
      <Suspense fallback={<p className="model-wait">Đang dựng mô hình 3D…</p>}>
        <GreenhouseModel
          state={{ pumpPower: pump, lightPower: light, isFaded, isOnline: state.node.isOnline, hasAlert: state.alerts.some((x) => x.code === "SENSOR_FAULT" || x.code === "PUMP_FAULT"), lines: [t === null ? "--.- C" : `${t.toFixed(1)} C`, h === null ? "-- %" : `${h.toFixed(0)} %`] }}
          description={isFaded ? "Số liệu đã cũ." : `Bơm ${pump ? `đang chạy ${pump} %` : "tắt"}, đèn trần ${light ? `sáng ${light} %` : "tắt"}.`}
        />
      </Suspense>
      </div>
      <p className="model-note">{isFaded ? "Mô hình mờ đi vì chưa có số liệu mới." : "Kéo ngang để xoay. Mô hình chỉ đổi khi nhà kính đã xác nhận."}</p>
    </>
  );
}

function Freshness() {
  const { state } = useLive();
  const now = useNow();
  if (!state?.reading) return <p className="freshness">Chưa nhận được số đo nào.</p>;
  const at = Date.parse(state.reading.measuredAt);
  return <p className="freshness">Đo lúc {formatTime(at)}, {formatDuration(Math.max(0, now - at))} trước{state.reading.isSimulated && " (dữ liệu giả lập)"}</p>;
}

function Devices({ state, isCurrent }: { state: SystemState; isCurrent: boolean }) {
  const a = state.actuators;
  const row = (icon: React.ReactNode, name: string, x: { isOn: boolean; power: number; source: keyof typeof SOURCE | null } | undefined, isManual: boolean) => (
    <li>
      {icon}
      <div><strong>{name}</strong><span>{!x ? "Chưa rõ" : x.isOn ? `Bật ${x.power} %${x.source ? `, do ${SOURCE[x.source].toLowerCase()}` : ""}` : "Tắt"}{!isCurrent && x && " (lần cuối)"}</span></div>
      <span className="tag">{isManual ? "Bằng tay" : "Tự động"}</span>
    </li>
  );
  return (
    <section aria-label="Thiết bị">
      <ul className="devices">
        {row(<Waves aria-hidden className={a?.pump.isOn && isCurrent ? "is-water" : ""} />, "Bơm phun sương", a?.pump, state.modes.pump.mode === "MANUAL")}
        {row(<Lightbulb aria-hidden className={a?.ceilingLight.isOn && isCurrent ? "is-light" : ""} />, "Đèn trần", a?.ceilingLight, state.modes.ceilingLight.mode === "MANUAL")}
        {state.rain && <li><CloudRain aria-hidden /><div><strong>Cảm biến mưa</strong><span>{state.rain.wetPercent >= 50 ? "Ướt" : "Khô"}</span></div></li>}
      </ul>
      <Link href="/dieu-khien" className="button plain">Mở bảng điều khiển</Link>
    </section>
  );
}

function LastHour() {
  const { subscribe, link, serverNow } = useLive();
  const now = useNow();
  const [points, setPoints] = useState<ReadingPoint[]>([]);
  const isLive = link === "LIVE";
  useEffect(() => {
    const load = () => {
      const to = serverNow();
      // Merged, not replaced: a Reading pushed while this request was on its way must stay on the chart.
      api<{ data: ReadingPoint[] }>(`/readings?from=${new Date(to - HOUR).toISOString()}&to=${new Date(to).toISOString()}`).then((r) => setPoints((all) => mergeReadings(all, r.data, serverNow() - HOUR)), () => { /* the banner already says the server is away */ });
    };
    load();
    // A replay belongs earlier in the hour; the merge keeps the list in order of measuring.
    if (isLive) return subscribe((m) => { if (m.type === "READING") setPoints((all) => mergeReadings(all, [m.data], serverNow() - HOUR)); });
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [isLive, subscribe, serverNow]);
  const to = Math.ceil(now / 5_000) * 5_000;
  const range = { from: to - HOUR, to };
  return (
    <section aria-labelledby="gio-qua">
      <div className="section-head"><h2 id="gio-qua">Một giờ qua</h2><Link href="/lich-su">Xem lịch sử</Link></div>
      <div className="charts">
        <TimeChart title="Nhiệt độ" unit="°C" color="var(--temperature)" minSpan={4} points={points.map((p) => toChart(p, "temperature"))} {...range} />
        <TimeChart title="Độ ẩm" unit="%" color="var(--humidity)" minSpan={10} points={points.map((p) => toChart(p, "humidity"))} {...range} />
      </div>
    </section>
  );
}
