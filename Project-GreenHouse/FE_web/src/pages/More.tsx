import { Bell, BellOff, LogOut } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { PAGES, useLogout } from "../components/Shell.tsx";
import { api } from "../lib/api.ts";
import { useCan, useMe } from "../lib/session.tsx";
import { errorText } from "../lib/text.ts";
import { useToast } from "../lib/toasts.tsx";
import { ROLE } from "../lib/text.ts";

export function More({ onLogout }: { onLogout: () => void }) {
  const me = useMe();
  const isAdmin = useCan("ADMIN");
  const logout = useLogout(onLogout);
  const phone = (window as { GreenhouseApp?: PhoneApp }).GreenhouseApp;
  return (
    <>
      <p>Đang dùng tài khoản <strong>{me.username}</strong> ({ROLE[me.role]}).</p>
      <ul className="menu">
        {PAGES.filter((p) => !p.isMain && (!p.isAdmin || isAdmin)).map((p) => <li key={p.path}><Link href={p.path}><p.icon aria-hidden />{p.label}</Link></li>)}
        {phone && <PhoneAlerts app={phone} />}
        <li><button type="button" onClick={logout}><LogOut aria-hidden />Đăng xuất</button></li>
      </ul>
    </>
  );
}

/** Given by the Android app only (FE_android, WatchService); the web in a browser never shows this item. */
interface PhoneApp { start(token: string): void; stop(): void; isWatching(): boolean }

function PhoneAlerts({ app }: { app: PhoneApp }) {
  const toast = useToast();
  const [isOn, setIsOn] = useState(() => app.isWatching());
  const toggle = async () => {
    if (isOn) {
      app.stop(); setIsOn(false);
      toast({ tone: "ok", title: "Đã tắt thông báo trên điện thoại" });
      return;
    }
    try {
      const { token } = await api<{ token: string }>("/watch-tokens", "POST");
      app.start(token); setIsOn(true);
      toast({ tone: "ok", title: "Đã bật thông báo", detail: "Điện thoại báo cả khi đã đóng app." });
    } catch (e) {
      toast({ tone: "bad", title: "Chưa bật được thông báo", detail: errorText(e) });
    }
  };
  const Icon = isOn ? BellOff : Bell;
  return <li><button type="button" onClick={() => void toggle()}><Icon aria-hidden />{isOn ? "Tắt thông báo trên điện thoại" : "Bật thông báo trên điện thoại"}</button></li>;
}
