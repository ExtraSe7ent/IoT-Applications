import { useState, type FormEvent } from "react";
import { Field } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import type { Me } from "../lib/session.tsx";
import { errorText } from "../lib/text.ts";

export function Login({ onLogin }: { onLogin: (me: Me) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setIsBusy(true); setError(null);
    api<Me>("/sessions", "POST", { username: String(f.get("username")).trim(), password: f.get("password") })
      .then(onLogin, (x: unknown) => { setError(errorText(x)); setIsBusy(false); });
  };
  return (
    <main className="login">
      <form onSubmit={submit}>
        <p className="brand"><img src="/icon.svg" alt="" width="40" height="40" />Nhà kính thông minh</p>
        <h1>Đăng nhập</h1>
        <Field label="Tên đăng nhập">{(p) => <input {...p} name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required />}</Field>
        <Field label="Mật khẩu">{(p) => <input {...p} name="password" type="password" autoComplete="current-password" required />}</Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="submit" className="button primary" disabled={isBusy}>{isBusy ? "Đang kiểm tra…" : "Đăng nhập"}</button>
      </form>
    </main>
  );
}
