import type { NodeSettings, Role, ServerSettings, User } from "@greenhouse/contract";
import { CHECK_GRACE_S, LIMITS, ROLES } from "@greenhouse/contract/constants";
import { useState, type FormEvent } from "react";
import { Action, Confirm, Field, Status, Switch } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { useCommand } from "../lib/commands.tsx";
import { useLive } from "../lib/live.tsx";
import { useMe } from "../lib/session.tsx";
import { ROLE, errorText, fieldErrors, noEffectText, noHeatText } from "../lib/text.ts";
import { formatDateTime } from "../lib/time.ts";
import { useToast } from "../lib/toasts.tsx";
import { useApi } from "../lib/useApi.ts";
import { useControlBlock } from "../lib/useControlBlock.ts";

export function Admin() { return <div className="admin"><div className="admin-col"><NodeForm /><Users /></div><div className="admin-col"><ServerForm /><MaintenanceLock /></div></div>; }

/** The Maintenance Lock: on stops everything and leaves control to admins only; off restarts nothing. */
function MaintenanceLock() {
  const { state } = useLive();
  const toast = useToast();
  const [isAsking, setIsAsking] = useState(false);
  const m = state?.maintenance ?? null;
  const put = (isOn: boolean) => api<{ isStopSent: boolean }>("/maintenance", "PUT", { isOn }).then(
    (r) => toast(isOn
      ? { tone: "ok", title: "Đã bật khóa bảo trì", detail: r.isStopSent ? "Đã tắt mọi thiết bị, luật và lịch." : "Đã tắt luật và lịch. Nhà kính chưa kết nối: thiết bị của nó tự tắt khi hết thời hạn." }
      : { tone: "ok", title: "Đã tắt khóa bảo trì", detail: "Mọi người điều khiển lại được. Luật và lịch vẫn tắt cho tới khi có người bật lại." }),
    (e: unknown) => toast({ tone: "bad", title: "Chưa đổi được khóa bảo trì", detail: errorText(e) }),
  );
  return (
    <section className="panel" aria-label="Khóa bảo trì">
      <div className="setting"><div><strong>Khóa bảo trì</strong><p>{m ? `Đang bật từ ${formatDateTime(m.since)}, bởi ${m.by}.` : "Dùng khi nâng cấp máy chủ, broker hoặc nhà kính."} Khi bật: tắt mọi thiết bị, tắt mọi luật và lịch; chỉ Quản trị được điều khiển. Khi tắt: mọi người dùng lại bình thường, không có gì tự bật lại.</p></div>
        <Switch label="Khóa bảo trì" checked={m !== null} onChange={(isOn) => (isOn ? setIsAsking(true) : void put(false))} /></div>
      {isAsking && <Confirm title="Bật khóa bảo trì?" confirmLabel="Bật khóa bảo trì" onClose={() => setIsAsking(false)} onConfirm={() => void put(true)}>Mọi thiết bị sẽ tắt, mọi luật và lịch sẽ tắt. Người vận hành không điều khiển được cho tới khi bạn tắt khóa.</Confirm>}
    </section>
  );
}

function NodeForm() {
  const { state } = useLive();
  const send = useCommand();
  const blocked = useControlBlock();
  const [draft, setDraft] = useState<Partial<NodeSettings>>({});
  const now = { ...state?.nodeSettings };
  const value = (k: keyof typeof draft) => String(draft[k] ?? now[k] ?? "");
  const set = (k: keyof typeof draft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [k]: e.target.value === "" ? undefined : Number(e.target.value) }));
  // Only what differs from what the Node reports is sent.
  const changed = Object.fromEntries(Object.entries(draft).filter(([k, v]) => v !== undefined && v !== now[k as keyof typeof now]));
  const submit = (e: FormEvent) => { e.preventDefault(); void send({ type: "SET_CONFIG", ...changed } as never).then(() => setDraft({})); };
  const num = (k: "runLimitS" | "cooldownS", label: string, min: number, max: number, hint: string) => (
    <Field label={label} hint={hint}>{(p) => <input {...p} type="number" inputMode="numeric" min={min} max={max} value={value(k)} onChange={set(k)} />}</Field>
  );
  return (
    <form className="panel form" onSubmit={submit} aria-labelledby="node">
      <h2 id="node">Giới hạn an toàn trên nhà kính</h2>
      <p className="hint">Nhà kính tự lưu và tự giữ các giới hạn này, kể cả khi mất mạng. {!state?.nodeSettings && "Đang chờ nhà kính gửi giá trị hiện tại."}</p>
      <div className="grid2">
        {num("runLimitS", "Bơm chạy tối đa khi luật, lịch bật (giây)", LIMITS.runLimitS.min, LIMITS.runLimitS.max, `${LIMITS.runLimitS.min}–${LIMITS.runLimitS.max} giây mỗi lần; bật tay không bị giới hạn`)}
        {num("cooldownS", "Bơm nghỉ tối thiểu (giây)", LIMITS.cooldownS.min, LIMITS.cooldownS.max, `${LIMITS.cooldownS.min}–${LIMITS.cooldownS.max} giây giữa hai lần`)}
      </div>
      <Action type="submit" tone="primary" blocked={blocked ?? (Object.keys(changed).length ? null : "Chưa có gì thay đổi.")}>Gửi xuống nhà kính</Action>
    </form>
  );
}

