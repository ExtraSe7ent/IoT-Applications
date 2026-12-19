import type { ActuatorId, ReadingPoint, SystemState } from "@greenhouse/contract";
import { REPORT_PERIODS_S } from "@greenhouse/contract/constants";
import { CalendarClock, CloudRain, ListChecks, Lightbulb, Sun, MoveHorizontal, Waves } from "lucide-react";
import { Suspense, lazy, useEffect, useState } from "react";
import { Link } from "wouter";
import { Alerts } from "../components/Alerts.tsx";
import { HumidityBar } from "../components/HumidityBar.tsx";
import { ReadingTile } from "../components/ReadingTile.tsx";
import { TimeChart } from "../components/TimeChart.tsx";
import { api } from "../lib/api.ts";
import { mergeReadings, type ChartPoint } from "../lib/chart.ts";
import { useCommand } from "../lib/commands.tsx";
import { useIsStale, useLive, useNow } from "../lib/live.tsx";
import { pumpMinOf } from "../lib/power.ts";
import { useCan } from "../lib/session.tsx";
import { SOURCE, shownPower } from "../lib/text.ts";
import { formatTime } from "../lib/time.ts";
import { useToast } from "../lib/toasts.tsx";
import { useControlBlock } from "../lib/useControlBlock.ts";

const GreenhouseModel = lazy(() => import("../components/GreenhouseModel.tsx"));
const HOUR = 3600_000;
const RANGES: [string, number][] = [["1 giờ", HOUR], ["6 giờ", 6 * HOUR], ["24 giờ", 24 * HOUR]];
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
          <section aria-label="Số đo mới nhất" className={`readings${state.rain ? " has-rain" : ""}`}>
            <ReadingTile metric="temperature" value={state.reading?.temperature ?? null} isStale={isStale} />
            <ReadingTile metric="humidity" value={state.reading?.humidity ?? null} isStale={isStale} />
            {state.rain && (
              <div className={`reading rain${isStale || !state.node.isOnline ? " is-stale" : ""}`}>
                <h2>{state.rain.wetPercent >= 50 ? <CloudRain aria-hidden /> : <Sun aria-hidden />}Mưa</h2>
                <p className="value">{state.rain.wetPercent >= 50 ? "Mưa" : "Khô"}</p>
                {(isStale || !state.node.isOnline) && <p className="raw">Lần cuối</p>}
              </div>
            )}
            <HumidityBar humidity={state.reading?.humidity ?? null} isStale={isStale} />
          </section>
          <Devices state={state} isCurrent={!isStale && state.node.isOnline && link !== "DOWN"} />
        </div>
      </div>
      <Recent state={state} />
    </>
  );
}

function Model({ state, isFaded }: { state: SystemState; isFaded: boolean }) {
  const a = state.actuators;
  const pump = a?.pump.isOn ? a.pump.power : 0, light = a?.ceilingLight.isOn ? a.ceilingLight.power : 0;
  const isFault = (code: string) => state.alerts.some((x) => x.code === code);
  return (
    <div className={`model-view${isFaded ? " is-faded" : ""}`}>
      <Suspense fallback={<p className="model-wait" role="status">Đang tải mô hình 3D…</p>}>
        <GreenhouseModel
          state={{ pumpPower: pump, lightPower: light, isFaded, isOnline: state.node.isOnline, hasAlert: isFault("SENSOR_FAULT") || isFault("PUMP_FAULT"), isPumpFault: isFault("PUMP_FAULT") }}
          description={isFaded ? "Số liệu đã cũ." : `Bơm ${pump ? `đang chạy ${shownPower("pump", pump, pumpMinOf(state))} %` : "tắt"}, đèn trần ${light ? `sáng ${light} %` : "tắt"}.`}
        />
      </Suspense>
      <p className="model-hint">{isFaded ? "Mờ đi vì chưa có số liệu mới" : <><MoveHorizontal aria-hidden />Kéo để xoay</>}</p>
    </div>
  );
}

function Freshness() {
  const { state } = useLive();
  if (!state?.reading) return <p className="freshness">Chưa nhận được số đo nào.</p>;
  return <p className="freshness">Đo lúc {formatTime(state.reading.measuredAt)}{state.reading.isSimulated && " (dữ liệu giả lập)"}</p>;
}

