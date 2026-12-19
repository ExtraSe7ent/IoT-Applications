import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToast } from "../src/lib/toasts.tsx";
import { open, record } from "./server.tsx";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const pump = () => within(screen.getByRole("region", { name: "Bơm phun sương" }));
const click = (el: HTMLElement) => act(async () => { fireEvent.click(el); });

describe("a Command", () => {
  it("counts as done only when the greenhouse says so", async () => {
    const s = await open("/dieu-khien");
    await click(pump().getByRole("button", { name: "Bật" }));
    expect(s.sent[0]).toMatchObject({ path: "/commands", body: { type: "SET_ACTUATOR", actuator: "pump", power: 100 } });
    screen.getByText("Bật bơm 100 %: đang gửi");
    pump().getByText("Đang tắt");
    s.push(record(s.sent[0]!.body!.cmdId as string, { power: 100 }));
    screen.getByText("Bật bơm 100 %: đã thực hiện");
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
    screen.getByText("Bật bơm 100 %: đang gửi");
    await act(async () => { await vi.advanceTimersByTimeAsync(7_000); });
    screen.getByText("Bật bơm 100 %: chưa xác nhận sau 5 giây");
  });

  it("takes its power from a quick button or the number box", async () => {
    const s = await open("/dieu-khien");
    // People see 1–100 for the pump; 75 of those is 90 % of real power when the pump starts at 60 %.
    await click(pump().getByRole("button", { name: "75 %" }));
    await click(pump().getByRole("button", { name: "Bật" }));
    expect(s.sent[0]!.body).toMatchObject({ actuator: "pump", power: 90 });
    const light = within(screen.getByRole("region", { name: "Đèn trần" }));
    fireEvent.change(light.getByRole("spinbutton", { name: "Công suất đèn trần (%)" }), { target: { value: "40" } });
    await click(light.getByRole("button", { name: "Bật" }));
    expect(s.sent[1]!.body).toMatchObject({ actuator: "ceilingLight", power: 40 });
  });

  it("sends 1 % of the pump as the slowest power it turns at", async () => {
    const s = await open("/dieu-khien");
    fireEvent.change(pump().getByRole("spinbutton", { name: "Công suất bơm (%)" }), { target: { value: "1" } });
    await click(pump().getByRole("button", { name: "Bật" }));
    expect(s.sent[0]!.body).toMatchObject({ actuator: "pump", power: 60 });
    s.push(record(s.sent[0]!.body!.cmdId as string, { power: 60 }));
    screen.getByText("Bật bơm 1 %: đã thực hiện");
  });

  it("is not sent with a power outside 1–100; a popup says why", async () => {
    const s = await open("/dieu-khien");
    fireEvent.change(pump().getByRole("spinbutton", { name: "Công suất bơm (%)" }), { target: { value: "0" } });
    await click(pump().getByRole("button", { name: "Bật" }));
    expect(s.sent).toHaveLength(0);
    screen.getByText(/Chọn công suất từ 1 đến 100 %/, { selector: ".toast *" });
  });

  it("while on, goes out by itself 3 seconds after the last change", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const s = await open("/dieu-khien", (x) => { Object.assign(x.state.actuators!.pump, { isOn: true, power: 100, state: "RUNNING", source: "MANUAL" }); });
    expect(pump().getByRole("button", { name: "Bật" }).getAttribute("aria-pressed")).toBe("true");
    expect(pump().getByRole("button", { name: "Tắt" }).getAttribute("aria-pressed")).toBe("false");
    await click(pump().getByRole("button", { name: "25 %" }));
    await click(pump().getByRole("button", { name: "50 %" }));
    pump().getByText("Sẽ đổi sang 50 % khi bạn ngừng chỉnh 3 giây.");
    await act(async () => { await vi.advanceTimersByTimeAsync(2_900); });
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
    pump().getByText("Chọn mức rồi bấm Bật.");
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

  it("is not sent while the greenhouse is away; a popup says why", async () => {
    const s = await open("/dieu-khien", (x) => { x.state.node.isOnline = false; });
    await click(screen.getByRole("button", { name: "Dừng tất cả" }));
    expect(s.sent).toHaveLength(0);
    screen.getByText("Nhà kính chưa kết nối nên không gửi lệnh được.");
  });

  it("from a person does not wait for the Cooldown; only rules and schedules do", async () => {
    const s = await open("/dieu-khien", (x) => { x.state.actuators!.pump.cooldownRemainingMs = 9000; });
    pump().getByText(/luật và lịch chờ thêm \d+ giây mới bật lại/);
    await click(pump().getByRole("button", { name: "Bật" }));
    expect(s.sent[0]!.body).toMatchObject({ actuator: "pump", power: 100 });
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
  });

  it("keeps working by polling when the live connection cannot open", async () => {
    const s = await open("/dieu-khien");
    s.drop();
    await waitFor(() => screen.getByText("Nhà kính trực tuyến"));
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
  it("maps the lower and upper limit onto on and off", async () => {
    const s = await open("/luat");
    await click(screen.getByRole("button", { name: "Thêm luật" }));
    fireEvent.change(screen.getByLabelText("Tên luật"), { target: { value: "Giữ ẩm" } });
    fireEvent.change(screen.getByLabelText("Ngưỡng dưới (%)"), { target: { value: "55" } });
    screen.getByText("Khi độ ẩm dưới 55 % thì bật bơm 100 %; lên tới 65 % thì tắt.");
    await save();
    expect(s.sent[0]!.body).toMatchObject({ onWhen: "BELOW", onAt: 55, offAt: 65, burstS: 15, restS: 300 });
  });
  it("reverses them when the rule turns on above", async () => {
    const s = await open("/luat");
    await click(screen.getByRole("button", { name: "Thêm luật" }));
    await click(screen.getByRole("radio", { name: "Nhiệt độ" }));
    screen.getByText("Khi nhiệt độ trên 32 °C thì bật bơm 100 %; xuống tới 30 °C thì tắt.");
    await save();
    expect(s.sent[0]!.body).toMatchObject({ onWhen: "ABOVE", onAt: 32, offAt: 30 });
  });
  it("a refusal from the server lands on the field and in a popup", async () => {
    await open("/luat", (s) => { s.answer = (p, m) => (p === "/rules" && m === "POST" ? [422, { error: { code: "VALIDATION_ERROR", message: "", details: { field: "burstS", max: 12 } } }] : undefined); });
    await click(screen.getByRole("button", { name: "Thêm luật" }));
    await save();
    screen.getByText("Chưa lưu được luật");
    expect(screen.getAllByText(/Thời gian mỗi đợt bơm không được quá 12/).length).toBe(2);
  });
});

it("shows rain only as dry or raining, next to the humidity", async () => {
  await open("/", (s) => { s.state.rain = { wetPercent: 85 }; });
  expect(screen.getByRole("region", { name: "Số đo mới nhất" }).textContent).toContain("Mưa");
  expect(screen.getByRole("region", { name: "Thiết bị" }).textContent).not.toContain("mưa");
  expect(screen.queryByText(/85/)).toBeNull();
});

it("marks the last rain reading as old once the greenhouse is away", async () => {
  await open("/", (s) => { s.state.rain = { wetPercent: 10 }; s.state.node.isOnline = false; });
  const tile = document.querySelector(".reading.rain")!;
  expect(tile.textContent).toBe("MưaKhôLần cuối");
});

it("says when the greenhouse went offline, to the second", async () => {
  await open("/", (s) => { s.state.node.isOnline = false; s.state.node.lastSeenAt = "2026-12-19T15:04:09.000Z"; });
  screen.getByText("Nhà kính ngoại tuyến lúc 22:04:09");
});

it("puts a dash between the date and the time in the top bar", async () => {
  await open("/");
  expect(document.querySelector(".clock")!.textContent).toMatch(/^Thứ .+, \d{2}\/\d{2}\/\d{4} – \d{2}:\d{2}:\d{2}$/);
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
  it("lists the Rules and Schedules driving a device, at most three", async () => {
    await open("/", (s) => { s.state.running = [
      { kind: "RULE", id: 1, name: "Giữ ẩm cho cây", actuators: ["pump"] },
      { kind: "SCHEDULE", id: 2, name: "Chiếu sáng buổi sớm", actuators: ["ceilingLight"] },
      { kind: "SCHEDULE", id: 3, name: "Phun và chiếu", actuators: ["pump", "ceilingLight"] },
      { kind: "RULE", id: 4, name: "Thứ tư", actuators: ["pump"] },
    ]; });
    const list = screen.getByRole("list", { name: "Luật và lịch đang chạy" });
    expect([...list.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "Giữ ẩm cho câyLuật · bơm", "Chiếu sáng buổi sớmLịch · đèn trần", "Phun và chiếuLịch · bơm, đèn trần",
    ]);
  });
  it("says when nothing is running", async () => {
    await open("/");
    screen.getByText("Không có luật hay lịch nào đang chạy.");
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