const SERVER_FIELDS: { key: "holdOffMinutes" | "manualLeaseS" | "staleS" | "temperatureOffset" | "humidityOffset" | "noEffectBursts" | "noEffectRise" | "heatCheckMinutes" | "heatRise"; label: string; min: number; max: number; step: number; hint: string }[] = [
  { key: "holdOffMinutes", label: "Giữ thủ công sau khi tắt (phút)", min: 1, max: 120, step: 1, hint: "Sau thời gian này thiết bị trở về tự động" },
  { key: "manualLeaseS", label: "Kiểm tra kết nối mỗi (giây)", min: LIMITS.connectionCheckS.min, max: LIMITS.connectionCheckS.max, step: 1, hint: `${LIMITS.connectionCheckS.min}–${LIMITS.connectionCheckS.max} giây. Bơm, đèn sưởi (bật tay, luật, lịch): máy chủ không gia hạn quá thời gian này (cộng ${CHECK_GRACE_S} giây dư) thì nhà kính tự tắt. Mất mạng thì luật, lịch tắt sau 30 giây` },
  { key: "staleS", label: "Số đo bị coi là cũ sau (giây)", min: 10, max: 600, step: 1, hint: "Tự nới ra nếu nhà kính gửi thưa hơn" },
  { key: "temperatureOffset", label: "Hiệu chỉnh nhiệt độ (°C)", min: -10, max: 10, step: 0.1, hint: "Cộng thêm vào số đo, tính từ nhiệt kế chuẩn" },
  { key: "humidityOffset", label: "Hiệu chỉnh độ ẩm (%)", min: -20, max: 20, step: 0.1, hint: "Cộng thêm vào số đo, tính từ ẩm kế chuẩn" },
  { key: "noEffectBursts", label: "Số lượt bơm liên tiếp không có tác dụng", min: 2, max: 10, step: 1, hint: "2–10 lượt. Luật độ ẩm và lịch bơm tự dừng sau chừng này lượt" },
  { key: "noEffectRise", label: "Độ ẩm phải tăng ít nhất (%)", min: 1, max: 20, step: 1, hint: "1–20 %. Tăng ít hơn thì lượt bơm bị coi là không có tác dụng" },
  { key: "heatCheckMinutes", label: "Chờ đèn sưởi làm ấm (phút)", min: 2, max: 60, step: 1, hint: "2–60 phút. Luật nhiệt độ và lịch đèn tự dừng nếu chừng này phút nhiệt độ không tăng" },
  { key: "heatRise", label: "Nhiệt độ phải tăng ít nhất (°C)", min: 1, max: 10, step: 1, hint: "1–10 °C. Tăng ít hơn thì đèn sưởi bị coi là không làm ấm" },
];

function ServerForm() {
  const { data, error, isLoading, reload } = useApi<ServerSettings>("/settings");
  const toast = useToast();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<unknown>(null);
  const save = (patch: object) => api("/settings", "PATCH", patch).then(
    () => { setProblem(null); setDraft({}); toast({ tone: "ok", title: "Đã lưu cài đặt máy chủ" }); reload(); }, (e: unknown) => { setProblem(e); toast({ tone: "bad", title: "Chưa lưu được cài đặt", detail: errorText(e) }); });
  const errors = fieldErrors(problem);
  if (!data) return <Status isLoading={isLoading} error={error} isEmpty empty={null} retry={reload} />;
  const changed = Object.fromEntries(SERVER_FIELDS.filter((f) => draft[f.key] !== undefined && Number(draft[f.key]) !== data[f.key]).map((f) => [f.key, Number(draft[f.key])]));
  return (
    <form className="panel form" aria-labelledby="server" onSubmit={(e) => { e.preventDefault(); void save(changed); }}>
      <h2 id="server">Cài đặt máy chủ</h2>
      <div className="grid2">
        {SERVER_FIELDS.map((f) => <Field key={f.key} label={f.label} hint={f.hint} error={errors[f.key]}>{(p) => <input {...p} type="number" inputMode="decimal" required min={f.min} max={f.max} step={f.step} value={draft[f.key] ?? String(data[f.key])} onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))} />}</Field>)}
      </div>
      <Action type="submit" tone="primary" blocked={Object.keys(changed).length ? null : "Chưa có gì thay đổi."}>Lưu cài đặt</Action>
      <div className="setting"><div><strong>Tự dừng luật và lịch khi bơm không có tác dụng</strong><p>Sau {noEffectText(data.noEffectBursts, data.noEffectRise)}. Nên tắt khi bơm chỉ chạy tuần hoàn, không phun sương thật.</p></div>
        <Switch label="Tự dừng luật và lịch khi bơm không có tác dụng" checked={data.noEffectCheckEnabled} onChange={(v) => void save({ noEffectCheckEnabled: v })} /></div>
      <div className="setting"><div><strong>Tự dừng luật và lịch khi đèn sưởi không làm ấm</strong><p>Khi {noHeatText(data.heatCheckMinutes, data.heatRise)}: tắt đèn và dừng luật nhiệt độ hoặc lịch đang bật nó. Nên tắt khi đèn chỉ dùng để chiếu sáng.</p></div>
        <Switch label="Tự dừng luật và lịch khi đèn sưởi không làm ấm" checked={data.heatCheckEnabled} onChange={(v) => void save({ heatCheckEnabled: v })} /></div>
    </form>
  );
}

