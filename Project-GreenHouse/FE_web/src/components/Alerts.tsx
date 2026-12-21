import { AlertTriangle, X } from "lucide-react";
import { useState } from "react";
import { useIsStale, useLive } from "../lib/live.tsx";
import { ALERT } from "../lib/text.ts";

const CLOSED_KEY = "closed-alerts";

export function Alerts() {
  const { state, link } = useLive();
  const isStale = useIsStale();
  // Closed for this visit only; an alert that clears and comes back later shows again.
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set(JSON.parse(sessionStorage.getItem(CLOSED_KEY) ?? "[]") as string[]));
  const close = (key: string) => { const next = new Set(closed).add(key); setClosed(next); sessionStorage.setItem(CLOSED_KEY, JSON.stringify([...next])); };
  if (!state) return null;
  const alerts = [...state.alerts];
  // Noticed here first when the server is gone.
  if (isStale && state.reading && !alerts.some((a) => a.code === "DATA_STALE")) alerts.push({ code: "DATA_STALE" });
  const keyOf = (a: (typeof alerts)[number]) => `${a.code}-${a.ruleKind ?? ""}${a.ruleId ?? ""}`;
  const live = new Set([...alerts.map(keyOf), "LINK_DOWN"]);
  if ([...closed].some((k) => !live.has(k) || (k === "LINK_DOWN" && link !== "DOWN"))) {
    const kept = [...closed].filter((k) => live.has(k) && (k !== "LINK_DOWN" || link === "DOWN"));
    setClosed(new Set(kept)); sessionStorage.setItem(CLOSED_KEY, JSON.stringify(kept));
  }
  const shown = alerts.filter((a) => !closed.has(keyOf(a)));
  const showLink = link === "DOWN" && !closed.has("LINK_DOWN");
  if (!shown.length && !showLink) return null;
  const closeButton = (key: string, what: string) =>
    <button type="button" className="alert-close" aria-label={`Đóng cảnh báo: ${what}`} onClick={() => close(key)}><X aria-hidden /></button>;
  return (
    <ul className="alerts" aria-label="Cảnh báo">
      {showLink && <li><AlertTriangle aria-hidden /><div><strong>Mất liên lạc với máy chủ</strong><p>Trang đang tự nối lại. Nhà kính vẫn tự giữ an toàn cho bơm.</p></div>{closeButton("LINK_DOWN", "Mất liên lạc với máy chủ")}</li>}
      {shown.map((a) => (
        <li key={keyOf(a)}>
          <AlertTriangle aria-hidden />
          <div><strong>{ALERT[a.code].title}{a.ruleName && `: ${a.ruleKind === "SCHEDULE" ? "lịch" : "luật"} “${a.ruleName}”`}</strong><p>{ALERT[a.code].detail}</p></div>
          {closeButton(keyOf(a), ALERT[a.code].title)}
        </li>
      ))}
    </ul>
  );
}
