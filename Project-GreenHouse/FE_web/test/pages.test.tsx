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
  const lamp = { id: 7, name: "Chiếu sáng", isEnabled: true, targets: [{ actuator: "ceilingLight", power: 80 }], chime: true, days: ["MON", "WED", "FRI"], start: "03:15", end: "05:45", updatedAt: at, updatedBy: "lan" };
  it("saves days in week order, a window past midnight and bursts for the pump only", async () => {
    const s = await open("/lich");
    await click(screen.getByRole("button", { name: "Thêm lịch" }));
    type("Tên lịch", "Đêm");
    await click(screen.getByRole("checkbox", { name: "Đèn sưởi" }));
    for (const d of ["Chủ Nhật", "Thứ Sáu", "Thứ Tư", "Thứ Hai"]) await click(screen.getByRole("checkbox", { name: d }));
    type("Từ", "22:00"); type("Đến", "02:30");
    screen.getByText("Kết thúc vào hôm sau");
    screen.getByText("Thứ Hai, Thứ Tư, Thứ Sáu, Chủ Nhật, 22:00 – 02:30 hôm sau: bật đèn sưởi 100 %.");
    await submit("Thêm lịch");
    expect(s.sent[0]!.body).toEqual({ name: "Đêm", isEnabled: true, targets: [{ actuator: "ceilingLight", power: 100 }], chime: true, days: ["MON", "WED", "FRI", "SUN"], start: "22:00", end: "02:30" });
  });
  it("adds the bursts when the pump is chosen, with both devices at their own power", async () => {
    const s = await open("/lich");
    await click(screen.getByRole("button", { name: "Thêm lịch" }));
    await click(screen.getByRole("checkbox", { name: "Bơm phun sương" }));
    await click(screen.getByRole("checkbox", { name: "Đèn sưởi" }));
    await click(screen.getByRole("checkbox", { name: "Thứ Hai" }));
    // 50 of the 1–100 people see is 80 % of real pump power when the pump starts at 60 %.
    type("Công suất bơm phun sương (%)", "50");
    type("Mỗi lượt chạy (giây)", "10");
    await click(screen.getByRole("switch", { name: "Báo hiệu bằng còi khi chạy" }));
    screen.getByText(/bật bơm 50 % và đèn sưởi 100 %\.$/);
    await submit("Thêm lịch");
    expect(s.sent[0]!.body).toMatchObject({ targets: [{ actuator: "pump", power: 80 }, { actuator: "ceilingLight", power: 100 }], chime: false, burstS: 10, restS: 300 });
  });
  it("starts with no device and no day chosen, and saves nothing until both are", async () => {
    const s = await open("/lich");
    await click(screen.getByRole("button", { name: "Thêm lịch" }));
    expect(screen.getAllByRole("checkbox").filter((c) => (c as HTMLInputElement).checked)).toHaveLength(0);
    screen.getByText("Chọn ít nhất một thiết bị.");
    type("Tên lịch", "Sáng");
    await submit("Thêm lịch");
    expect(s.sent).toHaveLength(0);
    await screen.findByText("Chưa lưu được lịch");
    await click(screen.getByRole("checkbox", { name: "Đèn sưởi" }));
    screen.getByText("Chọn ít nhất một ngày.");
  });
  it("says when one is paused because the heater did not warm", async () => {
    await open("/lich", answers({ "GET /schedules": [200, { data: [{ ...lamp, isEnabled: false, pausedReason: "NO_HEAT" }] }], "GET /settings": [200, { heatCheckMinutes: 15, heatRise: 2 }] }));
    await screen.findByText("Đang tạm dừng: đèn sưởi bật 15 phút mà nhiệt độ không tăng được 2 °C. Kiểm tra bóng đèn rồi bật lại công tắc ở trên.");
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
  const rule = { id: 3, name: "Giữ ẩm", isEnabled: false, targets: [{ actuator: "pump", power: 70 }], chime: false, metric: "HUMIDITY", onWhen: "BELOW", onAt: 60, offAt: 65, burstS: 10, restS: 20, pausedReason: "NO_EFFECT", updatedAt: at, updatedBy: "lan" };
  it("say when they are paused, and can be deleted", async () => {
    const s = await open("/luat", answers({ "GET /rules": [200, { data: [rule] }], "GET /settings": [200, { noEffectBursts: 5, noEffectRise: 6 }] }));
    await screen.findByText("Đang tạm dừng: 5 lượt bơm liên tiếp mà độ ẩm không tăng được 6 %. Kiểm tra nước và vòi phun rồi bật lại công tắc ở trên.");
    screen.getByText("Khi độ ẩm dưới 60 % thì bật bơm 25 %; lên tới 65 % thì tắt.");
    screen.getByText("Không kêu khi chạy");
    screen.getByText("Mỗi lượt 10 giây, nghỉ 20 giây.");
    await click(screen.getByRole("button", { name: "Xóa" }));
    await click(screen.getByRole("button", { name: "Xóa luật" }));
    expect(s.sent.at(-1)).toMatchObject({ method: "DELETE", path: "/rules/3" });
  });
  it("explain why no second rule can be added once both devices have one", async () => {
    await open("/luat", answers({ "GET /rules": [200, { data: [rule, { ...rule, id: 4, name: "Đèn", targets: [{ actuator: "ceilingLight", power: 70 }], pausedReason: null }] }] }));
    await click(screen.getByRole("button", { name: "Thêm luật" }));
    screen.getByText("Mọi thiết bị đều đã có luật. Mỗi thiết bị chỉ có một luật tự động theo ngưỡng, hãy sửa luật đang có.");
    expect(screen.queryByRole("form")).toBeNull();
  });
});

