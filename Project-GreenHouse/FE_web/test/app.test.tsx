import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "../src/lib/toasts.tsx";
import { open, record } from "./server.tsx";

const links = () => [...document.querySelectorAll(".connection > span")].map((x) => x.textContent);

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const pump = () => within(screen.getByRole("region", { name: "Bơm phun sương" }));
const click = (el: HTMLElement) => act(async () => { fireEvent.click(el); });

describe("a Command", () => {
  it("counts as done only when the greenhouse says so", async () => {
    const s = await open("/dieu-khien");
    await click(pump().getByRole("button", { name: "Bật" }));
    expect(s.sent[0]).toMatchObject({ path: "/commands", body: { type: "SET_ACTUATOR", actuator: "pump", power: 100 } });
    screen.getByText((_, e) => e?.classList.contains("toast-title") === true && e.textContent === "Bật bơm 100 %: đang gửi");
    pump().getByText("Đang tắt");
    s.push(record(s.sent[0]!.body!.cmdId as string, { power: 100 }));
    screen.getByText((_, e) => e?.classList.contains("toast-title") === true && e.textContent === "Bật bơm 100 %: đã xong");
  });

  it("shows why the greenhouse refused, and how long to wait", async () => {
    const s = await open("/dieu-khien");
    await click(pump().getByRole("button", { name: "Bật" }));
    s.push(record(s.sent[0]!.body!.cmdId as string, { power: 100, outcome: "REJECTED", reason: "COOLDOWN", remainingMs: 7200 }));
    screen.getByText("Bật bơm 100 %: bị từ chối");
    screen.getByText(/Bơm đang nghỉ giữa hai lần chạy, còn 8 giây/);
  });

  it("says nobody knows when no answer came", async () => {
    const s = await open("/dieu-khien");
    await click(pump().getByRole("button", { name: "Bật" }));
    s.push(record(s.sent[0]!.body!.cmdId as string, { power: 100, outcome: "EXPIRED" }));
    screen.getByText("Bật bơm 100 %: chưa xác nhận sau 5 giây");
  });

  it("still gets its answer when the live message was missed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await open("/dieu-khien", (x) => { x.answer = (p) => (p.startsWith("/commands/") ? [200, record(p.slice("/commands/".length), { power: 100, outcome: "EXPIRED" }).data] : undefined); });
    await click(pump().getByRole("button", { name: "Bật" }));
    screen.getByText((_, e) => e?.classList.contains("toast-title") === true && e.textContent === "Bật bơm 100 %: đang gửi");
    await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    screen.getByText("Bật bơm 100 %: chưa xác nhận sau 5 giây");
  });

  it("takes its power from a quick button or the number box", async () => {
    const s = await open("/dieu-khien");
    // People see 1–100 for the pump; 75 of those is 90 % of real power when the pump starts at 60 %.
    await click(pump().getByRole("button", { name: "75 %" }));
    await click(pump().getByRole("button", { name: "Bật" }));
    expect(s.sent[0]!.body).toMatchObject({ actuator: "pump", power: 90 });
    const light = within(screen.getByRole("region", { name: "Đèn sưởi" }));
    fireEvent.change(light.getByRole("spinbutton", { name: "Công suất đèn sưởi (%)" }), { target: { value: "40" } });
    await click(light.getByRole("button", { name: "Bật" }));
    expect(s.sent[1]!.body).toMatchObject({ actuator: "ceilingLight", power: 40 });
  });

  it("sends 1 % of the pump as the slowest power it turns at", async () => {
    const s = await open("/dieu-khien");
    fireEvent.change(pump().getByRole("spinbutton", { name: "Công suất bơm (%)" }), { target: { value: "1" } });
    await click(pump().getByRole("button", { name: "Bật" }));
    expect(s.sent[0]!.body).toMatchObject({ actuator: "pump", power: 60 });
    s.push(record(s.sent[0]!.body!.cmdId as string, { power: 60 }));
    screen.getByText((_, e) => e?.classList.contains("toast-title") === true && e.textContent === "Bật bơm 1 %: đã xong");
  });

  it("is not sent with a power outside 1–100; a popup says why", async () => {
    const s = await open("/dieu-khien");
    fireEvent.change(pump().getByRole("spinbutton", { name: "Công suất bơm (%)" }), { target: { value: "0" } });
    await click(pump().getByRole("button", { name: "Bật" }));
    expect(s.sent).toHaveLength(0);
    screen.getByText(/Chọn công suất từ 1 đến 100 %/, { selector: ".toast *" });
  });

  it("tells how long the greenhouse waits for the server before it switches a device off", async () => {
    await open("/dieu-khien", (x) => {
      Object.assign(x.state.actuators!.ceilingLight, { isOn: true, power: 60, source: "SCHEDULE" });
      x.answer = (p, m) => (p === "/settings" && m === "GET" ? [200, { holdOffMinutes: 10, staleS: 30, temperatureOffset: 0, humidityOffset: 0, noEffectCheckEnabled: true, noEffectBursts: 3, noEffectRise: 2, manualLeaseS: 45 }] : undefined);
    });
    await within(screen.getByRole("region", { name: "Đèn sưởi" })).findByText("Kiểm tra kết nối trong 45 giây.");
    expect(pump().queryByText(/Kiểm tra kết nối/)).toBeNull(); // off: nothing to check
  });
  it("in automatic mode, names the Rule driving the pump and how long it runs it each time", async () => {
    await open("/dieu-khien", (x) => {
      Object.assign(x.state.actuators!.pump, { isOn: true, power: 70, state: "RUNNING", source: "RULE" });
      x.state.running = [{ kind: "RULE", id: 4, name: "Phun sương", actuators: ["pump"] }];
      x.answer = (p, m) => (p === "/rules" && m === "GET" ? [200, { data: [{ id: 4, burstS: 8 }] }] : undefined);
    });
    await pump().findByText("Luật tự động “Phun sương” bơm 8 giây, nghỉ 5 phút mỗi lần.");
    expect(pump().queryByText(/Kiểm tra kết nối/)).toBeNull(); // the person's check does not apply to a Rule's run
  });
  it("counts down the pump's Burst and its rest from what the server knows, not the Run Limit", async () => {
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    await open("/dieu-khien", (x) => {
      Object.assign(x.state.actuators!.pump, { isOn: true, power: 70, state: "RUNNING", source: "RULE", runRemainingMs: 14_000 });
      x.state.running = [{ kind: "RULE", id: 4, name: "Phun sương", actuators: ["pump"], pumpBurst: { phase: "ON", until: at(6_000) } }];
    });
    pump().getByText(/tự tắt sau 6 giây/);
  });
  it("while the pump rests between Bursts, says when it starts again", async () => {
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    await open("/dieu-khien", (x) => {
      x.state.running = [{ kind: "RULE", id: 4, name: "Phun sương", actuators: ["pump"], pumpBurst: { phase: "REST", until: at(9_000) } }];
    });
    pump().getByText(/Đang nghỉ giữa các lần, tự bật lại sau 9 giây/);
  });
  it("says when a light kept on by a Schedule or a Rule goes off", async () => {
    await open("/dieu-khien", (x) => {
      Object.assign(x.state.actuators!.ceilingLight, { isOn: true, power: 60, source: "SCHEDULE" });
      x.state.running = [{ kind: "SCHEDULE", id: 2, name: "Sáng cả ngày", actuators: ["ceilingLight"] }];
      x.answer = (p, m) => (p === "/schedules" && m === "GET" ? [200, { data: [{ id: 2, end: "17:00" }] }] : undefined);
    });
    await within(screen.getByRole("region", { name: "Đèn sưởi" })).findByText(/tự tắt lúc 17:00/);
  });
  it("counts down the connection check while a device is on", async () => {
    await open("/dieu-khien", (x) => { Object.assign(x.state.actuators!.ceilingLight, { isOn: true, power: 80, source: "MANUAL", leaseRemainingMs: 87_000 }); }); // 72 s to the next check + 15 s to spare
    within(screen.getByRole("region", { name: "Đèn sưởi" })).getByText("Kiểm tra kết nối trong 72 giây.");
  });
  it("while on, goes out by itself 3 seconds after the last change", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const s = await open("/dieu-khien", (x) => { Object.assign(x.state.actuators!.pump, { isOn: true, power: 100, state: "RUNNING", source: "MANUAL" }); });
    expect(pump().getByRole("button", { name: "Bật" }).getAttribute("aria-pressed")).toBe("true");
    expect(pump().getByRole("button", { name: "Tắt" }).getAttribute("aria-pressed")).toBe("false");
    await click(pump().getByRole("button", { name: "25 %" }));
    await click(pump().getByRole("button", { name: "50 %" }));
    pump().getByText("Đổi sang công suất 50 % sau 3 giây.");
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    pump().getByText("Đổi sang công suất 50 % sau 2 giây.");
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    pump().getByText("Đổi sang công suất 50 % sau 1 giây.");
    await act(async () => { await vi.advanceTimersByTimeAsync(900); });
    expect(s.sent).toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]!.body).toMatchObject({ actuator: "pump", power: 80 });
  });

  it("while off, a picked power waits for Bật", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const s = await open("/dieu-khien");
    expect(pump().getByRole("button", { name: "Tắt" }).getAttribute("aria-pressed")).toBe("true");
    await click(pump().getByRole("button", { name: "50 %" }));
    expect(pump().queryByText("Chọn mức rồi bấm Bật.")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(s.sent).toHaveLength(0);
    await click(pump().getByRole("button", { name: "Bật" }));
    expect(s.sent[0]!.body).toMatchObject({ actuator: "pump", power: 80 });
  });

  it("is retried under the same id after a network failure", async () => {
    const s = await open("/dieu-khien");
    s.isDown = true;
    await click(pump().getByRole("button", { name: "Bật" }));
    s.isDown = false;
    await click(await screen.findByRole("button", { name: "Thử lại" }));
    expect(s.sent).toHaveLength(2);
    expect(s.sent[1]!.body!.cmdId).toBe(s.sent[0]!.body!.cmdId);
  });

  it("is refused to all but an admin during maintenance; a banner says who locked it", async () => {
    const s = await open("/dieu-khien", (x) => { x.state.maintenance = { since: new Date().toISOString(), by: "lan" }; });
    screen.getByText("Đang khóa bảo trì");
    await click(screen.getByRole("button", { name: "Dừng tất cả" }));
    expect(s.sent).toHaveLength(0);
    screen.getByText("Quản trị đang khóa bảo trì nên chưa điều khiển được.");
  });
  it("still lets an admin control during maintenance", async () => {
    const s = await open("/dieu-khien", (x) => { x.role = "ADMIN"; x.state.maintenance = { since: new Date().toISOString(), by: "lan" }; });
    await click(screen.getByRole("button", { name: "Dừng tất cả" }));
    expect(s.sent[0]!.body).toMatchObject({ type: "STOP_ALL" });
  });
  it("is not sent while the greenhouse is away; a popup says why", async () => {
    const s = await open("/dieu-khien", (x) => { x.state.node.isOnline = false; });
    await click(screen.getByRole("button", { name: "Dừng tất cả" }));
    expect(s.sent).toHaveLength(0);
    screen.getByText("Nhà kính chưa kết nối nên không gửi lệnh được.");
  });

  it("from a person does not wait for the Cooldown; only rules and schedules do", async () => {
    const s = await open("/dieu-khien", (x) => {
      x.state.actuators!.pump.cooldownRemainingMs = 9000;
      x.answer = (p, m) => (p === "/schedules" && m === "GET" ? [200, { data: [{ id: 2, isEnabled: true, targets: [{ actuator: "pump", power: 70 }] }] }] : undefined);
    });
    await pump().findByText(/luật và lịch chờ thêm \d+ giây mới bật lại/);
    await click(pump().getByRole("button", { name: "Bật" }));
    expect(s.sent[0]!.body).toMatchObject({ actuator: "pump", power: 100 });
  });

  it("chime switch: flips at once and says what it does", async () => {
    const s = await open("/dieu-khien", (x) => { x.state.nodeSettings!.chimesEnabled = true; });
    const chime = screen.getByRole("switch", { name: "Báo hiệu bằng còi" });
    await click(chime);
    expect(chime.getAttribute("aria-checked")).toBe("false"); // before the Node's next report
    expect(s.sent[0]!.body).toMatchObject({ type: "SET_CONFIG", chimesEnabled: false });
    await screen.findByText("Tắt báo hiệu bằng còi");
    expect(screen.queryByText("Lưu cài đặt nhà kính")).toBeNull();
  });

  it("counts the way back to automatic from the minutes the admin set, never above them", async () => {
    await open("/dieu-khien", (x) => {
      x.state.modes = { ...x.state.modes, pump: { mode: "MANUAL", holdOffUntil: new Date(Date.now() + 601_900).toISOString() } };
      x.answer = (p, m) => (p === "/settings" && m === "GET" ? [200, { holdOffMinutes: 10, manualLeaseS: 90 }] : undefined);
    });
    await pump().findByText("Trở về tự động sau 10 phút.", { exact: false });
  });

  it("does not count the Cooldown down when no rule or schedule for that device is switched on", async () => {
    await open("/dieu-khien", (x) => {
      x.state.actuators!.pump.cooldownRemainingMs = 9000;
      x.answer = (p, m) => (p === "/rules" && m === "GET" ? [200, { data: [{ id: 4, isEnabled: false, targets: [{ actuator: "pump", power: 70 }] }] }] : undefined);
    });
    await pump().findByText("Đang tắt", { exact: false });
    await new Promise((r) => setTimeout(r, 50)); // the rule list has arrived
    expect(pump().queryByText(/chờ thêm/)).toBeNull();
  });

  it("from a viewer never leaves the page", async () => {
    const s = await open("/dieu-khien", (x) => { x.role = "VIEWER"; });
    expect(screen.queryByRole("button", { name: "Dừng tất cả" })).toBeNull();
    await click(pump().getByRole("button", { name: "Bật" }));
    expect(s.sent).toHaveLength(0);
    screen.getByText(/Tài khoản của bạn chỉ được xem/);
  });
});

