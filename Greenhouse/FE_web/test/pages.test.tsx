import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { open, type Server } from "./server.tsx";

beforeAll(() => {
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; this.dispatchEvent(new Event("close")); };
});
afterEach(() => vi.unstubAllGlobals());
const click = (el: HTMLElement) => act(async () => { fireEvent.click(el); });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = (name: string) => act(async () => { fireEvent.submit(screen.getByRole("form", { name })); });
const page = (data: object[], totalPages = 1) => ({ data, pagination: { page: 1, pageSize: 25, totalItems: data.length, totalPages } });
const at = "2026-12-19T05:20:00.000Z";
const answers = (routes: Record<string, [number, unknown]>) => (s: Server) => { s.role = "ADMIN"; s.answer = (p, m) => routes[`${m} ${p}`]; };
const bad = (details: object, code = "VALIDATION_ERROR", status = 422): [number, unknown] => [status, { error: { code, message: "", details } }];

describe("schedules", () => {
  const lamp = { id: 7, name: "Chiếu sáng", isEnabled: true, actuator: "ceilingLight", days: ["MON", "WED", "FRI"], start: "03:15", end: "05:45", power: 80, updatedAt: at, updatedBy: "lan" };
  it("saves days in week order, a window past midnight and bursts for the pump only", async () => {
    const s = await open("/lich");
    await click(screen.getByRole("button", { name: "Thêm lịch" }));
    type("Tên lịch", "Đêm");
    for (const d of ["T3", "T5", "T7"]) await click(screen.getByRole("checkbox", { name: d }));
    type("Từ", "22:00"); type("Đến", "02:30");
    screen.getByText("Kết thúc vào hôm sau");
    screen.getByText("T2, T4, T6, CN, 22:00–02:30 hôm sau: bật đèn trần 100 %.");
    await submit("Thêm lịch");
    expect(s.sent[0]!.body).toEqual({ name: "Đêm", isEnabled: true, actuator: "ceilingLight", days: ["MON", "WED", "FRI", "SUN"], start: "22:00", end: "02:30", power: 100 });
  });
  it("adds the bursts when the pump is chosen", async () => {
    const s = await open("/lich");
    await click(screen.getByRole("button", { name: "Thêm lịch" }));
    await click(screen.getByRole("radio", { name: "Bơm phun sương" }));
    type("Mỗi đợt chạy (giây)", "10");
    await submit("Thêm lịch");
    expect(s.sent[0]!.body).toMatchObject({ actuator: "pump", burstS: 10, restS: 300 });
  });
  it("can be switched off, edited, and deleted only after a question", async () => {
    const s = await open("/lich", answers({ "GET /schedules": [200, { data: [lamp] }] }));
    await click(screen.getByRole("switch", { name: "Dùng lịch Chiếu sáng" }));
    expect(s.sent.at(-1)).toEqual({ method: "PATCH", path: "/schedules/7", body: { isEnabled: false } });
    await click(screen.getByRole("button", { name: "Sửa" }));
    type("Đến", "06:00");
    await submit("Sửa lịch");
    expect(s.sent.at(-1)).toMatchObject({ method: "PATCH", path: "/schedules/7", body: { start: "03:15", end: "06:00" } });
    const before = s.sent.length;
    await click(screen.getByRole("button", { name: "Xóa" }));
    await click(screen.getByRole("button", { name: "Không" }));
    expect(s.sent).toHaveLength(before);
    await click(screen.getByRole("button", { name: "Xóa" }));
    await click(screen.getByRole("button", { name: "Xóa lịch" }));
    expect(s.sent.at(-1)).toMatchObject({ method: "DELETE", path: "/schedules/7" });
    screen.getByText("Đã xóa lịch “Chiếu sáng”");
  });
  it("a viewer is told why nothing changes", async () => {
    const s = await open("/lich", (x) => { x.role = "VIEWER"; x.answer = (p) => (p === "/schedules" ? [200, { data: [lamp] }] : undefined); });
    await click(screen.getByRole("switch", { name: "Dùng lịch Chiếu sáng" }));
    await click(screen.getByRole("button", { name: "Xóa" }));
    expect(s.sent).toHaveLength(0);
    screen.getByText(/chỉ được xem/);
  });
});

