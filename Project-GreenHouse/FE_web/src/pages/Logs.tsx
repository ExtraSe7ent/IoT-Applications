import type { AuditEntry, CommandRecord, DecisionEntry, EventEntry, Page, RejectedMessage } from "@greenhouse/contract";
import { useState, type ReactNode } from "react";
import { Status } from "../components/ui.tsx";
import { useLive } from "../lib/live.tsx";
import { pumpMinOf } from "../lib/power.ts";
import { useCan } from "../lib/session.tsx";
import { ACTUATOR, DECISION, OUTCOME, SOURCE, describeCommand, eventText, number, reasonText, rejectionText } from "../lib/text.ts";
import { formatDateTime } from "../lib/time.ts";
import { useApi } from "../lib/useApi.ts";

interface Column<T> { head: string; cell: (row: T, pumpMin: number) => ReactNode }
interface Tab { id: string; label: string; isAdmin?: boolean; view: ReactNode }

function inputsText(d: DecisionEntry): string {
  const i = d.inputs;
  const parts: string[] = [];
  const unit = i.metric === "TEMPERATURE" ? "°C" : "%";
  if (typeof i.value === "number") parts.push(`đo được ${number(i.value)} ${unit}${typeof i.ageS === "number" ? ` (${i.ageS} giây trước)` : ""}`);
  else if (i.metric) parts.push("không có số đo dùng được");
  if (typeof i.onAt === "number") parts.push(`ngưỡng bật ${i.onAt}, ngưỡng tắt ${i.offAt} ${unit}`);
  if (typeof i.burstS === "number") parts.push(`chạy ${i.burstS} giây rồi nghỉ ${i.restS} giây`);
  if (typeof i.baseline === "number") parts.push(`trước lượt đầu ${number(i.baseline)} %`);
  if (typeof i.start === "string") parts.push(`khung giờ ${formatDateTime(i.start)} đến ${formatDateTime(String(i.end))}`);
  return parts.join("; ");
}
const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const VERB: Record<string, string> = { POST: "Thêm", PATCH: "Sửa", PUT: "Đổi", DELETE: "Xóa", GET: "Xem" };
const THING: [RegExp, string][] = [[/\/sessions$/, "Đăng nhập"], [/\/sessions\/current$/, "Đăng xuất"], [/\/commands$/, "Gửi lệnh"], [/\/mode$/, "Trả về tự động"], [/\/live$/, "Mở kênh trực tiếp"], [/\/maintenance$/, "Đổi khóa bảo trì"]];
const SPECIAL: Record<string, string> = { MAINTENANCE_ON: "Bật khóa bảo trì", MAINTENANCE_OFF: "Tắt khóa bảo trì" };
const RESOURCE: [string, string][] = [["/rules", "luật"], ["/schedules", "lịch"], ["/users", "tài khoản"], ["/settings", "cài đặt máy chủ"], ["/audit", "nhật ký này"], ["/rejected-messages", "bản tin bị loại"]];
/** The recorded detail as an object, or null when it is not one (older or cut-off rows). */
function detailOf(a: AuditEntry): Record<string, unknown> | null {
  try { const d: unknown = JSON.parse(a.detail ?? ""); return d && typeof d === "object" && !Array.isArray(d) ? d as Record<string, unknown> : null; } catch { return null; }
}
/** A change that only flipped the on/off switch of a Rule or Schedule. */
const isSwitch = (d: Record<string, unknown>) => typeof d.isEnabled === "boolean" && Object.keys(d).every((k) => ["id", "name", "isEnabled"].includes(k));
/** "POST /api/rules" → "Thêm luật", a bare switch → "Bật luật"; anything unknown stays as it was recorded. */
function actionText(a: AuditEntry): string {
  if (SPECIAL[a.action]) return SPECIAL[a.action]!;
  const [method = "", path = ""] = a.action.split(" ");
  const whole = THING.find(([r]) => r.test(path))?.[1];
  const resource = RESOURCE.find(([r]) => path.includes(r))?.[1];
  const d = detailOf(a);
  if (method === "PATCH" && resource && d && isSwitch(d)) return `${d.isEnabled ? "Bật" : "Tắt"} ${resource}`;
  return whole ?? (resource && VERB[method] ? `${VERB[method]} ${resource}` : a.action);
}
/** Which Rule or Schedule a row is about: “name” (số id). Rows written before names were recorded show the number only. */
function subjectText(a: AuditEntry): string | null {
  const kind = a.action.includes("/rules") ? "Luật" : a.action.includes("/schedules") ? "Lịch" : null;
  const d = detailOf(a);
  if (!kind || !d || (d.id === undefined && typeof d.name !== "string")) return null;
  const name = typeof d.name === "string" ? `“${d.name}”` : "";
  const id = d.id === undefined ? "" : name ? `(số ${String(d.id)})` : `số ${String(d.id)}`;
  return [kind, name, id].filter(Boolean).join(" ");
}
function AuditDetail({ entry }: { entry: AuditEntry }) {
  const subject = subjectText(entry);
  if (!subject) return <code className="long">{entry.detail}</code>;
  return <><span>{subject}</span><details><summary className="hint">Dữ liệu gửi</summary><code className="long">{entry.detail}</code></details></>;
}
const id8 = (id: string) => <code title={id}>{id.slice(0, 8)}</code>;