describe("old numbers", () => {
  it("stop looking current when the server has gone quiet", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    await open("/");
    expect(screen.getAllByText("Số đo tốt")).toHaveLength(2);
    await act(async () => { vi.advanceTimersByTime(32_000); });
    expect(screen.getAllByText("Đã cũ, không phải hiện tại")).toHaveLength(2);
    screen.getByText("Dữ liệu đã cũ");
  });

  it("the page says when the server itself is gone", async () => {
    const s = await open("/");
    s.isDown = true;
    s.drop();
    await waitFor(() => screen.getByText("Trang đang tự nối lại. Nhà kính vẫn tự giữ an toàn cho bơm."));
    // Without the server nobody can tell how the broker and the greenhouse are: not shown as down, not as up.
    expect(links()).toEqual(["Máy chủ: mất liên lạc", "Broker: không rõ", "Nhà kính: không rõ"]);
  });

  it("keeps working by polling when the live connection cannot open", async () => {
    const s = await open("/dieu-khien");
    s.drop();
    await waitFor(() => expect(links()).toEqual(["Máy chủ: trực tuyến", "Broker: trực tuyến", "Nhà kính: trực tuyến"]));
  });

  it("a suspect value is not shown as a number", async () => {
    await open("/", (s) => { s.state.reading!.humidity = { raw: 92, filtered: null, calibrated: null, quality: "SUSPECT", reason: "SPIKE" }; });
    screen.getByText("Nghi ngờ: nhảy vọt bất thường");
    screen.getByText("Số đo thô 92 %");
  });
});

