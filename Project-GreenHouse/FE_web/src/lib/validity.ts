// The browser writes its own form messages ("Please fill out this field.") in its own language.
// This swaps each one for Vietnamese when a field is found invalid, and clears it as soon as the person types.

const message = (el: HTMLInputElement): string => {
  const v = el.validity;
  if (v.valueMissing) return "Vui lòng điền ô này.";
  if (v.badInput) return "Hãy nhập một số.";
  if (v.rangeUnderflow) return `Tối thiểu ${el.min}.`;
  if (v.rangeOverflow) return `Tối đa ${el.max}.`;
  if (v.stepMismatch) return `Hãy nhập số theo bước ${el.step.replace(".", ",")}.`;
  if (v.tooShort) return `Cần ít nhất ${el.minLength} ký tự.`;
  if (v.tooLong) return `Tối đa ${el.maxLength} ký tự.`;
  if (v.patternMismatch) return el.title || "Chưa đúng định dạng.";
  if (v.typeMismatch) return "Chưa đúng định dạng.";
  return "Giá trị chưa hợp lệ.";
};

/** Installs the Vietnamese messages on `doc`; returns a function that removes them. */
export function installVietnameseValidity(doc: Document): () => void {
  const onInvalid = (e: Event) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement)) return;
    el.setCustomValidity("");  // judge the value as it is now, not an older message
    if (!el.validity.valid) el.setCustomValidity(message(el));
  };
  const onInput = (e: Event) => { if (e.target instanceof HTMLInputElement) e.target.setCustomValidity(""); };
  doc.addEventListener("invalid", onInvalid, true);
  doc.addEventListener("input", onInput, true);
  return () => { doc.removeEventListener("invalid", onInvalid, true); doc.removeEventListener("input", onInput, true); };
}
