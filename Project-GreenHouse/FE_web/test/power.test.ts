import { describe, expect, it } from "vitest";
import { toPower, toShown } from "../src/lib/power.ts";

// The pump only turns from 60 %: people see 1–100 and the pump gets 60–100 (decided 2026-12-19).
describe("pump power as people see it", () => {
  it("puts 1 at the pump's minimum and 100 at full power", () => {
    expect([1, 25, 50, 75, 100].map((d) => toPower(d, 60))).toEqual([60, 70, 80, 90, 100]);
    expect(toPower(0, 60)).toBe(0);
  });
  it("never turns an \"on\" into off, even when the admin set the pump's minimum to 0", () => {
    expect([1, 2, 100].map((d) => toPower(d, 0))).toEqual([1, 1, 100]);
  });
  it("leaves the light as it is", () => {
    expect([1, 33, 100].map((d) => toPower(d, 1))).toEqual([1, 33, 100]);
    expect(toShown(33, 1)).toBe(33);
  });
  it("shows a real power as the roundest number that gives it", () => {
    expect([60, 70, 80, 90, 100, 0].map((p) => toShown(p, 60))).toEqual([1, 25, 50, 75, 100, 0]);
  });
  it("keeps the number the person chose when it gives the same power", () => {
    expect(toPower(26, 60)).toBe(70);
    expect(toShown(70, 60, 26)).toBe(26);
    expect(toShown(80, 60, 26)).toBe(50);
  });
  it("never shows a real power the pump cannot reach as less than 1", () => {
    expect(toShown(40, 60)).toBe(1);
  });
});