describe("the session", () => {
  it("ending anywhere leads back to the login page", async () => {
    const s = await open("/");
    s.drop(4401);
    screen.getByRole("heading", { name: "Đăng nhập" });
    screen.getByText("Đã hết phiên đăng nhập");
  });
  it("a wrong password is explained in the form", async () => {
    await open("/", (s) => { s.answer = (p) => (p === "/me" ? [401, { error: { code: "NOT_LOGGED_IN", message: "", details: {} } }] : p === "/sessions" ? [401, { error: { code: "INVALID_CREDENTIALS", message: "", details: {} } }] : undefined); });
    fireEvent.change(screen.getByLabelText("Tên đăng nhập"), { target: { value: "lan" } });
    fireEvent.change(screen.getByLabelText("Mật khẩu"), { target: { value: "x" } });
    await act(async () => { fireEvent.submit(screen.getByLabelText("Mật khẩu").closest("form")!); });
    expect(screen.getByRole("alert").textContent).toBe("Sai tên đăng nhập hoặc mật khẩu.");
  });
  it("hides administration from others, even by address", async () => {
    await open("/quan-tri");
    expect(screen.queryByText("Tài khoản", { selector: "h2" })).toBeNull();
    screen.getByRole("heading", { level: 1, name: "Tổng quan" });
  });
});

