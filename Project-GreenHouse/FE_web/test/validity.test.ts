import { afterEach, describe, expect, it } from "vitest";
import { installVietnameseValidity } from "../src/lib/validity.ts";

// The browser's own form messages are in its language; every one people can see must be Vietnamese.
describe("form messages", () => {
  const stop = installVietnameseValidity(document);
  afterEach(() => { document.body.innerHTML = ""; });
  const input = (attrs: Record<string, string>, value: string) => {
    const el = document.createElement("input");
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    el.value = value; document.body.append(el); el.checkValidity();
    return el.validationMessage;
  };
  it("says in Vietnamese what is wrong", () => {
    expect(input({ required: "" }, "")).toBe("Vui lòng điền ô này.");
    expect(input({ type: "number", min: "10", max: "60" }, "80")).toBe("Tối đa 60.");
    expect(input({ type: "number", min: "10", max: "60" }, "5")).toBe("Tối thiểu 10.");
  });
  it("clears the message once the person types again", () => {
    const el = document.createElement("input"); el.required = true; document.body.append(el);
    el.checkValidity(); expect(el.validationMessage).not.toBe("");
    el.value = "x"; el.dispatchEvent(new Event("input", { bubbles: true }));
    expect(el.validity.valid).toBe(true);
  });
  it("can be switched off", () => { stop(); expect(input({ required: "" }, "")).not.toBe("Vui lòng điền ô này."); });
});
