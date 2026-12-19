// The greenhouse is in Vietnam, so the web always shows Vietnam time, whatever the device is set to.
const zone = "Asia/Ho_Chi_Minh";
const make = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("vi-VN", { timeZone: zone, hourCycle: "h23", ...o });
const hm = make({ hour: "2-digit", minute: "2-digit" });
const hms = make({ hour: "2-digit", minute: "2-digit", second: "2-digit" });
const dm = make({ day: "2-digit", month: "2-digit" });
const day = make({ weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });

type When = number | string;
const d = (t: When) => new Date(t);
export const formatTime = (t: When) => hms.format(d(t));
export const formatHourMinute = (t: When) => hm.format(d(t));
export const formatDay = (t: When) => day.format(d(t));
export const formatDayMonth = (t: When) => dm.format(d(t));
export const formatDateTime = (t: When) => `${dm.format(d(t))} ${hms.format(d(t))}`;

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} giây`;
  if (s < 3600) return s % 60 ? `${Math.floor(s / 60)} phút ${s % 60} giây` : `${s / 60} phút`;
  if (s < 86_400) return `${Math.floor(s / 3600)} giờ ${Math.floor((s % 3600) / 60)} phút`;
  return `${Math.floor(s / 86_400)} ngày`;
}

/** <input type="datetime-local"> holds no time zone; here it always means Vietnam time. */
export const toLocalInput = (t: number) => new Date(t + 7 * 3600_000).toISOString().slice(0, 16);
export const fromLocalInput = (s: string) => Date.parse(`${s}:00+07:00`);