describe("the rule form", () => {
  const save = () => act(async () => { fireEvent.submit(screen.getByRole("form", { name: "Thêm luật" })); });
  /** A new rule starts with nothing chosen; pick the pump and what it watches. */
  const newRule = async (metric: "Độ ẩm" | "Nhiệt độ" = "Độ ẩm") => {
    await click(screen.getByRole("button", { name: "Thêm luật" }));
    await click(screen.getByRole("checkbox", { name: "Bơm phun sương" }));
    await click(screen.getByRole("radio", { name: metric }));
  };
  it("starts with no device and nothing watched, and says what to choose first", async () => {
    const s = await open("/luat");
    await click(screen.getByRole("button", { name: "Thêm luật" }));
    expect(screen.getAllByRole("checkbox").filter((c) => (c as HTMLInputElement).checked)).toHaveLength(0);
    expect(screen.getAllByRole("radio").filter((r) => (r as HTMLInputElement).checked)).toHaveLength(0);
    expect(screen.queryByLabelText("Ngưỡng dưới (%)")).toBeNull();
    screen.getByText("Chọn ít nhất một thiết bị.");
    await click(screen.getByRole("checkbox", { name: "Bơm phun sương" }));
    screen.getByText("Chọn theo dõi độ ẩm hay nhiệt độ.");
    fireEvent.change(screen.getByLabelText("Tên luật"), { target: { value: "Giữ ẩm" } });
    await save();
    expect(s.sent).toHaveLength(0);
    await screen.findByText("Chưa lưu được luật");
  });
  it("bounds each Burst by the admin's safety limits", async () => {
    await open("/luat");
    await newRule();
    expect(screen.getByLabelText("Mỗi lượt chạy (giây)").getAttribute("max")).toBe("15");
    expect(screen.getByLabelText("Nghỉ giữa các lượt (giây)").getAttribute("min")).toBe("10");
    screen.getByText("Từ 1 đến 15 giây"); screen.getByText("Tối thiểu 10 giây");
    screen.getByText("Ngưỡng an toàn tối thiểu của Quản trị.");
  });
  it("maps the lower and upper limit onto on and off", async () => {
    const s = await open("/luat");
    await newRule();
    fireEvent.change(screen.getByLabelText("Tên luật"), { target: { value: "Giữ ẩm" } });
    fireEvent.change(screen.getByLabelText("Ngưỡng dưới (%)"), { target: { value: "55" } });
    screen.getByText("Khi độ ẩm dưới 55 % thì bật bơm 100 %; lên tới 65 % thì tắt.");
    await save();
    expect(s.sent[0]!.body).toMatchObject({ onWhen: "BELOW", onAt: 55, offAt: 65, burstS: 15, restS: 300 });
  });
  it("a limit outside the sensor range is refused in Vietnamese and never sent", async () => {
    const s = await open("/luat");
    await newRule("Nhiệt độ");
    fireEvent.change(screen.getByLabelText("Ngưỡng trên (°C)"), { target: { value: "100" } });
    screen.getByText("Từ -20 đến 60 °C");
    await save();
    expect(s.sent).toHaveLength(0);
    await screen.findByText("Chưa lưu được luật");
  });
  it("a power above 100 % is refused, never saved as 100 %", async () => {
    const s = await open("/luat");
    await newRule();
    fireEvent.change(screen.getByLabelText("Tên luật"), { target: { value: "Giữ ẩm" } });
    fireEvent.change(screen.getByLabelText("Công suất bơm phun sương (%)"), { target: { value: "150" } });
    screen.getByText("Công suất từ 1 đến 100 %.");
    await save();
    expect(s.sent).toHaveLength(0);
    await screen.findByText("Chưa lưu được luật");
  });
  it("reverses them when the rule turns on above", async () => {
    const s = await open("/luat");
    await newRule("Nhiệt độ");
    screen.getByText("Khi nhiệt độ trên 32 °C thì bật bơm 100 %; xuống tới 30 °C thì tắt.");
    await save();
    expect(s.sent[0]!.body).toMatchObject({ onWhen: "ABOVE", onAt: 32, offAt: 30 });
  });
  it("a refusal from the server lands on the field and in a popup", async () => {
    await open("/luat", (s) => { s.answer = (p, m) => (p === "/rules" && m === "POST" ? [422, { error: { code: "VALIDATION_ERROR", message: "", details: { field: "burstS", max: 12 } } }] : undefined); });
    await newRule();
    await save();
    screen.getByText("Chưa lưu được luật");
    expect(screen.getAllByText(/Thời gian mỗi lượt bơm không được quá 12/).length).toBe(2);
  });
});

