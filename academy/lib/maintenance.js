// Maintenance after final competency signoff. Server only.
//
// Spec: "spaced reviews continue at about 1, 2, and 3 months; one rehearsal
// per month on a new subtype."
//
// Shape (Lukas, 2026-12-12):
// - The clock starts at the program supervisor's final signoff. If that
//   signoff is revoked, maintenance stops; a new one starts a new cycle.
// - Three review sets, at about 30, 60 and 90 days: questions mixed across
//   all modules from approved items. Daily review keeps running beside them.
// - One rehearsal a month, rotating through all eight skills, each on the
//   case subtype the intern has rehearsed least.
// - Nothing is gated or revoked. Supervisors see what's done, overdue or
//   failed, for consultation. It continues while the intern is active.
//
// The numbers below are teaching decisions and belong to Lukas.
import { getDb, audit } from "./db.js";
import { LearnError, forDisplay, CHECKPOINT_PASS } from "./learn.js";
import { approvedRubric, MAINTENANCE_WEEK, PASS_MEAN, FAIL_SCORE } from "./rehearsal.js";
import { REHEARSAL_SKILLS, SKILL_BY_MODULE, SKILL_LABELS } from "./skills.js";

export { MAINTENANCE_WEEK };
// Review sets open this many days after the signoff.
export const REVIEW_SET_DAYS = [30, 60, 90];
// Questions per module in a set: 2 from each of 10 modules is 20.
export const REVIEW_SET_PER_MODULE = 2;
// A set or a month's rehearsal shows as overdue to supervisors this long
// after it opened (sets) or after its month ended (rehearsals).
export const GRACE_DAYS = 14;
// A month, for the monthly rehearsal.
export const MONTH_DAYS = 30;
// A set scoring under this is highlighted for supervision. Same bar as a
// module checkpoint.
export const REVIEW_FLAG_BELOW = CHECKPOINT_PASS;

const DAY = 86400000;
// SQLite's datetime('now') is UTC without a zone.
const sqlTime = (s) => new Date(s.includes("T") ? s : `${s.replace(" ", "T")}Z`);
const meanOf = (scores) => scores.reduce((a, s) => a + s.score, 0) / (scores.length || 1);
const MODULE_BY_SKILL = Object.fromEntries(Object.entries(SKILL_BY_MODULE).map(([n, s]) => [s, Number(n)]));

// ---------------------------------------------------------------- the clock

function finalSignoff(internId) {
  return getDb().prepare(`SELECT * FROM signoffs WHERE intern_id = ? AND kind = 'final_competency' AND revoked_at IS NULL
    ORDER BY id DESC LIMIT 1`).get(internId) || null;
}

function internStatus(internId) {
  return getDb().prepare("SELECT status FROM interns WHERE user_id = ?").get(internId)?.status || null;
}

/** Days since the signoff, the month number (from 1), and whether anything new can come due. */
function clock(internId, now) {
  const s = finalSignoff(internId);
  if (!s) return null;
  const start = sqlTime(s.created_at);
  const days = Math.max(0, (now - start) / DAY);
  return { signoff: s, start, days, month: Math.floor(days / MONTH_DAYS) + 1, active: internStatus(internId) === "active" };
}

const at = (start, days) => new Date(start.getTime() + days * DAY).toISOString();

// ---------------------------------------------------------------- review sets

function setRow(signoffId, n) {
  return getDb().prepare("SELECT * FROM maintenance_reviews WHERE signoff_id = ? AND set_number = ?").get(signoffId, n) || null;
}

function setsFor(c, now) {
  return REVIEW_SET_DAYS.map((day, i) => {
    const n = i + 1;
    const row = setRow(c.signoff.id, n);
    const opensAt = at(c.start, day);
    const open = c.days >= day;
    const done = Boolean(row?.completed_at);
    const overdue = !done && c.active && now >= new Date(at(c.start, day + GRACE_DAYS));
    return {
      number: n, day, opensAt, open, done, overdue,
      state: done ? "done" : !open ? "upcoming" : !c.active ? "stopped" : row ? "in_progress" : "open",
      score: row?.score ?? null, flagged: done && row.score < REVIEW_FLAG_BELOW,
      completedAt: row?.completed_at || null,
    };
  });
}

