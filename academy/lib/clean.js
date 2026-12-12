// Deterministic cleanup applied to every model reply. Same rule as Compass:
// no markdown and no em or en dashes, regardless of what the model does.
// Structured (JSON) replies skip this; see lib/llm.js.
export function humanize(s) {
  if (!s || typeof s !== "string") return s;
  let t = s;
  t = t.replace(/\*\*(.+?)\*\*/gs, "$1");
  t = t.replace(/__(.+?)__/gs, "$1");
  t = t.replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\*)/g, "$1$2");
  t = t.replace(/`([^`]+)`/g, "$1");
  t = t.replace(/^#{1,6}\s+/gm, "");
  t = t.replace(/\s*[\u2014\u2013]\s*/g, ", ");
  t = t.replace(/ {2,}/g, " ").replace(/,\s*,/g, ",").replace(/\s+([.,!?;:])/g, "$1");
  return t.trim();
}

// For JSON-bearing strings coming back from a grader or drafter: dashes are
// still not allowed in anything an intern reads, but markdown stripping would
// corrupt the structure, so only the dash rule applies.
export function noDashes(s) {
  if (!s || typeof s !== "string") return s;
  return s.replace(/\s*[\u2014\u2013]\s*/g, ", ");
}