const TABS: Tab[] = [
  { id: "lenh", label: "Lệnh", view: <Log<CommandRecord> key="c" path="/commands" empty="Chưa có lệnh nào." columns={[
    { head: "Gửi lúc", cell: (c) => formatDateTime(c.issuedAt) },
    { head: "Lệnh", cell: (c, pumpMin) => <>{describeCommand(c, pumpMin)} {id8(c.cmdId)}</> },
    { head: "Nguồn", cell: (c) => (c.source === "MANUAL" ? c.issuedBy : c.issuedBy === "AUTO" ? "Tự động: không còn luật hay lịch cần bật" : `${SOURCE[c.source]}: ${c.issuedBy}`) },
    { head: "Kết quả", cell: (c) => <><strong>{OUTCOME[c.outcome]}</strong>{c.reason && <> {rejectionText(c)}</>}{c.ackedAt && <span className="hint"> sau {number((Date.parse(c.ackedAt) - Date.parse(c.issuedAt)) / 1000, 2)} giây</span>}</> },
  ]} /> },
  { id: "quyet-dinh", label: "Quyết định tự động", view: <Log<DecisionEntry> key="d" path="/decisions" empty="Chưa có luật hay lịch nào quyết định gì." columns={[
    { head: "Lúc", cell: (d) => formatDateTime(d.at) },
    { head: "Quyết định", cell: (d) => <><strong>{DECISION[d.outcome]}</strong> {ACTUATOR[d.actuator]}{d.ruleName && <> theo “{d.ruleName}”</>}</> },
    { head: "Vì sao", cell: (d) => capital(reasonText(d.reason)) },
    { head: "Căn cứ", cell: (d) => capital(inputsText(d) || "––") },
    { head: "Mã lệnh", cell: (d) => (d.cmdId ? id8(d.cmdId) : "––") },
  ]} /> },
  { id: "su-kien", label: "Sự kiện nhà kính", view: <Log<EventEntry> key="e" path="/events" empty="Nhà kính chưa báo sự kiện nào." columns={[
    { head: "Xảy ra lúc", cell: (e) => formatDateTime(e.at) },
    { head: "Mức", cell: (e) => ({ INFO: "Thông tin", WARN: "Cảnh báo", ERROR: "Lỗi" })[e.level] },
    { head: "Sự kiện", cell: (e) => eventText(e.code) },
    { head: "Chi tiết", cell: (e) => <span className="hint">{e.message}</span> },
  ]} /> },
  { id: "kiem-toan", label: "Ai đã làm gì", isAdmin: true, view: <Log<AuditEntry> key="a" path="/audit" empty="Chưa có gì." columns={[
    { head: "Lúc", cell: (a) => formatDateTime(a.at) },
    { head: "Tài khoản", cell: (a) => a.username ?? "Chưa đăng nhập" },
    { head: "Việc", cell: (a) => <span title={a.action}>{actionText(a)}</span> },
    { head: "Kết quả", cell: (a) => <strong>{a.result === "OK" ? "Đã làm" : "Bị chặn"}</strong> },
    { head: "Chi tiết", cell: (a) => <AuditDetail entry={a} /> },
    { head: "Địa chỉ", cell: (a) => a.ip },
  ]} /> },
  { id: "bi-loai", label: "Bản tin bị loại", isAdmin: true, view: <Log<RejectedMessage> key="r" path="/rejected-messages" empty="Chưa có bản tin nào sai quy định." columns={[
    { head: "Nhận lúc", cell: (r) => formatDateTime(r.receivedAt) },
    { head: "Kênh", cell: (r) => <code>{r.topic}</code> },
    { head: "Sai chỗ nào", cell: (r) => r.reason },
    { head: "Nội dung", cell: (r) => <code className="long">{r.payload}</code> },
  ]} /> },
];

