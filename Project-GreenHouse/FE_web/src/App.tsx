import { useCallback, useEffect, useState } from "react";
import { Redirect, Route, Switch } from "wouter";
import { Shell } from "./components/Shell.tsx";
import { ApiError, SESSION_ENDED, api } from "./lib/api.ts";
import { CommandProvider } from "./lib/commands.tsx";
import { LiveProvider } from "./lib/live.tsx";
import { SessionContext, type Me } from "./lib/session.tsx";
import { errorText } from "./lib/text.ts";
import { ToastProvider, useToast } from "./lib/toasts.tsx";
import { Admin } from "./pages/Admin.tsx";
import { Control } from "./pages/Control.tsx";
import { History } from "./pages/History.tsx";
import { Login } from "./pages/Login.tsx";
import { Logs } from "./pages/Logs.tsx";
import { More } from "./pages/More.tsx";
import { Overview } from "./pages/Overview.tsx";
import { Rules } from "./pages/Rules.tsx";
import { Schedules } from "./pages/Schedules.tsx";

export function App() { return <ToastProvider><Gate /></ToastProvider>; }

function Gate() {
  const toast = useToast();
  const [me, setMe] = useState<Me | null | "LOADING">("LOADING");
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(() => {
    api<Me>("/me").then((m) => { setMe(m); setProblem(null); }, (e: unknown) => { if (e instanceof ApiError && e.status === 401) { setMe(null); setProblem(null); } else setProblem(errorText(e)); });
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    const onEnd = () => setMe((m) => { if (m && m !== "LOADING") toast({ id: "session", tone: "warn", title: "Đã hết phiên đăng nhập", detail: "Hãy đăng nhập lại để tiếp tục." }); return null; });
    window.addEventListener(SESSION_ENDED, onEnd);
    return () => window.removeEventListener(SESSION_ENDED, onEnd);
  }, [toast]);

  if (problem) return <main className="center"><p>{problem}</p><button type="button" className="button primary" onClick={load}>Thử lại</button></main>;
  if (me === "LOADING") return <main className="center" aria-busy="true"><p>Đang mở…</p></main>;
  if (!me) return <Login onLogin={setMe} />;
  return (
    <SessionContext value={me}>
      <LiveProvider>
        <CommandProvider>
          <Shell onLogout={() => setMe(null)}>
            <Switch>
              <Route path="/" component={Overview} />
              <Route path="/dieu-khien" component={Control} />
              <Route path="/luat" component={Rules} />
              <Route path="/lich" component={Schedules} />
              <Route path="/lich-su" component={History} />
              {me.role === "ADMIN" && <Route path="/nhat-ky" component={Logs} />}
              <Route path="/them">{() => <More onLogout={() => setMe(null)} />}</Route>
              {me.role === "ADMIN" && <Route path="/quan-tri" component={Admin} />}
              <Route><Redirect to="/" /></Route>
            </Switch>
          </Shell>
        </CommandProvider>
      </LiveProvider>
    </SessionContext>
  );
}