describe("rules that exist", () => {
  const rule = { id: 3, name: "Giữ ẩm", isEnabled: false, actuator: "pump", metric: "HUMIDITY", onWhen: "BELOW", onAt: 60, offAt: 65, power: 70, burstS: 10, restS: 20, pausedReason: "NO_EFFECT", updatedAt: at, updatedBy: "lan" };
  it("say when they are paused, and can be deleted", async () => {
    const s = await open("/luat", answers({ "GET /rules": [200, { data: [rule] }] }));
    screen.getByText(/Đang tạm dừng: 3 đợt bơm/);
    screen.getByText("Mỗi đợt 10 giây, nghỉ 20 giây.");
    await click(screen.getByRole("button", { name: "Xóa" }));
    await click(screen.getByRole("button", { name: "Xóa luật" }));
    expect(s.sent.at(-1)).toMatchObject({ method: "DELETE", path: "/rules/3" });
  });
  it("explain why no second rule can be added once both devices have one", async () => {
    await open("/luat", answers({ "GET /rules": [200, { data: [rule, { ...rule, id: 4, name: "Đèn", actuator: "ceilingLight", pausedReason: null }] }] }));
    await click(screen.getByRole("button", { name: "Thêm luật" }));
    screen.getByText(/Mỗi thiết bị chỉ có một luật theo ngưỡng/);
    expect(screen.queryByRole("form")).toBeNull();
  });
});

describe("history", () => {
  const good = (v: number) => ({ raw: v, filtered: v, calibrated: v, quality: "GOOD", reason: null });
  const points = [
    { measuredAt: at, receivedAt: at, temperature: good(27.4), humidity: good(61), isReplay: false, isSimulated: false },
    { measuredAt: "2026-12-19T05:20:05.000Z", receivedAt: at, temperature: good(27.5), humidity: { raw: 92, filtered: null, calibrated: null, quality: "SUSPECT", reason: "SPIKE" }, isReplay: true, isSimulated: false },
  ];
  it("shows the same numbers as a table, newest first, with suspect and replayed ones marked", async () => {
    await open("/lich-su", answers({ "GET /readings": [200, { data: points }] }));
    const rows = screen.getAllByRole("row", { hidden: true });
    expect(rows[1]!.textContent).toContain("(92,0 %)");
    expect(rows[1]!.textContent).toContain("Nghi ngờ: nhảy vọt bất thường");
    expect(rows[1]!.textContent).toContain("Gửi bù");
    expect(rows[2]!.textContent).toContain("27,4 °C");
  });
  it("asks for minute averages over long ranges and exports exactly the range shown", async () => {
    const asked: string[] = [];
    await open("/lich-su");
    const f = globalThis.fetch;
    vi.stubGlobal("fetch", (u: string, o?: RequestInit) => { asked.push(u); return f(u, o); });
    await click(screen.getByRole("radio", { name: "7 ngày" }));
    const q = new URLSearchParams(asked.at(-1)!.split("?")[1]);
    expect(q.get("resolution")).toBe("MINUTE");
    expect(Date.parse(q.get("to")!) - Date.parse(q.get("from")!)).toBe(7 * 86_400_000);
    expect(screen.getByRole("link", { name: "Tải CSV" }).getAttribute("href")).toContain(`from=${q.get("from")}&to=${q.get("to")}`);
    type("Từ", "2026-12-19T08:00"); type("Đến", "2026-12-19T07:00");
    screen.getByText("Phải sau giờ bắt đầu");
  });
  it("says when the server cannot answer, and tries again on request", async () => {
    const s = await open("/lich-su", answers({ "GET /readings": bad({ maxDays: 31 }, "RANGE_TOO_LARGE") }));
    screen.getByText("Khoảng thời gian quá dài, tối đa 31 ngày.");
    s.answer = () => undefined;
    await click(screen.getByRole("button", { name: "Tải lại" }));
    expect(screen.queryByText(/quá dài/)).toBeNull();
  });
  it("the chart can be read with the arrow keys", async () => {
    await open("/lich-su", answers({ "GET /readings": [200, { data: points }] }));
    const chart = screen.getByRole("slider", { name: "Độ ẩm (%)" });
    expect(chart.getAttribute("aria-valuetext")).toContain("1 điểm nghi ngờ");
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    expect(chart.getAttribute("aria-valuetext")).toContain("92,0 %, nhảy vọt bất thường");
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    expect(chart.getAttribute("aria-valuetext")).toContain("61,0 %");
  });
});

