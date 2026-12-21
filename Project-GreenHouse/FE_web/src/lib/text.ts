// Every code the server or the Node can send, in plain Vietnamese.
import type { ActuatorId, AlertCode, CommandRecord, CommandSource, Day, DecisionEntry, MetricValue, PausedReason, Role, ScheduleInput, ServerSettings, Target, ThresholdRuleInput } from "@greenhouse/contract";
import { ApiError } from "./api.ts";
import { toShown } from "./power.ts";
import { formatDuration } from "./time.ts";

export const ACTUATOR: Record<ActuatorId, string> = { pump: "bơm", ceilingLight: "đèn sưởi" };
export const ROLE: Record<Role, string> = { VIEWER: "Người xem", OPERATOR: "Người vận hành", ADMIN: "Quản trị" };
export const SOURCE: Record<CommandSource, string> = { MANUAL: "Người dùng", RULE: "Luật tự động", SCHEDULE: "Lịch hẹn giờ" };
export const DAY: Record<Day, string> = { MON: "Thứ Hai", TUE: "Thứ Ba", WED: "Thứ Tư", THU: "Thứ Năm", FRI: "Thứ Sáu", SAT: "Thứ Bảy", SUN: "Chủ Nhật" };
/** Pump first, everywhere. */
export const DEVICES: readonly ActuatorId[] = ["pump", "ceilingLight"];
export const ALERT: Record<AlertCode, { title: string; detail: string }> = {
  NODE_OFFLINE: { title: "Nhà kính chưa kết nối", detail: "Số liệu bên dưới là lần cuối nhận được. Chưa thể gửi lệnh; hãy kiểm tra nguồn điện và Wi-Fi của nhà kính." },
  DATA_STALE: { title: "Dữ liệu đã cũ", detail: "Chưa có số đo mới trong thời gian cho phép. Đừng coi các số này là hiện tại." },
  SENSOR_FAULT: { title: "Cảm biến không cho số đo", detail: "Bơm bị khóa cho tới khi cảm biến đo lại được." },
  PUMP_FAULT: { title: "Bơm đang báo lỗi", detail: "Nhà kính đã tự tắt bơm để an toàn và sẽ tự mở khóa khi hết lỗi." },
  RULE_NO_EFFECT: { title: "Đã tạm dừng vì bơm không có tác dụng", detail: "Bơm nhiều lượt liên tiếp mà độ ẩm không tăng lên. Kiểm tra nước và vòi phun rồi bật lại." },
  RULE_NO_HEAT: { title: "Đã tạm dừng vì đèn sưởi không làm ấm", detail: "Đèn sưởi bật lâu mà nhiệt độ không tăng lên. Kiểm tra bóng đèn rồi bật lại." },
};

const REASON: Record<string, string> = {
  // why the Node refused
  COOLDOWN: "bơm đang nghỉ giữa hai lần chạy", FAULT: "bơm đang báo lỗi", SENSOR_INVALID: "cảm biến chưa có số đo hợp lệ nên không được bơm",
  LEASE_REQUIRED: "lệnh tự động thiếu thời hạn", LEASE_ENDED: "thiết bị đã tự tắt vì mất kết nối trước khi được gia hạn", EXPIRED: "lệnh tới nơi quá muộn", INVALID_VALUE: "giá trị ngoài khoảng cho phép",
  UNKNOWN_ACTUATOR: "nhà kính không có thiết bị này", UNKNOWN_COMMAND: "nhà kính không hiểu lệnh này", MALFORMED: "lệnh bị lỗi định dạng",
  READ_ONLY_BRIDGE: "nhà kính đang chạy cầu nối thử (P0), chỉ gửi số đo, chưa nhận lệnh điều khiển",
  // why a Rule decided something
  BELOW_ON_LIMIT: "số đo xuống dưới ngưỡng dưới", ABOVE_ON_LIMIT: "số đo lên trên ngưỡng trên", IN_BAND_KEEPS_ON: "số đo ở giữa hai ngưỡng, đang chạy thì chạy tiếp",
  IN_BAND_STAYS_OFF: "số đo ở giữa hai ngưỡng, đang tắt thì vẫn tắt", REACHED_OFF_LIMIT: "số đo đã tới ngưỡng tắt", NOTHING_ACTIVE: "không có luật hay lịch nào cần chạy",
  SCHEDULE_ACTIVE: "đang trong khung giờ của lịch", DATA_STALE: "số đo đã cũ nên không dùng để quyết định", BURST_END: "hết một lượt bơm, nghỉ trước lượt sau",
  NO_EFFECT: "bơm nhiều lượt mà độ ẩm không tăng lên", NODE_OFFLINE: "nhà kính chưa kết nối", MANUAL_MODE: "đang để người dùng điều khiển",
  SERVER_WAS_OFF: "máy chủ tắt suốt khung giờ này", NO_HEAT: "đèn sưởi bật lâu mà nhiệt độ không tăng lên", WINDOW_ENDED: "hết khung giờ của lịch",
  // why a Reading is not good
  I2C_TIMEOUT: "mạch Uno không trả lời", SENSOR_ERROR: "cảm biến đọc lỗi", OUT_OF_RANGE: "ngoài dải đo của cảm biến", SPIKE: "nhảy vọt bất thường", NO_VALUE: "không có giá trị",
};
export const reasonText = (code: string | null) => (code ? (REASON[code] ?? code) : "không rõ lý do");