function Devices({ state, isCurrent }: { state: SystemState; isCurrent: boolean }) {
  const a = state.actuators;
  const pumpMin = pumpMinOf(state);
  const row = (id: ActuatorId, icon: React.ReactNode, name: string) => {
    const x = a?.[id];
    return (
      <li>
        {icon}
        <div><strong>{name}</strong><span>{!x ? "Chưa rõ" : x.isOn ? `Bật ${shownPower(id, x.power, pumpMin)} %${x.source ? `, do ${SOURCE[x.source].toLowerCase()}` : ""}` : "Tắt"}{!isCurrent && x && " (lần cuối)"}</span></div>
        <span className="tag">{state.modes[id].mode === "MANUAL" ? "Thủ công" : "Tự động"}</span>
      </li>
    );
  };
  return (
    <section aria-label="Thiết bị">
      <ul className="devices">
        {row("pump", <Waves aria-hidden className={a?.pump.isOn && isCurrent ? "is-water" : ""} />, "Bơm phun sương")}
        {row("ceilingLight", <Lightbulb aria-hidden className={a?.ceilingLight.isOn && isCurrent ? "is-light" : ""} />, "Đèn trần")}
      </ul>
      <h3 className="running-head">Đang chạy</h3>
      {state.running.length === 0 ? <p className="raw running-none">Không có luật hay lịch nào đang chạy.</p> : (
        <ul className="running" aria-label="Luật và lịch đang chạy">
          {state.running.slice(0, 3).map((r) => (
            <li key={`${r.kind}-${r.id}`}>
              {r.kind === "RULE" ? <ListChecks aria-hidden /> : <CalendarClock aria-hidden />}
              <div><strong>{r.name}</strong><span>{r.kind === "RULE" ? "Luật" : "Lịch"} · {r.actuators.map((a) => (a === "pump" ? "bơm" : "đèn trần")).join(", ")}</span></div>
            </li>
          ))}
        </ul>
      )}
      <Link href="/dieu-khien" className="button plain">Mở bảng điều khiển</Link>
    </section>
  );
}

function Recent({ state }: { state: SystemState }) {
  const { subscribe, link, serverNow } = useLive();
  const now = useNow();
  const canAdmin = useCan("ADMIN");
  const [span, setSpan] = useState(HOUR);
  const [points, setPoints] = useState<ReadingPoint[]>([]);
  const isLive = link === "LIVE";
  // Up to 6 hours every Reading is drawn, as the History page does; a day is drawn from one-minute averages.
  const isRaw = span <= 6 * HOUR;
  useEffect(() => {
    let isCurrent = true;
    const load = () => {
      const to = serverNow();
      // Merged, not replaced: a Reading pushed while this request was on its way must stay on the chart.
      api<{ data: ReadingPoint[] }>(`/readings?from=${new Date(to - span).toISOString()}&to=${new Date(to).toISOString()}&resolution=${isRaw ? "RAW" : "MINUTE"}`).then(
        (r) => { if (isCurrent) setPoints((all) => (isRaw ? mergeReadings(all, r.data, serverNow() - span) : r.data)); },
        () => { /* the banner already says the server is away */ },
      );
    };
    load();
    // A replay belongs earlier in the range; the merge keeps the list in order of measuring.
    const stop = isLive && isRaw ? subscribe((m) => { if (m.type === "READING") setPoints((all) => mergeReadings(all, [m.data], serverNow() - span)); }) : null;
    const t = stop ? null : setInterval(load, isRaw ? 30_000 : 60_000);
    return () => { isCurrent = false; stop?.(); if (t) clearInterval(t); };
  }, [isLive, isRaw, span, subscribe, serverNow]);
  const to = Math.ceil(now / 5_000) * 5_000;
  const range = { from: to - span, to };
  return (
    <section aria-labelledby="gan-day">
      <div className="section-head recent-head">
        <h2 id="gan-day">Số đo gần đây</h2>
        <Freshness />
        <fieldset className="choice" aria-label="Khoảng thời gian">
          {RANGES.map(([label, ms]) => <label key={ms}><input type="radio" name="gan-day" checked={span === ms} onChange={() => { setPoints([]); setSpan(ms); }} /><span>{label}</span></label>)}
        </fieldset>
        {canAdmin && <ReportPeriod state={state} />}
        <Link href="/lich-su">Xem lịch sử</Link>
      </div>
      <div className="charts">
        <TimeChart title="Nhiệt độ" unit="°C" color="var(--temperature)" minSpan={4} points={points.map((p) => toChart(p, "temperature"))} {...range} />
        <TimeChart title="Độ ẩm" unit="%" color="var(--humidity)" minSpan={10} points={points.map((p) => toChart(p, "humidity"))} {...range} />
      </div>
      {!isRaw && <p className="hint">Mỗi điểm là trung bình một phút.</p>}
    </section>
  );
}

/** Admin only: how often the greenhouse sends a Reading. Shows the value the greenhouse reports, never the one asked for. */
function ReportPeriod({ state }: { state: SystemState }) {
  const send = useCommand();
  const blocked = useControlBlock();
  const toast = useToast();
  const current = state.node.reportPeriodS;
  const change = (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (blocked) { toast({ tone: "warn", title: "Chưa đổi được chu kỳ gửi số đo", detail: blocked }); return; }
    void send({ type: "SET_CONFIG", reportPeriodS: Number(e.target.value) as (typeof REPORT_PERIODS_S)[number] });
  };
  return (
    <label className="period">
      <span>Chu kỳ gửi số đo</span>
      <select value={current ?? ""} onChange={change}>
        {current === null && <option value="">Chưa rõ</option>}
        {REPORT_PERIODS_S.map((s) => <option key={s} value={s}>{s} giây</option>)}
      </select>
    </label>
  );
}
