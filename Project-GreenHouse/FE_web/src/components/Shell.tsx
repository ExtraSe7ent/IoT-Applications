import { CalendarClock, ChartLine, House, ListTree, LogOut, Menu, OctagonX, ScrollText, Settings, SlidersHorizontal, Wrench, type LucideIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { api } from "../lib/api.ts";
import { useCommand } from "../lib/commands.tsx";
import { useLive, useNow } from "../lib/live.tsx";
import { useCan, useMe } from "../lib/session.tsx";
import { ROLE, errorText } from "../lib/text.ts";
import { formatDay, formatTime } from "../lib/time.ts";
import { useToast } from "../lib/toasts.tsx";
import { useControlBlock } from "../lib/useControlBlock.ts";
import { Action } from "./ui.tsx";

export const PAGES: { path: string; label: string; short?: string; icon: LucideIcon; isAdmin?: boolean; isMain?: boolean }[] = [
  { path: "/", label: "Tổng quan", icon: House, isMain: true },
  { path: "/dieu-khien", label: "Điều khiển", icon: SlidersHorizontal, isMain: true },
  { path: "/luat", label: "Luật tự động", short: "Luật", icon: ListTree, isMain: true },
  { path: "/lich", label: "Lịch hẹn giờ", short: "Lịch", icon: CalendarClock, isMain: true },
  { path: "/lich-su", label: "Lịch sử đo", icon: ChartLine },
  { path: "/nhat-ky", label: "Nhật ký", icon: ScrollText, isAdmin: true },
  { path: "/quan-tri", label: "Quản trị", icon: Settings, isAdmin: true },
];

export function useLogout(onLogout: () => void) {
  const toast = useToast();
  return () => { api("/sessions/current", "DELETE").then(onLogout, (e: unknown) => toast({ tone: "bad", title: "Chưa đăng xuất được", detail: errorText(e) })); };
}

/** Shown to everyone on every page while an admin has the Maintenance Lock on; it cannot be closed. */
function MaintenanceBanner() {
  const { state } = useLive();
  const m = state?.maintenance;
  if (!m) return null;
  return (
    <ul className="alerts" aria-label="Bảo trì">
      <li><Wrench aria-hidden /><div><strong>Đang khóa bảo trì</strong><p>Bật lúc {formatTime(m.since)}, {formatDay(m.since)} bởi {m.by}. Chỉ Quản trị được điều khiển; số đo vẫn cập nhật.</p></div></li>
    </ul>
  );
}

export function Shell({ children, onLogout }: { children: ReactNode; onLogout: () => void }) {
  const me = useMe();
  const isAdmin = useCan("ADMIN");
  const canOperate = useCan("OPERATOR");
  const send = useCommand();
  const blocked = useControlBlock();
  const [path] = useLocation();
  const logout = useLogout(onLogout);
  const main = useRef<HTMLElement>(null);
  const title = path === "/them" ? "Thêm" : PAGES.find((p) => p.path === path)?.label ?? "Tổng quan";
  const isFirst = useRef(true);
  useEffect(() => {
    document.title = `${title} · Nhà kính thông minh`;
    // After a page change, screen readers and the keyboard continue from the new page.
    if (isFirst.current) isFirst.current = false; else { main.current?.focus(); window.scrollTo(0, 0); }
  }, [title]);
  const pages = PAGES.filter((p) => !p.isAdmin || isAdmin);
  const link = (p: { path: string; label: string; icon: LucideIcon }, isCurrent = path === p.path) => (
    <Link key={p.path} href={p.path} aria-current={isCurrent ? "page" : undefined}><p.icon aria-hidden /><span>{p.label}</span></Link>
  );
  return (
    <div className="shell">
      <a className="skip" href="#noi-dung">Tới nội dung chính</a>
      <aside className="sidebar">
        <p className="brand"><img src="/icon.svg" alt="" width="32" height="32" />Nhà kính thông minh</p>
        <nav aria-label="Các trang">{pages.map((p) => link(p))}</nav>
        <div className="account"><p><strong>{me.username}</strong><br />{ROLE[me.role]}</p><button type="button" className="icon-button" aria-label="Đăng xuất" title="Đăng xuất" onClick={logout}><LogOut aria-hidden /></button></div>
      </aside>
      <header className="topbar">
        <Connection />
        <Clock />
        {canOperate && <Action tone="danger" blocked={blocked} onClick={() => void send({ type: "STOP_ALL" })}><OctagonX aria-hidden />Dừng tất cả</Action>}
      </header>
      <main id="noi-dung" ref={main} tabIndex={-1}><MaintenanceBanner /><h1>{title}</h1>{children}</main>
      <nav className="tabbar" aria-label="Các trang chính">
        {pages.filter((p) => p.isMain).map((p) => link({ ...p, label: p.short ?? p.label }))}
        {link({ path: "/them", label: "Thêm", icon: Menu }, path === "/them" || !pages.some((p) => p.isMain && p.path === path))}
      </nav>
    </div>
  );
}

type Link = ["ok" | "bad" | "unknown", string];
/** Server, broker and greenhouse each with its own light. A part the page cannot hear about is "không rõ", never shown as down or up. */
function Connection() {
  const { state, link } = useLive();
  const server: Link = link === "DOWN" ? ["bad", state ? "mất liên lạc" : "đang nối"] : state ? ["ok", "trực tuyến"] : ["unknown", "đang nối"];
  const broker: Link = server[0] !== "ok" ? ["unknown", "không rõ"] : state!.isBrokerConnected ? ["ok", "trực tuyến"] : ["bad", "mất kết nối"];
  const node: Link = broker[0] !== "ok" ? ["unknown", "không rõ"] : state!.node.isOnline ? ["ok", "trực tuyến"]
    : ["bad", state!.node.lastSeenAt ? `ngoại tuyến lúc ${formatTime(state!.node.lastSeenAt)}` : "ngoại tuyến"];
  const parts: [string, Link][] = [["Máy chủ", server], ["Broker", broker], ["Nhà kính", node]];
  return (
    <p className="connection" role="status">
      {parts.map(([name, [tone, text]]) => <span key={name} className={tone} title={`${name}: ${text}`}><span aria-hidden className="led" />{name}<span className="sr-only">: {text}</span></span>)}
    </p>
  );
}

function Clock() {
  const now = useNow();
  const [weekday, date] = formatDay(now).split(", ");
  return <p className="clock"><span><span className="weekday">{weekday}, </span>{date}</span> – <strong>{formatTime(now)}</strong></p>;
}