export const OUTCOME: Record<CommandRecord["outcome"], string> = {
  PENDING: "Đang chờ nhà kính", CONFIRMED: "Đã thực hiện", REJECTED: "Bị từ chối", DUPLICATE: "Đã nhận từ trước", EXPIRED: "Chưa xác nhận",
  LATE_CONFIRMED: "Đã thực hiện (báo muộn)", LATE_REJECTED: "Bị từ chối (báo muộn)",
};
export const DECISION: Record<DecisionEntry["outcome"], string> = {
  ON: "Bật", OFF: "Tắt", KEEP: "Giữ nguyên", WAIT: "Chờ", BLOCKED: "Nhà kính từ chối", PAUSED: "Tạm dừng", MISSED: "Lỡ lịch", DONE: "Hoàn thành",
};

const EVENT: Record<string, string> = {
  BOOT: "Nhà kính khởi động", WIFI_CONNECTED: "Đã vào Wi-Fi", BROKER_CONNECTED: "Đã nối máy chủ", BROKER_LOST: "Mất kết nối máy chủ",
  FAILSAFE_ENTERED: "Mất kết nối quá lâu, nhà kính tắt thiết bị do luật hoặc lịch bật", FAILSAFE_CLEARED: "Hết chế độ an toàn", ACTUATOR_CHANGED: "Thiết bị đổi trạng thái",
  PUMP_RUN_LIMIT: "Bơm tự tắt vì đủ thời gian tối đa", PUMP_FAULT: "Bơm báo lỗi và đã tắt", PUMP_FAULT_CLEARED: "Bơm hết lỗi", LEASE_EXPIRED: "Lệnh tự động hết hạn, thiết bị đã tắt",
  SENSOR_FAULT: "Cảm biến không cho số đo", SENSOR_RECOVERED: "Cảm biến đo lại được", SETTINGS_CHANGED: "Cài đặt nhà kính đã đổi",
  REPLAY_STARTED: "Đang gửi bù số đo lúc mất mạng", REPLAY_DONE: "Đã gửi bù xong",
};
export const eventText = (code: string) => EVENT[code] ?? code;

/** The admin's no-effect check in words: "3 lượt bơm liên tiếp mà độ ẩm không tăng được 2 %". */
export const noEffectText = (bursts: number, rise: number) => `${bursts} lượt bơm liên tiếp mà độ ẩm không tăng được ${rise} %`;
/** The admin's heater check in words: "đèn sưởi bật 10 phút mà nhiệt độ không tăng được 1 °C". */
export const noHeatText = (minutes: number, rise: number) => `đèn sưởi bật ${minutes} phút mà nhiệt độ không tăng được ${rise} °C`;
/** Why a Rule or Schedule was paused, and what to check, for its card. */
export function pausedText(reason: PausedReason, s: ServerSettings | null | undefined): string {
  if (reason === "NO_HEAT") return `Đang tạm dừng: ${s ? noHeatText(s.heatCheckMinutes, s.heatRise) : "đèn sưởi bật lâu mà nhiệt độ không tăng lên"}. Kiểm tra bóng đèn rồi bật lại công tắc ở trên.`;
  return `Đang tạm dừng: ${s ? noEffectText(s.noEffectBursts, s.noEffectRise) : "bơm nhiều lượt liên tiếp mà độ ẩm không tăng lên"}. Kiểm tra nước và vòi phun rồi bật lại công tắc ở trên.`;
}

/** Power as people see it: the pump's real min–100 % is shown as 1–100 %. */
export const shownPower = (id: ActuatorId, power: number, pumpMin: number) => (id === "pump" ? toShown(power, pumpMin) : power);

