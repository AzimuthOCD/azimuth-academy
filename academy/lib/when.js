// Dates for supervisors to read. SQLite's datetime('now') is UTC with no
// zone marker, so it's read as UTC here. Shown in Central, where the
// practice is, and pinned so the server and the browser agree.
const asDate = (v) => {
  if (!v) return null;
  const s = String(v);
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(" ", "T")}Z`);
};

export function day(v) {
  const d = asDate(v);
  return d ? d.toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric" }) : "";
}

export function moment(v) {
  const d = asDate(v);
  return d ? d.toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " Central" : "";
}

export const pct = (x) => (x == null ? "none yet" : `${Math.round(x * 100)}%`);