function pool() {
  return getDb().prepare(`SELECT c.*, m.number AS module_number FROM content c JOIN modules m ON m.id = c.module_id
    WHERE c.status = 'approved' AND c.type IN ('retrieval_q', 'checkpoint_q') ORDER BY m.number, c.id`).all()
    .map((r) => ({ ...r, payload: JSON.parse(r.payload_json) }));
}

/**
 * Picks a set's questions: REVIEW_SET_PER_MODULE from each module, leaving
 * out questions an earlier set in this cycle used when there are enough,
 * then the ones this intern answered longest ago. Interleaved by module.
 */
function pickItems(internId, signoffId) {
  const used = new Set(getDb().prepare("SELECT items_json FROM maintenance_reviews WHERE signoff_id = ?").all(signoffId)
    .flatMap((r) => JSON.parse(r.items_json)));
  const last = new Map(getDb().prepare("SELECT content_id, MAX(created_at) AS at FROM attempts WHERE intern_id = ? GROUP BY content_id")
    .all(internId).map((r) => [r.content_id, r.at]));
  const byModule = new Map();
  for (const q of pool()) {
    if (!byModule.has(q.module_number)) byModule.set(q.module_number, []);
    byModule.get(q.module_number).push(q);
  }
  const picked = [];
  for (const list of byModule.values()) {
    list.sort((a, b) => (used.has(a.id) - used.has(b.id)) || String(last.get(a.id) || "").localeCompare(String(last.get(b.id) || "")) || a.id - b.id);
    picked.push(list.slice(0, REVIEW_SET_PER_MODULE));
  }
  // Round robin, so no two questions in a row come from the same module.
  const out = [];
  for (let i = 0; i < REVIEW_SET_PER_MODULE; i++) for (const l of picked) if (l[i]) out.push(l[i].id);
  return out;
}

function requireSet(internId, n, now) {
  const c = clock(internId, now);
  if (!c) throw new LearnError("Maintenance starts after your final signoff.", 403);
  const set = setsFor(c, now).find((s) => s.number === Number(n));
  if (!set) throw new LearnError("No such review set.", 404);
  if (!set.open) throw new LearnError(`This set opens ${REVIEW_SET_DAYS[set.number - 1]} days after your final signoff.`, 409);
  if (set.done) throw new LearnError("You've already done this set.", 409);
  if (!c.active) throw new LearnError("Maintenance is paused while your training isn't active.", 409);
  return { c, set };
}

const itemsOf = (row) => {
  const ids = JSON.parse(row.items_json);
  const byId = new Map(pool().map((q) => [q.id, q]));
  // A question retired since the set opened drops out rather than breaking it.
  return ids.map((id) => byId.get(id)).filter(Boolean);
};

/** Opens a set (fixing its questions) and returns them, answers held back. */
export function openSet(internId, n, now = new Date()) {
  const { c, set } = requireSet(internId, n, now);
  let row = setRow(c.signoff.id, set.number);
  if (!row) {
    const ids = pickItems(internId, c.signoff.id);
    if (!ids.length) throw new LearnError("There are no approved questions for this set yet.", 409);
    getDb().prepare("INSERT OR IGNORE INTO maintenance_reviews (intern_id, signoff_id, set_number, items_json) VALUES (?,?,?,?)")
      .run(internId, c.signoff.id, set.number, JSON.stringify(ids));
    row = setRow(c.signoff.id, set.number);
    audit(`user:${internId}`, "maintenance_set_opened", { set: set.number, signoff: c.signoff.id, items: ids.length });
  }
  return { number: set.number, items: itemsOf(row).map((q) => ({ ...forDisplay(q), moduleNumber: q.module_number })) };
}

