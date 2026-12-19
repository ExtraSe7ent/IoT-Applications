import { AlertTriangle } from "lucide-react";
import { Link } from "wouter";
import { useIsStale, useLive } from "../lib/live.tsx";
import { ALERT } from "../lib/text.ts";

export function Alerts() {
  const { state, link } = useLive();
  const isStale = useIsStale();
  if (!state) return null;
  const alerts = [...state.alerts];
  // Noticed here first when the server is gone.
  if (isStale && state.reading && !alerts.some((a) => a.code === "DATA_STALE")) alerts.push({ code: "DATA_STALE" });
  if (!alerts.length && link !== "DOWN") return null;
  return (
    <ul className="alerts" aria-label="Cảnh báo">
      {link === "DOWN" && <li><AlertTriangle aria-hidden /><div><strong>Mất liên lạc với máy chủ</strong><p>Trang đang tự nối lại. Nhà kính vẫn tự giữ an toàn cho bơm.</p></div></li>}
      {alerts.map((a) => (
        <li key={`${a.code}-${a.ruleId ?? ""}`}>
          <AlertTriangle aria-hidden />
          <div><strong>{ALERT[a.code].title}{a.ruleName && `: ${a.ruleName}`}</strong><p>{ALERT[a.code].detail} {a.code === "RULE_NO_EFFECT" && <Link href="/luat">Mở trang Luật tự động</Link>}</p></div>
        </li>
      ))}
    </ul>
  );
}