it("shows rain only as dry or raining, next to the humidity", async () => {
  await open("/", (s) => { s.state.rain = { wetPercent: 85 }; });
  expect(document.querySelector(".reading.rain")!.textContent).toBe("Thời tiếtMưa");
  expect(screen.getByRole("region", { name: "Đang chạy" }).textContent).not.toContain("mưa");
  expect(screen.queryByText(/85/)).toBeNull();
});

it("marks the last rain reading as old once the greenhouse is away", async () => {
  await open("/", (s) => { s.state.rain = { wetPercent: 10 }; s.state.node.isOnline = false; });
  const tile = document.querySelector(".reading.rain")!;
  expect(tile.textContent).toBe("Thời tiếtKhôLần cuối");
});

it("says when the greenhouse went offline, to the second", async () => {
  await open("/", (s) => { s.state.node.isOnline = false; s.state.node.lastSeenAt = "2026-12-19T15:04:09.000Z"; });
  expect(links()).toEqual(["Máy chủ: trực tuyến", "Broker: trực tuyến", "Nhà kính: ngoại tuyến lúc 22:04:09"]);
});

it("shows the server, the broker and the greenhouse apart, to every role", async () => {
  await open("/", (s) => { s.role = "VIEWER"; s.state.isBrokerConnected = false; s.state.node.isOnline = false; });
  // Without the broker the server cannot hear the greenhouse, so its state is unknown, not "offline".
  expect(links()).toEqual(["Máy chủ: trực tuyến", "Broker: mất kết nối", "Nhà kính: không rõ"]);
  expect([...document.querySelectorAll(".connection > span")].map((x) => x.className)).toEqual(["ok", "bad", "unknown"]);
});

