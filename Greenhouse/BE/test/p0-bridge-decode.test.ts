import { describe, expect, it } from "vitest";
import { parseUno8, toSensor } from "../scripts/p0-bridge-decode.ts";

// Lines copied from the real serial log research/p0-data/2026-12-19-light-rain-lcd.log
describe("parseUno8", () => {
  it("decodes temperature, humidity and rain ADC from a real wet-plate line", () => {
    expect(parseUno8("[uno8] got 8 bytes: 00 EB 01 F4 00 CE FF FF")).toEqual({ t10: 235, h10: 500, rainAdc: 206 });
  });
  it("decodes a real dry-plate line", () => {
    expect(parseUno8("[uno8] got 8 bytes: 00 EA 01 F4 03 FA FF FF")).toEqual({ t10: 234, h10: 500, rainAdc: 1018 });
  });
  it("reads a negative temperature as signed", () => {
    expect(parseUno8("[uno8] got 8 bytes: FF CE 01 F4 03 FF FF FF")).toEqual({ t10: -50, h10: 500, rainAdc: 1023 });
  });
  it("reports no answer when the Uno sent fewer than 6 bytes", () => {
    expect(parseUno8("[uno8] got 0 bytes:")).toBe("NO_ANSWER");
  });
  it("ignores lines that are not uno8 replies", () => {
    expect(parseUno8("[diag] ready. Everything is off.")).toBeNull();
  });
});

describe("toSensor", () => {
  it("turns a good reading into values and a wet percent", () => {
    expect(toSensor({ t10: 235, h10: 500, rainAdc: 153 })).toEqual({ temperature: 23.5, humidity: 50, error: null, rain: { wetPercent: 85 } });
  });
  it("shows a dry plate as 0 % wet", () => {
    expect(toSensor({ t10: 234, h10: 500, rainAdc: 1023 }).rain).toEqual({ wetPercent: 0 });
  });
  it("treats 0x7FFF as no reading yet, never as a value", () => {
    expect(toSensor({ t10: 0x7fff, h10: 0x7fff, rainAdc: 1023 })).toEqual({ temperature: null, humidity: null, error: "SENSOR_ERROR", rain: { wetPercent: 0 } });
  });
  it("keeps an out-of-range value but marks it", () => {
    expect(toSensor({ t10: 720, h10: 610, rainAdc: 1023 })).toMatchObject({ temperature: 72, humidity: 61, error: "OUT_OF_RANGE" });
  });
  it("has no rain reading when the ADC value is impossible", () => {
    expect(toSensor({ t10: 235, h10: 500, rainAdc: 0x7fff }).rain).toBeNull();
  });
  it("reports an I2C timeout when the Uno did not answer", () => {
    expect(toSensor("NO_ANSWER")).toEqual({ temperature: null, humidity: null, error: "I2C_TIMEOUT", rain: null });
  });
});
