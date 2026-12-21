import type { ActuatorId, ReadingPoint, Schedule, SystemState, ThresholdRule } from "@greenhouse/contract";
import { ACTUATOR_IDS, REPORT_PERIODS_S } from "@greenhouse/contract/constants";
import { CalendarClock, CloudRain, Hand, ListChecks, MoveHorizontal, Sun } from "lucide-react";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Alerts } from "../components/Alerts.tsx";
import { HumidityBar } from "../components/HumidityBar.tsx";
import { ReadingTile } from "../components/ReadingTile.tsx";
import { DEVICE_NAME } from "../components/RuleParts.tsx";
import { TimeChart } from "../components/TimeChart.tsx";
import { api } from "../lib/api.ts";
import { mergeReadings, type ChartPoint } from "../lib/chart.ts";
import { useCommand } from "../lib/commands.tsx";
import { useIsStale, useLive, useNow } from "../lib/live.tsx";
import { pumpMinOf } from "../lib/power.ts";
import { useCan } from "../lib/session.tsx";
import { ACTUATOR, DAY, number, shownPower } from "../lib/text.ts";
import { formatTime } from "../lib/time.ts";
import { useToast } from "../lib/toasts.tsx";
import { useControlBlock } from "../lib/useControlBlock.ts";
import { useApi } from "../lib/useApi.ts";

const GreenhouseModel = lazy(() => import("../components/GreenhouseModel.tsx"));
const HOUR = 3600_000;
const RANGES: [string, number][] = [["10 phút", HOUR / 6], ["30 phút", HOUR / 2], ["1 giờ", HOUR], ["6 giờ", 6 * HOUR], ["24 giờ", 24 * HOUR]];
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
                <h2>{state.rain.wetPercent >= 50 ? <CloudRain aria-hidden /> : <Sun aria-hidden />}Thời tiết</h2>
                <p className="value">{state.rain.wetPercent >= 50 ? "Mưa" : "Khô"}</p>
                {(isStale || !state.node.isOnline) && <p className="raw">Lần cuối</p>}
              </div>
            )}
            <HumidityBar humidity={state.reading?.humidity ?? null} isStale={isStale} />
          </section>
          <Running state={state} />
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
          description={isFaded ? "Số liệu đã cũ." : `Bơm ${pump ? `đang chạy ${shownPower("pump", pump, pumpMinOf(state))} %` : "tắt"}, đèn sưởi ${light ? `sáng ${light} %` : "tắt"}.`}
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

/** Both Overview charts use the whole 0–100 scale (°C and %), so a small wobble does not look like a big swing. */
const FULL = [0, 100] as const;

interface Item { key: string; kind: "MANUAL" | "RULE" | "SCHEDULE"; name: string; status: string }
const KIND = { MANUAL: "Thủ công", RULE: "Luật", SCHEDULE: "Lịch" } as const;

/** What is on: devices a person switched on by hand first, then Schedules and Rules driving a device, then the other enabled ones, each in the automation's order (Manual › Schedule › Rule); three show, the rest scroll. */
function Running({ state }: { state: SystemState }) {
  const rules = useApi<{ data: ThresholdRule[] }>("/rules");
  const schedules = useApi<{ data: Schedule[] }>("/schedules");
  // Stop All switches every Rule and Schedule off; the modes change with it, so read the lists again then.
  const modes = JSON.stringify(state.modes);
  const { reload: reloadRules } = rules, { reload: reloadSchedules } = schedules;
  const seenModes = useRef(modes);
  useEffect(() => {
    if (seenModes.current === modes) return;
    seenModes.current = modes; reloadRules(); reloadSchedules();
  }, [modes, reloadRules, reloadSchedules]);
  const devices = (ids: readonly ActuatorId[]) => ids.map((a) => ACTUATOR[a]).join(", ");
  // A device on in MANUAL mode, as the greenhouse last confirmed it.
  const manual: Item[] = ACTUATOR_IDS.flatMap((id) => {
    const a = state.actuators?.[id];
    if (!a?.isOn || state.modes[id].mode !== "MANUAL") return [];
    return [{ key: `MANUAL-${id}`, kind: "MANUAL", name: DEVICE_NAME[id], status: `công suất ${shownPower(id, a.power, pumpMinOf(state))} %` }];
  });
  const RANK = { SCHEDULE: 0, RULE: 1 } as const; // same order as the automation: Manual › Schedule › Rule
  const running: Item[] = [...state.running].sort((a, b) => RANK[a.kind] - RANK[b.kind]).map((r) => ({ key: `${r.kind}-${r.id}`, kind: r.kind, name: r.name, status: `đang bật ${devices(r.actuators)}` }));
  const isRunning = (kind: Item["kind"], id: number) => state.running.some((r) => r.kind === kind && r.id === id);
  const waiting: Item[] = [
    ...(schedules.data?.data ?? []).filter((s) => s.isEnabled && !isRunning("SCHEDULE", s.id)).map((s): Item => ({
      key: `SCHEDULE-${s.id}`, kind: "SCHEDULE", name: s.name,
      status: `chờ ${s.days.length === 7 ? "mỗi ngày" : s.days.map((d) => DAY[d]).join(", ")}, ${s.start} – ${s.end}`,
    })),
    ...(rules.data?.data ?? []).filter((r) => r.isEnabled && !isRunning("RULE", r.id)).map((r): Item => {
      const unit = r.metric === "HUMIDITY" ? " %" : " °C";
      return { key: `RULE-${r.id}`, kind: "RULE", name: r.name, status: `chờ ${r.metric === "HUMIDITY" ? "độ ẩm" : "nhiệt độ"} ${r.onWhen === "BELOW" ? "dưới" : "trên"} ${number(r.onAt, r.onAt % 1 ? 1 : 0)}${unit}` };
    }),
  ];
  const items = [...manual, ...running, ...waiting];
  const isLoaded = rules.data !== null && schedules.data !== null;
  return (
    <section aria-labelledby="dang-chay">
      <h2 id="dang-chay" className="running-head">Đang chạy</h2>
      {items.length === 0 ? (isLoaded && <p className="raw">Không có thiết bị, yêu cầu nào đang bật.</p>) : (
        <ul className="running" aria-label="Những gì đang bật">
          {items.map((r) => (
            <li key={r.key}>
              {r.kind === "MANUAL" ? <Hand aria-hidden /> : r.kind === "RULE" ? <ListChecks aria-hidden /> : <CalendarClock aria-hidden />}
              <div title={`${r.name} – ${r.status}`}><strong>{r.name}</strong><span>{KIND[r.kind]} · {r.status}</span></div>
            </li>
          ))}
        </ul>
      )}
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
      </div>
      <div className="charts">
        <TimeChart title="Nhiệt độ" unit="°C" color="var(--temperature)" scale={FULL} height={250} fill minSpan={4} points={points.map((p) => toChart(p, "temperature"))} {...range} />
        <TimeChart title="Độ ẩm" unit="%" color="var(--humidity)" scale={FULL} height={250} fill minSpan={10} points={points.map((p) => toChart(p, "humidity"))} {...range} />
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
