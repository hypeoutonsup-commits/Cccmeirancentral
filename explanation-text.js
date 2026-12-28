// The old closing sentence, and close variants that tell the reader to ask a pastor
// about the church's teaching. These must never be shown or saved.
const DISCLAIMER = /(?:^|\s)(?:please\s+)?(?:speak with|talk to|ask|consult|check with)\s+(?:your\s+)?pastor\b[^.!?]*\b(?:church|teaching|teachings|doctrine)\b[^.!?]*[.!?]?/gi;

export function stripPastorNote(value) {
  let text = String(value || "").replace(/\s+/g, " ").trim();
  let previous = "";
  while (text !== previous) {
    previous = text;
    text = text.replace(DISCLAIMER, " ").replace(/\s+/g, " ").trim();
  }
  return text;
}