/** Grades a whole set. Every question must be answered. Results show the right answers. */
export function submitSet(internId, n, answers, now = new Date()) {
  const { c, set } = requireSet(internId, n, now);
  const row = setRow(c.signoff.id, set.number);
  if (!row) throw new LearnError("Open the set first.", 409);
  const picks = itemsOf(row).map((q) => {
    const i = Number(answers?.[q.id]);
    if (answers?.[q.id] == null) throw new LearnError("Answer every question before you submit.");
    if (!Number.isInteger(i) || i < 0 || i >= q.payload.options.length) throw new LearnError("Pick one of the answers.");
    return { q, i, correct: i === q.payload.answer };
  });
  const right = picks.filter((p) => p.correct).length;
  const score = picks.length ? right / picks.length : 0;
  const res = getDb().prepare("UPDATE maintenance_reviews SET answers_json = ?, score = ?, completed_at = ? WHERE id = ? AND completed_at IS NULL")
    .run(JSON.stringify(Object.fromEntries(picks.map((p) => [p.q.id, p.i]))), score, now.toISOString(), row.id);
  if (!res.changes) throw new LearnError("You've already done this set.", 409);
  audit(`user:${internId}`, "maintenance_set_submitted", { set: set.number, signoff: c.signoff.id, score });
  return {
    score, right, total: picks.length, flagBelow: REVIEW_FLAG_BELOW,
    items: picks.map(({ q, i, correct }) => ({
      stem: q.payload.stem, chose: q.payload.options[i], correct, answerText: q.payload.options[q.payload.answer], rationale: q.payload.rationale,
      moduleNumber: q.module_number, citation: q.btti_derived ? q.citation : "",
    })),
  };
}

// ---------------------------------------------------------------- monthly rehearsals

/** Month n practices the skills in turn, starting again after the eighth. */
export const skillForMonth = (n) => REHEARSAL_SKILLS[(n - 1) % REHEARSAL_SKILLS.length];

function maintenanceRehearsals(internId, c) {
  return getDb().prepare(`SELECT r.id, r.skill, r.status, r.started_at, r.vignette_id, s.scores_json, s.passed FROM rehearsals r
    LEFT JOIN rehearsal_scores s ON s.id = (SELECT MAX(id) FROM rehearsal_scores WHERE rehearsal_id = r.id)
    WHERE r.intern_id = ? AND r.week = ? ORDER BY r.id`).all(internId, MAINTENANCE_WEEK).map((r) => {
    const scores = r.scores_json ? JSON.parse(r.scores_json) : null;
    const v = getDb().prepare("SELECT payload_json FROM content WHERE id = ?").get(r.vignette_id);
    return {
      id: r.id, skill: r.skill, status: r.status, startedAt: r.started_at,
      subtype: v ? JSON.parse(v.payload_json).subtype : null,
      month: Math.floor((sqlTime(r.started_at) - c.start) / DAY / MONTH_DAYS) + 1,
      mean: scores ? meanOf(scores) : null, passed: scores ? r.passed === 1 : null,
    };
  });
}

function monthsFor(internId, c, now) {
  const sessions = maintenanceRehearsals(internId, c);
  const out = [];
  // Months count from 1, so sessions from an earlier cycle (month 0 or less)
  // never land in one.
  for (let n = 1; n <= c.month; n++) {
    const mine = sessions.filter((s) => s.month === n);
    const graded = mine.find((s) => s.mean != null) || null;
    const current = mine.find((s) => s.status === "active" || s.status === "paused")?.id || null;
    const ended = n < c.month;
    out.push({
      month: n, skill: skillForMonth(n), skillLabel: SKILL_LABELS[skillForMonth(n)],
      startsAt: at(c.start, (n - 1) * MONTH_DAYS), endsAt: at(c.start, n * MONTH_DAYS),
      sessions: mine, graded, current,
      state: graded ? "done" : !c.active ? (ended ? "missed" : "stopped") : ended ? "missed" : current ? "in_progress" : "open",
      flagged: Boolean(graded && !graded.passed),
      overdue: !graded && c.active && now >= new Date(at(c.start, n * MONTH_DAYS + GRACE_DAYS)),
    });
  }
  return out;
}

function vignettes() {
  return getDb().prepare("SELECT * FROM content WHERE type = 'vignette' AND status = 'approved' ORDER BY id").all()
    .map((r) => ({ ...r, payload: JSON.parse(r.payload_json) }));
}

