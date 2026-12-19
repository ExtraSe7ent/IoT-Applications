import { LogOut } from "lucide-react";
import { Link } from "wouter";
import { PAGES, useLogout } from "../components/Shell.tsx";
import { useCan, useMe } from "../lib/session.tsx";
import { ROLE } from "../lib/text.ts";

export function More({ onLogout }: { onLogout: () => void }) {
  const me = useMe();
  const isAdmin = useCan("ADMIN");
  const logout = useLogout(onLogout);
  return (
    <>
      <p>Đang dùng tài khoản <strong>{me.username}</strong> ({ROLE[me.role]}).</p>
      <ul className="menu">
        {PAGES.filter((p) => !p.isMain && (!p.isAdmin || isAdmin)).map((p) => <li key={p.path}><Link href={p.path}><p.icon aria-hidden />{p.label}</Link></li>)}
        <li><button type="button" onClick={logout}><LogOut aria-hidden />Đăng xuất</button></li>
      </ul>
    </>
  );
}
