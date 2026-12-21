import { AlertTriangle, Check, LoaderCircle, OctagonX, X } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

export interface Toast {
  id: string;
  tone: "busy" | "ok" | "warn" | "bad";
  title: string;
  detail?: string | undefined;
  action?: { label: string; run: () => void } | undefined;
}
type Show = (t: Omit<Toast, "id"> & { id?: string }) => void;
const ToastContext = createContext<Show>(() => {});
export const useToast = () => useContext(ToastContext);

const SHOW_MS = { busy: 30_000, ok: 5_000, warn: 12_000, bad: 12_000 };
const MAX_SHOWN = 4;
const ICON = { busy: LoaderCircle, ok: Check, warn: AlertTriangle, bad: OctagonX };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timers = useRef(new Map<string, number>());
  const dismiss = useCallback((id: string) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((all) => all.filter((t) => t.id !== id));
  }, []);
  /** A Toast with the id of one on screen replaces it, so one Command keeps one Toast. */
  const show = useCallback<Show>((t) => {
    const toast = { ...t, id: t.id ?? crypto.randomUUID() };
    clearTimeout(timers.current.get(toast.id));
    // One that offers an action stays until the person decides.
    if (!toast.action) timers.current.set(toast.id, window.setTimeout(() => dismiss(toast.id), SHOW_MS[toast.tone]));
    setToasts((all) => {
      if (all.some((x) => x.id === toast.id)) return all.map((x) => (x.id === toast.id ? toast : x));
      const next = [...all, toast];
      // Too many: the oldest goes first, but one still waiting for a decision stays while others can go.
      while (next.length > MAX_SHOWN) { const i = next.findIndex((x) => !x.action); next.splice(i === -1 ? 0 : i, 1); }
      return next;
    });
  }, [dismiss]);
  const list = useMemo(() => toasts.map((t) => {
    const Icon = ICON[t.tone];
    return (
      <li key={t.id} className={`toast toast-${t.tone}`}>
        <Icon aria-hidden className={t.tone === "busy" ? "spin" : undefined} />
        <div>
          <p className="toast-title">{t.title}{t.tone === "ok" && <span className="sr-only">: đã xong</span>}{t.tone === "busy" && <span className="sr-only">: đang gửi</span>}</p>
          {t.detail && <p>{t.detail}</p>}
          {t.action && <button type="button" className="button small" onClick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</button>}
        </div>
        <button type="button" className="icon-button" aria-label="Đóng thông báo" onClick={() => dismiss(t.id)}><X aria-hidden /></button>
      </li>
    );
  }), [toasts, dismiss]);
  return (
    <ToastContext value={show}>
      {children}
      <div role="status"><ul className="toasts" aria-label="Thông báo">{list}</ul></div>
    </ToastContext>
  );
}