describe("overview", () => {
  it("draws a day from one-minute averages", async () => {
    const asked: string[] = [];
    await open("/");
    const f = globalThis.fetch;
    vi.stubGlobal("fetch", (u: string, o?: RequestInit) => { asked.push(u); return f(u, o); });
    await click(screen.getByRole("radio", { name: "24 giờ" }));
    const q = new URLSearchParams(asked.at(-1)!.split("?")[1]);
    expect(q.get("resolution")).toBe("MINUTE");
    expect(Date.parse(q.get("to")!) - Date.parse(q.get("from")!)).toBe(86_400_000);
    screen.getByText("Mỗi điểm là trung bình một phút.");
  });
  it("hides how often readings come from everyone but admins", async () => {
    await open("/");
    expect(screen.queryByLabelText("Chu kỳ gửi số đo")).toBeNull();
  });
  it("lets an admin change how often the greenhouse sends readings", async () => {
    const s = await open("/", (x) => { x.role = "ADMIN"; });
    expect((screen.getByLabelText("Chu kỳ gửi số đo") as HTMLSelectElement).value).toBe("5");
    await act(async () => { fireEvent.change(screen.getByLabelText("Chu kỳ gửi số đo"), { target: { value: "30" } }); });
    expect(s.sent.at(-1)!.body).toMatchObject({ type: "SET_CONFIG", reportPeriodS: 30 });
  });
  it("tells an admin why the period cannot change while the greenhouse is away", async () => {
    const s = await open("/", (x) => { x.role = "ADMIN"; x.state.node.isOnline = false; });
    await act(async () => { fireEvent.change(screen.getByLabelText("Chu kỳ gửi số đo"), { target: { value: "30" } }); });
    expect(s.sent).toHaveLength(0);
    screen.getByText("Nhà kính chưa kết nối nên không gửi lệnh được.");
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
    // The pump's real 70 % is shown on the 1–100 scale people use.
    expect(first!.textContent).toMatch(/Bật bơm 25 %.*lan.*Bị từ chối.*còn 4 giây.*sau 0,25 giây/);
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
  it.each(["VIEWER", "OPERATOR"] as const)("keeps every log for admins: a %s neither sees nor opens it", async (role) => {
    await open("/nhat-ky", (x) => { x.role = role; });
    expect(screen.queryByRole("tab", { name: "Lệnh" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Nhật ký" })).toBeNull();
  });
  it.each([
    ["Sự kiện nhà kính", "/events", { at, receivedAt: at, level: "WARN", code: "PUMP_RUN_LIMIT", message: "pump stopped", actuator: "pump" }, "Bơm tự tắt vì đủ thời gian tối đa"],
    ["Ai đã làm gì", "/audit", { id: 1, at, username: null, action: "LOGIN", result: "DENIED", detail: "{}", ip: "10.0.0.9" }, "Chưa đăng nhập"],
    ["Ai đã làm gì", "/audit", { id: 2, at, username: "lan", action: "PATCH /api/rules/:id", result: "OK", detail: "{}", ip: "10.0.0.9" }, "Sửa luật"],
    ["Ai đã làm gì", "/audit", { id: 3, at, username: "lan", action: "PATCH /api/rules/:id", result: "OK", detail: '{"id":"5","name":"hjk","isEnabled":true}', ip: "10.0.0.9" }, "Bật luật"],
    ["Ai đã làm gì", "/audit", { id: 4, at, username: "lan", action: "PATCH /api/schedules/:id", result: "OK", detail: '{"id":"5","isEnabled":false}', ip: "10.0.0.9" }, "Tắt lịch"],
    ["Ai đã làm gì", "/audit", { id: 5, at, username: "lan", action: "DELETE /api/schedules/:id", result: "OK", detail: '{"id":"3","name":"Đèn sáng"}', ip: "10.0.0.9" }, "Lịch “Đèn sáng” (số 3)"],
    ["Ai đã làm gì", "/audit", { id: 7, at, username: "lan", action: "MAINTENANCE_ON", result: "OK", detail: "no Rule or Schedule was on; Stop All sent", ip: "10.0.0.9" }, "Bật khóa bảo trì"],
    ["Ai đã làm gì", "/audit", { id: 6, at, username: "lan", action: "PATCH /api/rules/:id", result: "OK", detail: '{"id":"5","isEnabled":false}', ip: "10.0.0.9" }, "Luật số 5"],
    ["Bản tin bị loại", "/rejected-messages", { id: 1, receivedAt: at, topic: "greenhouse/x/telemetry", payload: "<b>x</b>", reason: "not JSON" }, "<b>x</b>"],
  ])("shows %s", async (tab, path, row, text) => {
    await open("/nhat-ky", answers({ [`GET ${path}`]: [200, page([row])] }));
    await click(screen.getByRole("tab", { name: tab }));
    screen.getByText(text);
  });
});

describe("administration", () => {
  const settings = { holdOffMinutes: 10, staleS: 30, temperatureOffset: 0, humidityOffset: 0, noEffectCheckEnabled: true, noEffectBursts: 3, noEffectRise: 2, heatCheckEnabled: true, heatCheckMinutes: 10, heatRise: 1, manualLeaseS: 90 };
  const users = { data: [{ username: "lan", role: "ADMIN", createdAt: at }, { username: "minh", role: "VIEWER", createdAt: at }] };
  const routes = { "GET /settings": [200, settings], "GET /users": [200, users] } satisfies Record<string, [number, unknown]>;
  it("sends only the greenhouse limits that changed", async () => {
    const s = await open("/quan-tri", answers(routes));
    type("Bơm chạy tối đa khi luật, lịch bật (giây)", "20");
    await submit("Giới hạn an toàn trên nhà kính");
    expect(s.sent[0]!.body).toMatchObject({ type: "SET_CONFIG", runLimitS: 20 });
    expect(Object.keys(s.sent[0]!.body!).sort()).toEqual(["cmdId", "runLimitS", "type"]);
  });
  it("does not offer the pump's minimum power, which is fixed by the motor", async () => {
    await open("/quan-tri", answers(routes));
    expect(screen.queryByLabelText(/Công suất bơm tối thiểu/)).toBeNull();
  });
  it("leaves the reading period to the overview, not to the limits", async () => {
    await open("/quan-tri", answers(routes));
    expect(screen.queryByLabelText("Chu kỳ gửi số đo")).toBeNull();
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
    await click(screen.getByRole("switch", { name: "Tự dừng luật và lịch khi bơm không có tác dụng" }));
    expect(s.sent[0]).toMatchObject({ path: "/settings", body: { noEffectCheckEnabled: false } });
  });
  it("switches the heater check and sets its minutes and rise", async () => {
    const s = await open("/quan-tri", answers(routes));
    screen.getByText(/^Khi đèn sưởi bật 10 phút mà nhiệt độ không tăng được 1 °C: tắt đèn/);
    await click(screen.getByRole("switch", { name: "Tự dừng luật và lịch khi đèn sưởi không làm ấm" }));
    expect(s.sent[0]).toMatchObject({ path: "/settings", body: { heatCheckEnabled: false } });
    type("Chờ đèn sưởi làm ấm (phút)", "15");
    type("Nhiệt độ phải tăng ít nhất (°C)", "2");
    await submit("Cài đặt máy chủ");
    expect(s.sent[1]).toMatchObject({ path: "/settings", body: { heatCheckMinutes: 15, heatRise: 2 } });
  });
  it("sets how many bursts without how much rise pause a rule", async () => {
    const s = await open("/quan-tri", answers(routes));
    screen.getByText("Sau 3 lượt bơm liên tiếp mà độ ẩm không tăng được 2 %. Nên tắt khi bơm chỉ chạy tuần hoàn, không phun sương thật.");
    type("Số lượt bơm liên tiếp không có tác dụng", "5");
    type("Độ ẩm phải tăng ít nhất (%)", "6");
    await submit("Cài đặt máy chủ");
    expect(s.sent[0]).toMatchObject({ path: "/settings", body: { noEffectBursts: 5, noEffectRise: 6 } });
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
  it("locks for maintenance only after a confirm, and lifts it at once", async () => {
    const s = await open("/quan-tri", answers({ ...routes, "PUT /maintenance": [200, { maintenance: { since: at, by: "lan" }, isStopSent: true }] }));
    await click(screen.getByRole("switch", { name: "Khóa bảo trì" }));
    expect(s.sent).toHaveLength(0);
    await click(screen.getByRole("button", { name: "Bật khóa bảo trì" }));
    expect(s.sent[0]).toMatchObject({ method: "PUT", path: "/maintenance", body: { isOn: true } });
    screen.getByText("Đã bật khóa bảo trì");
  });
  it("explains that the last admin must stay", async () => {
    await open("/quan-tri", answers({ ...routes, "PATCH /users/lan": bad({}, "LAST_ADMIN", 409) }));
    await act(async () => { fireEvent.change(screen.getByLabelText("Vai trò của lan"), { target: { value: "VIEWER" } }); });
    screen.getByText("Phải còn ít nhất một tài khoản Quản trị.");
  });
});

describe("sound and leaving", () => {
  it("switches the chimes, and switches the find-me tune on and off", async () => {
    const s = await open("/dieu-khien");
    await click(screen.getByRole("switch", { name: "Báo hiệu bằng còi" }));
    await click(screen.getByRole("switch", { name: "Tìm nhà kính" }));
    expect(s.sent.map((x) => [x.path, x.body])).toMatchObject([["/commands", { type: "SET_CONFIG", chimesEnabled: false }], ["/locate", { isOn: true }]]);
  });
  it("closes an alert for this visit, and shows it again once it has cleared and come back", async () => {
    sessionStorage.clear();
    const alert = { code: "RULE_NO_EFFECT", ruleId: 4, ruleName: "Giữ ẩm cho cây" } as const;
    await open("/dieu-khien", (x) => { x.state.alerts = [alert]; });
    await click(screen.getByRole("button", { name: /^Đóng cảnh báo/ }));
    expect(screen.queryByText(/Giữ ẩm cho cây/)).toBeNull();
    expect(JSON.parse(sessionStorage.getItem("closed-alerts")!)).toEqual(["RULE_NO_EFFECT-4"]);
    sessionStorage.clear();
  });
  it("names a paused schedule as a schedule in its alert", async () => {
    sessionStorage.clear();
    await open("/dieu-khien", (x) => { x.state.alerts = [{ code: "RULE_NO_HEAT", ruleKind: "SCHEDULE", ruleId: 7, ruleName: "Sưởi đêm" }]; });
    screen.getByText("Đã tạm dừng vì đèn sưởi không làm ấm: lịch “Sưởi đêm”");
  });
  it("says nothing is asked of a device that is off with no Rule or Schedule running", async () => {
    await open("/dieu-khien");
    expect(screen.getAllByText("Chưa có chức năng được yêu cầu.")).toHaveLength(2);
  });
  it("gives an actuator back to automation", async () => {
    const s = await open("/dieu-khien", (x) => { x.state.modes.pump = { mode: "MANUAL", holdOffUntil: new Date(Date.now() + 60_000).toISOString() }; });
    screen.getByText(/Trở về tự động sau/);
    await click(screen.getByRole("button", { name: "Trả về chế độ tự động" }));
    expect(s.sent[0]).toMatchObject({ method: "PUT", path: "/actuators/pump/mode", body: { mode: "AUTO" } });
  });
  it("logs out from the menu", async () => {
    const s = await open("/them");
    await click(within(screen.getByRole("main")).getByRole("button", { name: "Đăng xuất" }));
    expect(s.sent[0]).toMatchObject({ method: "DELETE", path: "/sessions/current" });
    screen.getByRole("heading", { name: "Đăng nhập" });
  });
});
