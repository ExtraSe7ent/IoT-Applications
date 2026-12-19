import { LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { errorText } from "../lib/text.ts";
import { useToast } from "../lib/toasts.tsx";

interface ActionProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> { blocked?: string | null | undefined; tone?: "primary" | "danger" | "plain" }
/** A button that cannot be used right now stays pressable and says why, instead of going silently grey. */
export function Action({ blocked, tone = "plain", className = "", onClick, children, ...rest }: ActionProps) {
  const toast = useToast();
  return (
    <button
      type="button" {...rest} className={`button ${tone} ${className}`} aria-disabled={blocked ? true : undefined} title={blocked ?? undefined}
      onClick={(e) => { if (blocked) { e.preventDefault(); toast({ id: "blocked", tone: "warn", title: "Chưa làm được việc này", detail: blocked }); } else onClick?.(e); }}
    >{children}</button>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | undefined; children: (p: { id: string; "aria-describedby": string | undefined; "aria-invalid": true | undefined }) => ReactNode }) {
  const id = useId();
  const described = error ? `${id}-e` : hint ? `${id}-h` : undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({ id, "aria-describedby": described, "aria-invalid": error ? true : undefined })}
      {hint && !error && <p id={`${id}-h`} className="hint">{hint}</p>}
      {error && <p id={`${id}-e`} className="field-error">{error}</p>}
    </div>
  );
}

export function Switch({ label, checked, blocked, onChange }: { label: string; checked: boolean; blocked?: string | null; onChange: (v: boolean) => void }) {
  const toast = useToast();
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={label} aria-disabled={blocked ? true : undefined} className="switch"
      onClick={() => (blocked ? toast({ id: "blocked", tone: "warn", title: "Chưa làm được việc này", detail: blocked }) : onChange(!checked))}
    ><span /></button>
  );
}

export function Confirm({ title, children, confirmLabel, onConfirm, onClose }: { title: string; children: ReactNode; confirmLabel: string; onConfirm: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { ref.current!.showModal(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onClose={onClose}>
      <h2 id={id}>{title}</h2>
      <p>{children}</p>
      <div className="row end">
        <button type="button" className="button plain" onClick={() => ref.current!.close()}>Không</button>
        <button type="button" className="button danger" onClick={() => { onConfirm(); ref.current!.close(); }}>{confirmLabel}</button>
      </div>
    </dialog>
  );
}

/** What a list shows while it has nothing to show. */
export function Status({ isLoading, error, isEmpty, empty, retry }: { isLoading: boolean; error: unknown; isEmpty: boolean; empty: ReactNode; retry: () => void }) {
  if (error) return <div className="empty" role="alert"><p>{errorText(error)}</p><button type="button" className="button plain" onClick={retry}>Tải lại</button></div>;
  if (isLoading && isEmpty) return <p className="empty"><LoaderCircle aria-hidden className="spin" /> Đang tải…</p>;
  if (isEmpty) return <div className="empty">{empty}</div>;
  return null;
}
