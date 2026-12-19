// Decoding for the P0 serial bridge: the 6-byte Uno reply (found in P0 on 2026-12-19) as the
// ESP32 diagnostic firmware prints it, turned into a CONTRACT §2.2 `sensor` object.
import { SENSOR_RANGE } from "@greenhouse/contract";

export interface UnoBytes { t10: number; h10: number; rainAdc: number }
export interface Sensor {
  temperature: number | null;
  humidity: number | null;
  error: "I2C_TIMEOUT" | "SENSOR_ERROR" | "OUT_OF_RANGE" | null;
  rain: { wetPercent: number } | null;
}

const NO_READING = 0x7fff; // the Uno sends this until its first DHT11 reading
const ADC_MAX = 1023;

const int16 = (hi: number, lo: number) => { const u = (hi << 8) | lo; return u >= 0x8000 ? u - 0x10000 : u; };

/** One `[uno8] got N bytes: XX ...` line → bytes, "NO_ANSWER" if under 6 bytes came back, null if not such a line. */
export function parseUno8(line: string): UnoBytes | "NO_ANSWER" | null {
  const m = /^\[uno8\] got (\d+) bytes:((?: [0-9A-F]{2})*)\s*$/.exec(line.trim());
  if (!m) return null;
  const bytes = (m[2] ?? "").trim().split(" ").filter(Boolean).map((b) => parseInt(b, 16));
  if (Number(m[1]) < 6 || bytes.length < 6) return "NO_ANSWER";
  const [b0, b1, b2, b3, b4, b5] = bytes as [number, number, number, number, number, number];
  return { t10: int16(b0, b1), h10: int16(b2, b3), rainAdc: int16(b4, b5) };
}

const inRange = (v: number, r: { min: number; max: number }) => v >= r.min && v <= r.max;

export function toSensor(u: UnoBytes | "NO_ANSWER"): Sensor {
  if (u === "NO_ANSWER") return { temperature: null, humidity: null, error: "I2C_TIMEOUT", rain: null };
  const rain = u.rainAdc >= 0 && u.rainAdc <= ADC_MAX ? { wetPercent: Math.round(((ADC_MAX - u.rainAdc) * 100) / ADC_MAX) } : null;
  if (u.t10 === NO_READING || u.h10 === NO_READING) return { temperature: null, humidity: null, error: "SENSOR_ERROR", rain };
  const temperature = u.t10 / 10, humidity = u.h10 / 10;
  const isInRange = inRange(temperature, SENSOR_RANGE.temperature) && inRange(humidity, SENSOR_RANGE.humidity);
  return { temperature, humidity, error: isInRange ? null : "OUT_OF_RANGE", rain };
}