function rubricFor(skill) {
  const mod = getDb().prepare("SELECT id FROM modules WHERE number = ?").get(MODULE_BY_SKILL[skill]);
  return mod ? approvedRubric(mod.id, skill) : null;
}

/** Starts (or returns the running) rehearsal for this month. One scored rehearsal a month. */
export function startMonthly(internId, now = new Date()) {
  const c = clock(internId, now);
  if (!c) throw new LearnError("Maintenance starts after your final signoff.", 403);
  if (!c.active) throw new LearnError("Maintenance is paused while your training isn't active.", 409);
  const m = monthsFor(internId, c, now).at(-1);
  if (m.graded) throw new LearnError("You've done this month's rehearsal. The next one opens next month.", 409);
  if (m.current) return { id: m.current };
  if (!rubricFor(m.skill)) throw new LearnError("This month's rubric is being reviewed. Try again later.", 409);
  // The subtype this intern has rehearsed least, then that subtype's case
  // they've used least: a new kind of client whenever one is approved.
  const vs = vignettes();
  if (!vs.length) throw new LearnError("There are no approved cases yet.", 409);
  const mine = getDb().prepare("SELECT vignette_id FROM rehearsals WHERE intern_id = ?").all(internId).map((r) => r.vignette_id);
  const byId = new Map(vs.map((v) => [v.id, v]));
  const subtypeCount = new Map();
  const caseCount = new Map();
  for (const id of mine) {
    caseCount.set(id, (caseCount.get(id) || 0) + 1);
    const st = byId.get(id)?.payload.subtype ?? getDb().prepare("SELECT json_extract(payload_json, '$.subtype') AS s FROM content WHERE id = ?").get(id)?.s;
    if (st) subtypeCount.set(st, (subtypeCount.get(st) || 0) + 1);
  }
  const v = vs.sort((a, b) => (subtypeCount.get(a.payload.subtype) || 0) - (subtypeCount.get(b.payload.subtype) || 0)
    || (caseCount.get(a.id) || 0) - (caseCount.get(b.id) || 0) || a.id - b.id)[0];
  const id = Number(getDb().prepare("INSERT INTO rehearsals (intern_id, vignette_id, skill, week) VALUES (?,?,?,?)")
    .run(internId, v.id, m.skill, MAINTENANCE_WEEK).lastInsertRowid);
  audit(`user:${internId}`, "rehearsal_started", { rehearsal: id, maintenanceMonth: m.month, vignette: v.id, subtype: v.payload.subtype });
  return { id };
}

// ---------------------------------------------------------------- views

/**
 * Everything maintenance holds for one intern. Read only, so the supervisor
 * dashboard uses it too. Null before final signoff.
 */
export function maintenanceView(internId, now = new Date()) {
  const c = clock(internId, now);
  if (!c) return null;
  const sets = setsFor(c, now);
  const months = monthsFor(internId, c, now);
  const thisMonth = months.at(-1);
  return {
    startedAt: c.start.toISOString(), days: Math.floor(c.days), active: c.active,
    sets, months,
    thisMonth: { ...thisMonth, ready: Boolean(rubricFor(thisMonth.skill)) && vignettes().length > 0 },
    overdue: sets.some((s) => s.overdue) || months.some((m) => m.overdue),
    flagged: sets.some((s) => s.flagged) || months.some((m) => m.flagged),
    rules: { setDays: REVIEW_SET_DAYS, graceDays: GRACE_DAYS, monthDays: MONTH_DAYS, flagBelow: REVIEW_FLAG_BELOW, passMean: PASS_MEAN, failScore: FAIL_SCORE },
  };
}

/** What the intern sees next, for their home page: due items only. */
export function maintenanceDue(internId, now = new Date()) {
  const v = maintenanceView(internId, now);
  if (!v || !v.active) return null;
  return {
    sets: v.sets.filter((s) => s.open && !s.done).map((s) => s.number),
    monthly: v.thisMonth.state === "open" || v.thisMonth.state === "in_progress" ? v.thisMonth.skillLabel : null,
  };
}
