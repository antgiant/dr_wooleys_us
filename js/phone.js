/** Phone numbers are kept as they were typed, and shown and called the same way everywhere. */
const US = /^\s*(?:\+?1[\s.-]*)?\(?([2-9]\d{2})\)?[\s.-]*(\d{3})[\s.-]*(\d{4})(?!\d)\s*(.*)$/;

/** "(407) 555-0100", with an extension or note left after it. Anything that isn't a full US number stays as typed. */
export const phoneText = (phone) => (phone || "").replace(US, (_, area, three, four, rest) => `(${area}) ${three}-${four}${rest && ` ${rest}`}`);
/** A link that starts the call. An extension is dialled after a pause. */
export const telLink = (phone) => {
  const [, area, three, four, rest] = (phone || "").match(US) || [];
  if (!area) return `tel:${(phone || "").replace(/[^\d+,;#*]/g, "")}`;
  const extension = rest.match(/^[\s,;]*(?:x|ext\.?|extension|#)?\s*(\d{1,6})\b/i)?.[1];
  return `tel:+1${area}${three}${four}${extension ? `,${extension}` : ""}`;
};
/** True when two numbers are the same one, however they were typed. */
export const samePhone = (a, b) => phoneText(a) === phoneText(b);