it("puts a dash between the date and the time in the top bar", async () => {
  await open("/");
  expect(document.querySelector(".clock")!.textContent).toMatch(/^(Thứ|Chủ) .+, \d{2}\/\d{2}\/\d{4} – \d{2}:\d{2}:\d{2}$/);
});

it("shows only the clock time of the newest reading, next to the recent readings", async () => {
  await open("/", (s) => { s.state.reading!.measuredAt = "2026-12-19T15:05:00.000Z"; });
  const head = screen.getByRole("heading", { name: "Số đo gần đây" }).parentElement!;
  expect(head.textContent).toContain("Đo lúc 22:05:00");
  expect(screen.queryByText(/giây trước|phút trước/)).toBeNull();
});

describe("air humidity bar", () => {
  const rule = (over: object = {}) => ({ id: 1, name: "Giữ ẩm cho cây", isEnabled: true, targets: [{ actuator: "pump", power: 70 }], chime: true, metric: "HUMIDITY", onWhen: "BELOW", onAt: 40, offAt: 50, burstS: 10, restS: 20, pausedReason: null, updatedAt: "2026-12-19T15:00:00.000Z", updatedBy: "lan", ...over });
  const withRules = (rules: object[], humidity = 45) => (s: Awaited<ReturnType<typeof open>>) => {
    s.state.reading!.humidity.calibrated = humidity;
    s.answer = (p, m) => (p === "/rules" && m === "GET" ? [200, { data: rules }] : undefined);
  };
  it("takes Khô, Phù hợp and Ẩm from the humidity Rule that waters", async () => {
    await open("/", withRules([rule()], 45));
    const bar = await screen.findByRole("meter", { name: "Độ ẩm không khí" });
    expect(bar.getAttribute("aria-valuetext")).toBe("45 %, Phù hợp");
    screen.getByText("Theo luật “Giữ ẩm cho cây”: dưới 40 % là khô, trên 50 % là ẩm.");
    expect(document.querySelector(".dryness-scale")!.textContent).toBe("KhôPhù hợpẨm");
    expect(screen.queryByText(/VPD|kPa/)).toBeNull();
  });
  it("calls below the watering limit Khô and above the stop limit Ẩm", async () => {
    await open("/", withRules([rule()], 35));
    expect((await screen.findByRole("meter")).getAttribute("aria-valuetext")).toBe("35 %, Khô");
  });
  it("calls above the stop limit Ẩm", async () => {
    await open("/", withRules([rule()], 70));
    expect((await screen.findByRole("meter")).getAttribute("aria-valuetext")).toBe("70 %, Ẩm");
  });
  it("ignores Rules that are off, about temperature or only for the light", async () => {
    await open("/", withRules([rule({ isEnabled: false }), rule({ metric: "TEMPERATURE" }), rule({ targets: [{ actuator: "ceilingLight", power: 50 }] })]));
    await screen.findByText("Chưa có luật độ ẩm nào đang bật để so sánh.");
    expect(screen.queryByRole("meter")).toBeNull();
  });
  it("is not drawn from a suspect reading", async () => {
    await open("/", (s) => { withRules([rule()])(s); s.state.reading!.humidity = { raw: 92, filtered: null, calibrated: null, quality: "SUSPECT", reason: "SPIKE" }; });
    await screen.findByText("Chưa có số đo độ ẩm tốt.");
    expect(screen.queryByRole("meter")).toBeNull();
  });
  it("says so when the readings are old", async () => {
    await open("/", (s) => { withRules([rule()])(s); s.state.isStale = true; });
    await screen.findByText("Số đo cũ");
  });
});