export function describeCommand(c: Pick<CommandRecord, "type" | "actuator" | "power"> & { config?: Record<string, unknown> | null }, pumpMin: number): string {
  if (c.type === "STOP_ALL") return "Dừng tất cả";
  if (c.type === "LOCATE") return "Phát tiếng để tìm nhà kính";
  if (c.type === "SET_CONFIG") {
    const period = c.config?.reportPeriodS;
    const chimes = c.config?.chimesEnabled;
    if (typeof period === "number") return `Đổi chu kỳ gửi số đo thành ${period} giây`;
    if (typeof chimes === "boolean" && Object.keys(c.config!).every((k) => ["chimesEnabled", "type", "cmdId"].includes(k))) return chimes ? "Bật báo hiệu bằng còi" : "Tắt báo hiệu bằng còi";
    return "Lưu cài đặt nhà kính";
  }
  return c.power ? `Bật ${ACTUATOR[c.actuator!]} ${shownPower(c.actuator!, c.power, pumpMin)} %` : `Tắt ${ACTUATOR[c.actuator!]}`;
}

export function rejectionText(c: Pick<CommandRecord, "reason" | "remainingMs">): string {
  const wait = c.remainingMs ? `, còn ${formatDuration(Math.ceil(c.remainingMs / 1000) * 1000)}` : "";
  const r = reasonText(c.reason);
  return `${r[0]!.toUpperCase()}${r.slice(1)}${wait}.`;
}

export function qualityText(m: MetricValue): string {
  if (m.quality === "GOOD") return "Số đo tốt";
  if (m.quality === "SUSPECT") return `Nghi ngờ: ${reasonText(m.reason)}`;
  return `Không có số đo: ${reasonText(m.reason)}`;
}

/** "62,5": Vietnamese uses a decimal comma. */
export const number = (v: number, digits = 1) => v.toLocaleString("vi-VN", { minimumFractionDigits: digits, maximumFractionDigits: digits });

export const limits = (r: Pick<ThresholdRuleInput, "onWhen" | "onAt" | "offAt">) =>
  r.onWhen === "BELOW" ? { low: r.onAt, high: r.offAt } : { low: r.offAt, high: r.onAt };

/** "bơm 25 % và đèn sưởi 80 %", pump first. */
const targetsText = (targets: readonly Target[], pumpMin: number) => DEVICES.flatMap((id) => {
  const t = targets.find((x) => x.actuator === id);
  return t ? [`${ACTUATOR[id]} ${shownPower(id, t.power, pumpMin)} %`] : [];
}).join(" và ");

export function ruleSentence(r: ThresholdRuleInput, pumpMin: number): string {
  const metric = r.metric === "HUMIDITY" ? "độ ẩm" : "nhiệt độ";
  const unit = r.metric === "HUMIDITY" ? " %" : " °C";
  const on = `${r.onWhen === "BELOW" ? "dưới" : "trên"} ${number(r.onAt, r.onAt % 1 ? 1 : 0)}${unit}`;
  const off = `${number(r.offAt, r.offAt % 1 ? 1 : 0)}${unit}`;
  return `Khi ${metric} ${on} thì bật ${targetsText(r.targets, pumpMin)}; ${r.onWhen === "BELOW" ? "lên tới" : "xuống tới"} ${off} thì tắt.`;
}

export function scheduleSentence(s: ScheduleInput, pumpMin: number): string {
  const days = s.days.length === 7 ? "Mỗi ngày" : s.days.map((d) => DAY[d]).join(", ");
  return `${days}, ${s.start} – ${s.end}${s.end < s.start ? " hôm sau" : ""}: bật ${targetsText(s.targets, pumpMin)}.`;
}