function Users() {
  const me = useMe();
  const toast = useToast();
  const { data, error, isLoading, reload } = useApi<{ data: User[] }>("/users");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [changing, setChanging] = useState<string | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const [query, setQuery] = useState("");
  const run = (p: Promise<unknown>, done: string) => p.then(() => { toast({ tone: "ok", title: done }); setProblem(null); reload(); return true; }, (e: unknown) => { setProblem(e); toast({ tone: "bad", title: "Chưa làm được", detail: errorText(e) }); return false; });
  const errors = fieldErrors(problem);
  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, f = new FormData(form), username = String(f.get("username"));
    void run(api("/users", "POST", { username, password: f.get("password"), role: f.get("role") }), `Đã tạo tài khoản ${username}`).then((ok) => { if (ok) form.reset(); });
  };
  const changePassword = (username: string) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void run(api(`/users/${username}`, "PATCH", { password: new FormData(e.currentTarget).get("password") }), `Đã đổi mật khẩu của ${username}`).then((ok) => { if (ok) setChanging(null); });
  };
  const roles = ROLES.map((r) => <option key={r} value={r}>{ROLE[r]}</option>);
  const q = query.trim().toLowerCase();
  const shown = data?.data.filter((u) => !q || u.username.includes(q) || ROLE[u.role].toLowerCase().includes(q)) ?? [];
  return (
    <>
    <section className="panel" aria-labelledby="users">
      <h2 id="users">Tài khoản</h2>
      <Field label="Tìm theo tên hoặc vai trò">{(p) => <input {...p} type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoCapitalize="none" autoComplete="off" spellCheck={false} />}</Field>
      <Status isLoading={isLoading} error={error} isEmpty={!data} empty={null} retry={reload} />
      {data && q && !shown.length && <p className="empty">Không có tài khoản nào khớp “{query.trim()}”.</p>}
      <ul className="users">
        {shown.map((u) => (
          <li key={u.username}>
            <div><strong>{u.username}</strong>{u.username === me.username && " (bạn)"}<p className="hint">Tạo lúc {formatDateTime(u.createdAt)}</p></div>
            <select aria-label={`Vai trò của ${u.username}`} value={u.role} onChange={(e) => void run(api(`/users/${u.username}`, "PATCH", { role: e.target.value as Role }), `${u.username} giờ là ${ROLE[e.target.value as Role]}`)}>{roles}</select>
            <button type="button" className="button plain small" aria-expanded={changing === u.username} onClick={() => setChanging(changing === u.username ? null : u.username)}>Đổi mật khẩu</button>
            <button type="button" className="button plain small" onClick={() => setDeleting(u.username)}>Xóa</button>
            {changing === u.username && (
              <form className="inline" onSubmit={changePassword(u.username)}>
                <Field label={`Mật khẩu mới cho ${u.username}`} hint="8–128 ký tự. Mọi thiết bị đang đăng nhập sẽ phải đăng nhập lại.">{(p) => <input {...p} name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required />}</Field>
                <button type="submit" className="button primary small">Lưu mật khẩu</button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </section>
    <form className="panel form" onSubmit={add} aria-labelledby="add-user">
      <h2 id="add-user">Thêm tài khoản</h2>
      <div className="grid3">
        <Field label="Tên đăng nhập" hint="Chữ thường không dấu, số" error={errors.username}>{(p) => <input {...p} name="username" required minLength={2} maxLength={32} pattern="[a-z0-9][a-z0-9._\-]+" autoCapitalize="none" autoComplete="off" spellCheck={false} />}</Field>
        <Field label="Mật khẩu" hint="8–128 ký tự" error={errors.password}>{(p) => <input {...p} name="password" type="password" required minLength={8} maxLength={128} autoComplete="new-password" />}</Field>
        <Field label="Vai trò">{(p) => <select {...p} name="role" defaultValue="VIEWER">{roles}</select>}</Field>
      </div>
      <button type="submit" className="button primary">Tạo tài khoản</button>
    </form>
    {deleting && <Confirm title="Xóa tài khoản này?" confirmLabel="Xóa tài khoản" onClose={() => setDeleting(null)} onConfirm={() => void run(api(`/users/${deleting}`, "DELETE"), `Đã xóa tài khoản ${deleting}`)}>Người dùng {deleting} sẽ bị đăng xuất ngay. Nhật ký việc họ đã làm vẫn được giữ.</Confirm>}
    </>
  );
}
