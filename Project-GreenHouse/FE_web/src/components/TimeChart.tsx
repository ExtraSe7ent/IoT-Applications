import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fixedAxis, nearest, segments, timeTicks, usualGap, valueAxis, type ChartPoint } from "../lib/chart.ts";
import { number, reasonText } from "../lib/text.ts";
import { formatDateTime, formatDayMonth, formatHourMinute } from "../lib/time.ts";

interface Props { title: string; unit: string; color: string; minSpan: number; points: readonly ChartPoint[]; from: number; to: number; showRaw?: boolean; height?: number; isReloading?: boolean; scale?: readonly [number, number]; fill?: boolean }
const M = { top: 12, right: 16, bottom: 26, left: 44 };

export function TimeChart({ title, unit, color, minSpan, points, from, to, showRaw = false, height = 210, isReloading = false, scale, fill = false }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [fillHeight, setFillHeight] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const id = useId();
  useLayoutEffect(() => {
    const measure = () => { setWidth(Math.max(240, box.current!.clientWidth)); if (fill) setFillHeight(box.current!.clientHeight); };
    measure(); // before the first paint, so the chart never appears in a wrong width
    const ro = new ResizeObserver(measure);
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, [fill]);
  // With `fill`, the chart takes the height its box is given by the page (CSS); until then, or when the box has none, `height`.
  height = fill && fillHeight > 80 ? fillHeight : height;

  const innerW = width - M.left - M.right;
  const innerH = height - M.top - M.bottom;
  const drawn = useMemo(() => {
    const shown = points.map((p) => (showRaw && p.quality === "GOOD" ? { ...p, value: p.raw } : p));
    const values = shown.flatMap((p) => { const v = p.quality === "SUSPECT" ? p.raw : p.value; return v === null ? [] : [v]; });
    const axis = scale ? fixedAxis(values, scale) : valueAxis(values, minSpan);
    const x = (t: number) => M.left + ((t - from) / (to - from)) * innerW;
    const y = (v: number) => M.top + (1 - (v - axis.min) / (axis.max - axis.min)) * innerH;
    const runs = segments(shown, usualGap(points));
    const line = runs.map((r) => r.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.value!).toFixed(1)}`).join("")).join("");
    const lonely = runs.filter((r) => r.length === 1).map((r) => r[0]!);
    return { shown, axis, x, y, line, lonely, suspect: shown.filter((p) => p.quality === "SUSPECT" && p.raw !== null) };
  }, [points, showRaw, minSpan, scale, from, to, innerW, innerH]);
  const { shown, axis, x, y, line, lonely, suspect } = drawn;
  const ticks = timeTicks(from, to, Math.max(2, Math.floor(innerW / 90)));
  const isLong = to - from > 36 * 3600_000;
  const point = active === null ? null : (shown[Math.min(active, shown.length - 1)] ?? null);
  const pointValue = point && (point.quality === "SUSPECT" ? point.raw : point.value);

  const pointText = point && `${formatDateTime(point.t)}: ${pointValue === null ? "không có số đo" : `${number(pointValue)} ${unit}`}${point.quality === "GOOD" ? "" : `, ${reasonText(point.reason)}`}`;

  const move = (clientX: number) => {
    if (!shown.length) return;
    const left = box.current!.getBoundingClientRect().left;
    setActive(nearest(shown, from + ((clientX - left - M.left) / innerW) * (to - from)));
  };
  const key = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, PageUp: -20, PageDown: 20 }[e.key];
    if (e.key === "Escape") return setActive(null);
    if (!step || !shown.length) return;
    e.preventDefault();
    setActive((a) => Math.min(shown.length - 1, Math.max(0, (a ?? shown.length - 1) + (a === null ? 0 : step))));
  };
  const good = shown.filter((p) => p.quality === "GOOD" && p.value !== null).map((p) => p.value!);
  const summary = good.length
    ? `${title}, từ ${formatDateTime(from)} đến ${formatDateTime(to)}. Thấp nhất ${number(good.reduce((a, b) => Math.min(a, b)))}, cao nhất ${number(good.reduce((a, b) => Math.max(a, b)))}, mới nhất ${number(good.at(-1)!)} ${unit}. ${suspect.length} điểm nghi ngờ.`
    : `${title}: chưa có số đo trong khoảng này.`;

  return (
    <figure className="chart" aria-busy={isReloading}>
      <figcaption>
        <span id={id} className="chart-title"><span className="line-key" style={{ background: color }} />{title} ({unit})</span>
        {suspect.length > 0 && <span className="chart-note"><svg width="12" height="11" aria-hidden><path className="suspect" d="M6 1l5 9H1z" /></svg>Số đo nghi ngờ, không dùng để tính</span>}
      </figcaption>
      <div
        ref={box} className={fill ? "chart-plot fill" : "chart-plot"} tabIndex={0} role="slider" aria-labelledby={id} aria-orientation="horizontal" aria-readonly
        aria-valuemin={0} aria-valuemax={Math.max(0, shown.length - 1)} aria-valuenow={Math.max(0, Math.min(active ?? shown.length - 1, shown.length - 1))} aria-valuetext={pointText ?? `${summary} Dùng phím mũi tên để xem từng điểm.`}
        onPointerMove={(e) => move(e.clientX)} onPointerDown={(e) => move(e.clientX)} onPointerLeave={() => setActive(null)} onKeyDown={key} onBlur={() => setActive(null)}
      >
        <svg width={width} height={height} aria-hidden>
          {axis.ticks.map((v) => (
            <g key={v}>
              <line className="grid" x1={M.left} x2={width - M.right} y1={y(v)} y2={y(v)} />
              <text className="tick" x={M.left - 8} y={y(v) + 4} textAnchor="end">{number(v, v % 1 ? 1 : 0)}</text>
            </g>
          ))}
          {ticks.map((t) => <text key={t} className="tick" x={x(t)} y={height - 8} textAnchor="middle">{isLong ? formatDayMonth(t) : formatHourMinute(t)}</text>)}
          <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {lonely.map((p) => <circle key={p.t} cx={x(p.t)} cy={y(p.value!)} r={2.5} fill={color} />)}
          {suspect.map((p, i) => <path key={`${p.t}-${i}`} className="suspect" d={`M${x(p.t)} ${y(p.raw!) - 5}l5 9h-10z`} />)}
          {point && <line className="crosshair" x1={x(point.t)} x2={x(point.t)} y1={M.top} y2={height - M.bottom} />}
          {point && pointValue !== null && point.quality !== "SUSPECT" && <circle className="dot" cx={x(point.t)} cy={y(pointValue)} r={5} fill={color} />}
        </svg>
        {!shown.length && <p className="chart-empty">Chưa có số đo trong khoảng này.</p>}
        {point && (
          <div className="chart-tip" style={{ left: Math.min(Math.max(x(point.t), 90), width - 90) }}>
            <strong>{pointValue === null ? "Không có số đo" : `${number(pointValue)} ${unit}`}</strong>
            <span>{formatDateTime(point.t)}</span>
            {point.quality !== "GOOD" && <span>{point.quality === "SUSPECT" ? "Nghi ngờ: " : ""}{reasonText(point.reason)}</span>}
          </div>
        )}
      </div>
    </figure>
  );
}