export function Logs() {
  const isAdmin = useCan("ADMIN");
  const tabs = TABS.filter((t) => !t.isAdmin || isAdmin);
  const [current, setCurrent] = useState(tabs[0]!.id);
  const move = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const next = tabs[(tabs.findIndex((t) => t.id === current) + step + tabs.length) % tabs.length]!;
    setCurrent(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  };
  return (
    <>
      <div role="tablist" aria-label="Loại nhật ký" className="tabs">
        {tabs.map((t) => <button key={t.id} id={`tab-${t.id}`} type="button" role="tab" aria-selected={t.id === current} aria-controls="nhat-ky" tabIndex={t.id === current ? 0 : -1} onClick={() => setCurrent(t.id)} onKeyDown={move}>{t.label}</button>)}
      </div>
      <div role="tabpanel" id="nhat-ky" aria-labelledby={`tab-${current}`}>{tabs.find((t) => t.id === current)!.view}</div>
    </>
  );
}

function Log<T>({ path, columns, empty }: { path: string; columns: Column<T>[]; empty: string }) {
  const [page, setPage] = useState(1);
  const { data, error, isLoading, reload } = useApi<Page<T>>(`${path}?page=${page}&pageSize=25`);
  const pumpMin = pumpMinOf(useLive().state);
  const rows = data?.data ?? [];
  const pages = data?.pagination.totalPages ?? 1;
  return (
    <>
      <div className="row between"><p className="hint">{data ? `${data.pagination.totalItems.toLocaleString("vi-VN")} dòng, mới nhất ở trên` : " "}</p><button type="button" className="button plain small" onClick={reload}>Tải lại</button></div>
      <Status isLoading={isLoading} error={error} isEmpty={!rows.length} empty={<p>{empty}</p>} retry={reload} />
      {rows.length > 0 && !error && (
        <table aria-busy={isLoading}><thead><tr>{columns.map((c) => <th key={c.head} scope="col">{c.head}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{columns.map((c) => <td key={c.head} data-label={c.head}>{c.cell(r, pumpMin)}</td>)}</tr>)}</tbody></table>
      )}
      {pages > 1 && (
        <nav className="row pager" aria-label="Chuyển trang nhật ký">
          <button type="button" className="button plain small" disabled={page <= 1} onClick={() => setPage(page - 1)}>Mới hơn</button>
          <span>Trang {page} / {pages}</span>
          <button type="button" className="button plain small" disabled={page >= pages} onClick={() => setPage(page + 1)}>Cũ hơn</button>
        </nav>
      )}
    </>
  );
}