describe("logs", () => {
  const command = { cmdId: "0a1b2c3d-0000-4000-8000-000000000000", type: "SET_ACTUATOR", actuator: "pump", power: 70, config: null, source: "MANUAL", issuedBy: "lan", isRenewal: false, outcome: "REJECTED", reason: "COOLDOWN", remainingMs: 4000, issuedAt: at, ackedAt: "2026-12-19T05:20:00.250Z" };
  const decision = { at, actuator: "pump", ruleType: "RULE", ruleId: 3, ruleName: "Giữ ẩm", outcome: "ON", reason: "BELOW_ON_LIMIT", inputs: { metric: "HUMIDITY", value: 58.4, ageS: 2, onAt: 60, offAt: 65, burstS: 10, restS: 20 }, cmdId: command.cmdId };
  it("shows who sent what and what came of it", async () => {
    await open("/nhat-ky", answers({ "GET /commands": [200, page([command, { ...command, source: "RULE", issuedBy: "AUTO", outcome: "CONFIRMED", reason: null, power: 0 }])] }));
    const [, first, second] = screen.getAllByRole("row");
    expect(first!.textContent).toMatch(/Bật bơm 70 %.*lan.*Bị từ chối.*còn 4 giây.*sau 0,25 giây/);
    expect(second!.textContent).toContain("không còn luật hay lịch cần bật");
  });
  it("shows the reading and the limits behind an automatic decision", async () => {
    await open("/nhat-ky", answers({ "GET /decisions": [200, page([decision])] }));
    await click(screen.getByRole("tab", { name: "Quyết định tự động" }));
    expect(screen.getAllByRole("row")[1]!.textContent).toMatch(/Bật bơm theo “Giữ ẩm”.*Số đo xuống dưới ngưỡng dưới.*Đo được 58,4 % \(2 giây trước\); ngưỡng bật 60, ngưỡng tắt 65 %; chạy 10 giây rồi nghỉ 20 giây/);
  });
  it("turns pages, and the arrow keys change the tab", async () => {
    const asked: string[] = [];
    await open("/nhat-ky", answers({ "GET /commands": [200, page([command], 3)] }));
    const f = globalThis.fetch;
    vi.stubGlobal("fetch", (u: string, o?: RequestInit) => { asked.push(u); return f(u, o); });
    await click(screen.getByRole("button", { name: "Cũ hơn" }));
    expect(asked.at(-1)).toContain("page=2");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Lệnh" }), { key: "ArrowRight" });
    await waitFor(() => expect(screen.getByRole("tab", { name: "Quyết định tự động" }).getAttribute("aria-selected")).toBe("true"));
  });
  it("keeps who-did-what for admins", async () => {
    await open("/nhat-ky");
    expect(screen.queryByRole("tab", { name: "Ai đã làm gì" })).toBeNull();
  });
  it.each([
    ["Sự kiện nhà kính", "/events", { at, receivedAt: at, level: "WARN", code: "PUMP_RUN_LIMIT", message: "pump stopped", actuator: "pump" }, "Bơm tự tắt vì đủ thời gian tối đa"],
    ["Ai đã làm gì", "/audit", { id: 1, at, username: null, action: "LOGIN", result: "DENIED", detail: "{}", ip: "10.0.0.9" }, "Chưa đăng nhập"],
    ["Ai đã làm gì", "/audit", { id: 2, at, username: "lan", action: "PATCH /api/rules/:id", result: "OK", detail: "{}", ip: "10.0.0.9" }, "Sửa luật"],
    ["Bản tin bị loại", "/rejected-messages", { id: 1, receivedAt: at, topic: "greenhouse/x/telemetry", payload: "<b>x</b>", reason: "not JSON" }, "<b>x</b>"],
  ])("shows %s", async (tab, path, row, text) => {
    await open("/nhat-ky", answers({ [`GET ${path}`]: [200, page([row])] }));
    await click(screen.getByRole("tab", { name: tab }));
    screen.getByText(text);
  });
});