const FIELD: Record<string, string> = {
  name: "Tên", power: "Công suất", onAt: "Ngưỡng", offAt: "Ngưỡng", burstS: "Thời gian mỗi lượt bơm", restS: "Thời gian nghỉ giữa các lượt", days: "Ngày", start: "Giờ bắt đầu", end: "Giờ kết thúc",
  username: "Tên đăng nhập", password: "Mật khẩu", role: "Vai trò", holdOffMinutes: "Thời gian giữ thủ công", noEffectBursts: "Số lượt bơm không có tác dụng", noEffectRise: "Mức tăng độ ẩm", heatCheckMinutes: "Thời gian chờ đèn sưởi làm ấm", heatRise: "Mức tăng nhiệt độ", manualLeaseS: "Thời gian kiểm tra kết nối", staleS: "Hạn dữ liệu cũ", temperatureOffset: "Hiệu chỉnh nhiệt độ",
  humidityOffset: "Hiệu chỉnh độ ẩm", from: "Khoảng thời gian", runLimitS: "Thời gian chạy tối đa", cooldownS: "Thời gian nghỉ của bơm", pumpMinPower: "Công suất bơm tối thiểu",
};
function fieldProblem(field: string, problem: string | undefined, details: Record<string, unknown>): string {
  if (problem === "BAND_TOO_SMALL") return "Ngưỡng trên phải cao hơn ngưỡng dưới ít nhất 2 % độ ẩm hoặc 1 °C";
  if (problem === "OUTSIDE_SENSOR_RANGE") return "Ngưỡng nằm ngoài dải cảm biến đo được (5–95 % hoặc −20–60 °C)";
  if (problem === "EMPTY_WINDOW") return "Giờ kết thúc phải khác giờ bắt đầu";
  if (field === "days") return "Chọn ít nhất một ngày";
  if (field.startsWith("targets")) return "Chọn ít nhất một thiết bị, mỗi thiết bị một lần";
  // The web never sends less than the pump's minimum; this only happens if an admin raised it meanwhile.
  if (field === "power") return "Công suất bơm thấp hơn mức bơm quay được. Hãy chọn lại";
  if (field === "username") return "Dùng 2–32 ký tự: chữ thường không dấu, số, dấu chấm, gạch";
  if (field === "password") return "Mật khẩu cần 8–128 ký tự";
  const name = FIELD[field] ?? field;
  if (details.min !== undefined) return `${name} phải từ ${details.min} trở lên`;
  if (details.max !== undefined) return `${name} không được quá ${details.max}`;
  return `${name} chưa hợp lệ`;
}

/** Problems per form field; empty when the error is not about fields. */
export function fieldErrors(e: unknown): Record<string, string> {
  if (!(e instanceof ApiError) || e.code !== "VALIDATION_ERROR") return {};
  const { field, fields } = e.details as { field?: string; fields?: { field: string; problem: string }[] };
  const list = fields ?? (field ? [{ field, problem: "" }] : []);
  return Object.fromEntries(list.map((f) => [f.field, fieldProblem(f.field, f.problem, e.details)]));
}

export const MAINTENANCE_TEXT = "Quản trị đang khóa bảo trì nên chưa điều khiển được.";

export function errorText(e: unknown): string {
  if (!(e instanceof ApiError)) return "Có lỗi trong trang web. Hãy tải lại trang.";
  switch (e.code) {
    case "MAINTENANCE": return MAINTENANCE_TEXT;
    case "NETWORK": return "Không liên lạc được với máy chủ. Kiểm tra máy tính chạy máy chủ và mạng Wi-Fi.";
    case "NODE_OFFLINE": return "Nhà kính chưa kết nối nên không gửi lệnh.";
    case "FORBIDDEN": return e.details.needed === "ADMIN" ? "Việc này cần tài khoản Quản trị." : "Tài khoản của bạn chỉ được xem, không được điều khiển.";
    case "NOT_LOGGED_IN": return "Phiên đăng nhập đã hết. Hãy đăng nhập lại.";
    case "INVALID_CREDENTIALS": return "Sai tên đăng nhập hoặc mật khẩu.";
    case "TOO_MANY_ATTEMPTS": return `Thử sai quá nhiều lần. Đợi ${e.details.retryAfterS ?? 60} giây rồi thử lại.`;
    case "NODE_SETTINGS_UNKNOWN": return "Chưa biết giới hạn chạy và thời gian nghỉ của nhà kính vì nhà kính chưa gửi số liệu. Hãy lưu lại khi nhà kính đã kết nối.";
    case "RULE_EXISTS": return "Thiết bị này đã có một luật theo ngưỡng. Hãy sửa luật đó.";
    case "USER_EXISTS": return "Tên đăng nhập này đã có.";
    case "LAST_ADMIN": return "Phải còn ít nhất một tài khoản Quản trị.";
    case "NOT_FOUND": return "Mục này không còn nữa. Hãy tải lại trang.";
    case "RANGE_TOO_LARGE": return `Khoảng thời gian quá dài, tối đa ${e.details.maxDays} ngày.`;
    case "IDEMPOTENCY_KEY_REUSED": return "Mã lệnh bị trùng. Hãy bấm lại.";
    case "VALIDATION_ERROR": return `${Object.values(fieldErrors(e)).join(". ") || "Có ô chưa hợp lệ"}.`;
    default: return "Máy chủ gặp lỗi. Hãy thử lại.";
  }
}