describe("what is running now", () => {
  const at = "2026-12-19T15:00:00.000Z";
  const rule = (id: number, name: string, over: object = {}) => ({ id, name, isEnabled: true, targets: [{ actuator: "pump", power: 70 }], chime: true, metric: "HUMIDITY", onWhen: "BELOW", onAt: 40, offAt: 45, burstS: 10, restS: 20, pausedReason: null, updatedAt: at, updatedBy: "lan", ...over });
  const schedule = (id: number, name: string, over: object = {}) => ({ id, name, isEnabled: true, targets: [{ actuator: "ceilingLight", power: 80 }], chime: true, days: ["MON", "WED", "FRI"], start: "03:15", end: "05:45", burstS: null, restS: null, updatedAt: at, updatedBy: "lan", ...over });
  const serve = (rules: object[], schedules: object[], running: object[] = []) => (s: Awaited<ReturnType<typeof open>>) => {
    s.state.running = running as typeof s.state.running;
    s.answer = (p, m) => (m !== "GET" ? undefined : p === "/rules" ? [200, { data: rules }] : p === "/schedules" ? [200, { data: schedules }] : undefined);
  };
  const rows = async () => {
    const list = await screen.findByRole("list", { name: "Những gì đang bật" });
    return [...list.querySelectorAll("li")].map((x) => x.textContent);
  };
  it("puts a running Schedule above a running Rule, as the automation ranks them", async () => {
    await open("/", serve([rule(1, "Giữ ẩm cho cây")], [schedule(3, "Chiếu sáng buổi sớm")], [
      { kind: "RULE", id: 1, name: "Giữ ẩm cho cây", actuators: ["pump"] }, { kind: "SCHEDULE", id: 3, name: "Chiếu sáng buổi sớm", actuators: ["ceilingLight"] },
    ]));
    expect(await rows()).toEqual(["Chiếu sáng buổi sớmLịch · đang bật đèn sưởi", "Giữ ẩm cho câyLuật · đang bật bơm"]);
  });
  it("puts devices switched on by hand first, with their power", async () => {
    await open("/", (s) => {
      serve([rule(1, "Giữ ẩm cho cây")], [])(s);
      s.state.actuators!.pump = { ...s.state.actuators!.pump, isOn: true, power: 100, state: "RUNNING" };
      s.state.actuators!.ceilingLight = { ...s.state.actuators!.ceilingLight, isOn: true, power: 50 };
      s.state.modes = { pump: { mode: "MANUAL", holdOffUntil: null }, ceilingLight: { mode: "MANUAL", holdOffUntil: null } };
    });
    expect(await rows()).toEqual(["Bơm phun sươngThủ công · công suất 100 %", "Đèn sưởiThủ công · công suất 50 %", "Giữ ẩm cho câyLuật · chờ độ ẩm dưới 40 %"]);
  });
  it("lists what is switched on, running first, and says what the others wait for", async () => {
    await open("/", serve(
      [rule(1, "Giữ ẩm cho cây"), rule(2, "Sưởi đèn khi lạnh", { isEnabled: false, metric: "TEMPERATURE" })],
      [schedule(3, "Chiếu sáng buổi sớm"), schedule(4, "Sáng cả ngày", { days: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"], start: "00:00", end: "23:59" })],
      [{ kind: "SCHEDULE", id: 4, name: "Sáng cả ngày", actuators: ["ceilingLight"] }],
    ));
    expect(await rows()).toEqual([
      "Sáng cả ngàyLịch · đang bật đèn sưởi",
      "Chiếu sáng buổi sớmLịch · chờ Thứ Hai, Thứ Tư, Thứ Sáu, 03:15 – 05:45",
      "Giữ ẩm cho câyLuật · chờ độ ẩm dưới 40 %",
    ]);
  });
  it("lists every one, and lets the list scroll from the fourth on", async () => {
    await open("/", serve([rule(1, "A"), rule(2, "B", { targets: [{ actuator: "ceilingLight", power: 50 }] })], [schedule(3, "C"), schedule(4, "D")]));
    expect(await rows()).toHaveLength(4);
  });
  it("says when nothing is switched on", async () => {
    await open("/", serve([rule(1, "A", { isEnabled: false })], []));
    await screen.findByText("Không có thiết bị, yêu cầu nào đang bật.");
  });
  it("shows only Rules and Schedules: no device rows and no link to the controls", async () => {
    await open("/");
    const box = screen.getByRole("region", { name: "Đang chạy" });
    expect(box.textContent).not.toMatch(/Bơm phun sương|Đèn sưởi|Mở bảng điều khiển/);
  });
});

it("gives temperature, humidity and rain an icon each", async () => {
  await open("/", (s) => { s.state.rain = { wetPercent: 10 }; });
  for (const c of ["temperature", "humidity", "rain"]) expect(document.querySelector(`.reading.${c} h2 svg`)).not.toBeNull();
});

it("a popup that waits for a decision is not pushed out by newer ones", () => {
  function Fire() {
    const toast = useToast();
    return <button type="button" onClick={() => { toast({ tone: "warn", title: "Cần quyết định", action: { label: "Làm", run: () => {} } }); for (let i = 0; i < 5; i++) toast({ tone: "ok", title: `Tin ${i}` }); }}>fire</button>;
  }
  render(<ToastProvider><Fire /></ToastProvider>);
  fireEvent.click(screen.getByText("fire"));
  screen.getByText("Cần quyết định");
  screen.getByText("Tin 4");
  expect(screen.queryByText("Tin 0")).toBeNull();
});

it("a paused rule raises a popup that can turn it back on", async () => {
  const s = await open("/");
  s.push({ type: "DECISION", data: { at: new Date().toISOString(), actuator: "pump", ruleType: "RULE", ruleId: 4, ruleName: "Giữ ẩm", outcome: "PAUSED", reason: "NO_EFFECT", inputs: { bursts: 3 }, cmdId: null } as never });
  screen.getByText("Đã tạm dừng luật “Giữ ẩm”");
  await click(screen.getByRole("button", { name: "Bật lại luật" }));
  expect(s.sent[0]).toMatchObject({ method: "PATCH", path: "/rules/4", body: { isEnabled: true } });
});

it("a schedule paused because the heater did not warm raises a popup that can turn it back on", async () => {
  const s = await open("/");
  s.push({ type: "DECISION", data: { at: new Date().toISOString(), actuator: "ceilingLight", kind: "SCHEDULE", ruleId: 7, ruleName: "Sưởi đêm", outcome: "PAUSED", reason: "NO_HEAT", inputs: { minutes: 10, rise: 1 }, cmdId: null } as never });
  screen.getByText("Đã tạm dừng lịch “Sưởi đêm”");
  screen.getByText("Đèn sưởi bật 10 phút mà nhiệt độ không tăng được 1 °C.");
  await click(screen.getByRole("button", { name: "Bật lại lịch" }));
  expect(s.sent[0]).toMatchObject({ method: "PATCH", path: "/schedules/7", body: { isEnabled: true } });
});

it("says once that a rule or schedule is done, even when it drives both devices", async () => {
  const s = await open("/");
  const done = (actuator: string, kind: string, ruleId: number, ruleName: string, reason: string) =>
    s.push({ type: "DECISION", data: { at: new Date().toISOString(), actuator, kind, ruleId, ruleName, outcome: "DONE", reason, inputs: {}, cmdId: null } as never });
  done("pump", "THRESHOLD", 4, "Giữ ẩm", "REACHED_OFF_LIMIT");
  done("pump", "SCHEDULE", 7, "Tưới sáng", "WINDOW_ENDED");
  done("ceilingLight", "SCHEDULE", 7, "Tưới sáng", "WINDOW_ENDED");
  screen.getByText("Luật “Giữ ẩm” hoàn thành");
  expect(screen.getAllByText("Lịch “Tưới sáng” hoàn thành")).toHaveLength(1);
  screen.getByText("Hết khung giờ của lịch.");
});

it("does not pop up the pump's run limit: the rule or schedule says when it is done", async () => {
  const s = await open("/");
  const at = new Date().toISOString();
  s.push({ type: "EVENT", data: { id: 1, at, receivedAt: at, level: "WARN", code: "PUMP_RUN_LIMIT", message: "", actuator: "pump" } as never });
  s.push({ type: "EVENT", data: { id: 2, at, receivedAt: at, level: "ERROR", code: "PUMP_FAULT", message: "", actuator: "pump" } as never });
  expect(screen.queryByText("Bơm tự tắt vì đủ thời gian tối đa")).toBeNull();
  screen.getByText("Bơm báo lỗi và đã tắt");
});

it("offers 10 and 30 minutes as well as hours for the recent readings", async () => {
  await open("/");
  const group = await screen.findByRole("group", { name: "Khoảng thời gian" });
  expect([...group.querySelectorAll("label")].map((l) => l.textContent)).toEqual(["10 phút", "30 phút", "1 giờ", "6 giờ", "24 giờ"]);
});

it("after Stop All, says that every Rule and Schedule is off and where to switch them back on", async () => {
  const { outcomeToast } = await import("../src/lib/commands.tsx");
  const c = { cmdId: "x", type: "STOP_ALL", actuator: null, power: null, config: null, source: "MANUAL", issuedBy: "a", isRenewal: false, outcome: "CONFIRMED", reason: null, remainingMs: null, issuedAt: "", ackedAt: null } as const;
  expect(outcomeToast(c, 60)).toEqual({ tone: "ok", title: "Dừng tất cả", detail: "Mọi yêu cầu đã dừng lại." });
});