describe("administration", () => {
  const settings = { holdOffMinutes: 10, staleS: 30, temperatureOffset: 0, humidityOffset: 0, noEffectCheckEnabled: true };
  const users = { data: [{ username: "lan", role: "ADMIN", createdAt: at }, { username: "minh", role: "VIEWER", createdAt: at }] };
  const routes = { "GET /settings": [200, settings], "GET /users": [200, users] } satisfies Record<string, [number, unknown]>;
  it("sends only the greenhouse limits that changed", async () => {
    const s = await open("/quan-tri", answers(routes));
    type("Bơm chạy tối đa (giây)", "20");
    await submit("Giới hạn an toàn trên nhà kính");
    expect(s.sent[0]!.body).toMatchObject({ type: "SET_CONFIG", runLimitS: 20 });
    expect(Object.keys(s.sent[0]!.body!).sort()).toEqual(["cmdId", "runLimitS", "type"]);
  });
  it("sends nothing when nothing changed, and says so", async () => {
    const s = await open("/quan-tri", answers(routes));
    // The browser presses this button too when Enter is hit in a field.
    await click(screen.getByRole("button", { name: "Gửi xuống nhà kính" }));
    expect(s.sent).toHaveLength(0);
    screen.getByText("Chưa có gì thay đổi.");
  });
  it("saves server settings and keeps what was typed when they are refused", async () => {
    const s = await open("/quan-tri", answers({ ...routes, "PATCH /settings": bad({ field: "staleS", max: 600 }) }));
    type("Số đo bị coi là cũ sau (giây)", "60");
    await submit("Cài đặt máy chủ");
    expect(s.sent[0]!.body).toEqual({ staleS: 60 });
    screen.getByText("Hạn dữ liệu cũ không được quá 600");
    expect((screen.getByLabelText("Số đo bị coi là cũ sau (giây)") as HTMLInputElement).value).toBe("60");
  });
  it("switches the no-effect check", async () => {
    const s = await open("/quan-tri", answers(routes));
    await click(screen.getByRole("switch", { name: "Tự dừng luật khi bơm không có tác dụng" }));
    expect(s.sent[0]).toMatchObject({ path: "/settings", body: { noEffectCheckEnabled: false } });
  });
  it("creates, changes and deletes accounts", async () => {
    const s = await open("/quan-tri", answers(routes));
    type("Tên đăng nhập", "hoa"); type("Mật khẩu", "mat-khau-moi");
    await submit("Thêm tài khoản");
    expect(s.sent[0]).toMatchObject({ method: "POST", path: "/users", body: { username: "hoa", password: "mat-khau-moi", role: "VIEWER" } });
    fireEvent.change(screen.getByLabelText("Vai trò của minh"), { target: { value: "OPERATOR" } });
    await waitFor(() => expect(s.sent[1]).toMatchObject({ method: "PATCH", path: "/users/minh", body: { role: "OPERATOR" } }));
    const row = within(screen.getByText("minh").closest("li")!);
    await click(row.getByRole("button", { name: "Đổi mật khẩu" }));
    type("Mật khẩu mới cho minh", "mat-khau-khac");
    await act(async () => { fireEvent.submit(screen.getByLabelText("Mật khẩu mới cho minh").closest("form")!); });
    expect(s.sent[2]!.body).toEqual({ password: "mat-khau-khac" });
    await click(row.getByRole("button", { name: "Xóa" }));
    await click(screen.getByRole("button", { name: "Xóa tài khoản" }));
    expect(s.sent[3]).toMatchObject({ method: "DELETE", path: "/users/minh" });
  });
  it("explains that the last admin must stay", async () => {
    await open("/quan-tri", answers({ ...routes, "PATCH /users/lan": bad({}, "LAST_ADMIN", 409) }));
    await act(async () => { fireEvent.change(screen.getByLabelText("Vai trò của lan"), { target: { value: "VIEWER" } }); });
    screen.getByText("Phải còn ít nhất một tài khoản Quản trị.");
  });
});

describe("sound and leaving", () => {
  it("switches the chimes and plays the tune", async () => {
    const s = await open("/dieu-khien");
    await click(screen.getByRole("switch", { name: "Báo hiệu bằng còi" }));
    await click(screen.getByRole("button", { name: "Phát nhạc" }));
    expect(s.sent.map((x) => x.body)).toMatchObject([{ type: "SET_CONFIG", chimesEnabled: false }, { type: "LOCATE" }]);
  });
  it("gives an actuator back to automation", async () => {
    const s = await open("/dieu-khien", (x) => { x.state.modes.pump = { mode: "MANUAL", holdOffUntil: new Date(Date.now() + 60_000).toISOString() }; });
    screen.getByText(/Trở về tự động sau/);
    await click(screen.getByRole("button", { name: "Trả về tự động ngay" }));
    expect(s.sent[0]).toMatchObject({ method: "PUT", path: "/actuators/pump/mode", body: { mode: "AUTO" } });
  });
  it("logs out from the menu", async () => {
    const s = await open("/them");
    await click(within(screen.getByRole("main")).getByRole("button", { name: "Đăng xuất" }));
    expect(s.sent[0]).toMatchObject({ method: "DELETE", path: "/sessions/current" });
    screen.getByRole("heading", { name: "Đăng nhập" });
  });
});
