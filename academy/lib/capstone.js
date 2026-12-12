// Week 11 capstone. Server only.
//
// Spec: "Full simulated case from assessment through formulation, hierarchy,
// first exposure, and relapse prevention. Then a live roleplay with the
// program supervisor and their competency signoff before carrying ERP cases
// solo."
//
// Shape (Lukas, 2026-12-12): one synthetic client for the whole capstone.
// Four simulated sessions, each scored on that skill's approved rubric with
// the usual rehearsal pass rule, and a written formulation between assessment
// and hierarchy. A stage that doesn't pass is redone on its own; the capstone
// never restarts. The formulation is read by the supervisor, not scored.
// The live roleplay is confirmed on the final signoff form (lib/supervision.js).
//
// Capstone sessions are ordinary rehearsals with capstone_id set, so screening,
// /pause, grading and transcripts all work the way they do for modules (see
// lib/rehearsal.js). The numbers and stage choices below are teaching
// decisions and belong to Lukas.
import { getDb, audit } from "./db.js";
import { screenFields } from "./phi-screen.js";
import { LearnError } from "./learn.js";
import { approvedRubric, approvedVignettes, PASS_MEAN, FAIL_SCORE } from "./rehearsal.js";
import { SKILL_BY_MODULE, SKILL_LABELS } from "./skills.js";

// The capstone opens once modules 1 to 10 are all passed.
export const CAPSTONE_AFTER_MODULE = 10;
// Capstone sessions are stored as week 11 rehearsals.
export const CAPSTONE_WEEK = 11;
// Stages open one at a time, in this order: each needs the one before it
// passed (the formulation counts once it's submitted).
export const CAPSTONE_STAGES = [
  { key: "assessment", kind: "session", skill: "symptom_mapping", label: "Assessment",
    what: "Map the client's symptoms the way you would in a first session." },
  { key: "formulation", kind: "written", label: "Formulation",
    what: "Write the formulation from what you learned in the assessment: the trigger, the compulsion, the feared outcome, and which kind of core fear it is." },
  { key: "hierarchy", kind: "session", skill: "hierarchy_building", label: "Hierarchy",
    what: "Build the exposure hierarchy with the same client." },
  { key: "exposure", kind: "session", skill: "running_exposure", label: "First exposure",
    what: "Run the first exposure from the hierarchy." },
  { key: "relapse", kind: "session", skill: "relapse_prevention", label: "Relapse prevention",
    what: "Near the end of treatment, plan for what comes after." },
];
const SESSION_STAGES = CAPSTONE_STAGES.filter((s) => s.kind === "session");

// The formulation's fields, in the program's template order (module 3:
// If I'm exposed to [trigger] and don't neutralize it by [compulsion], then
// [feared outcome]).
export const FORMULATION_FIELDS = [
  { id: "trigger", label: "Obsessional trigger", hint: "What the client would be exposed to." },
  { id: "compulsion", label: "Compulsion", hint: "What gets blocked during exposure, overt or covert." },
  { id: "feared_outcome", label: "Feared outcome", hint: "The core fear the exposures will test, in a form that can be tested." },
];
export const FORMULATION_MIN = 10;
export const FORMULATION_MAX = 600;
// The three kinds of core fear from module 3, paraphrased.
// Source: Pollard; Saxena (2024), IOCDF BTTI.
export const CORE_FEAR_CATEGORIES = [
  { id: "event", label: "A specific catastrophe", tests: "Exposure tests whether the feared event happens." },
  { id: "uncertainty", label: "Not knowing will be unbearable", tests: "Exposure tests whether the client can live with not knowing." },
  { id: "feeling", label: "The feeling itself is the threat", tests: "Exposure tests whether the client can tolerate the feeling, such as not just right or disgust." },
];
export const CATEGORY_SOURCE = "Pollard; Saxena (2024), IOCDF BTTI";

const parse = (r) => (r ? { ...r, payload: JSON.parse(r.payload_json) } : null);
const meanOf = (scores) => scores.reduce((a, s) => a + s.score, 0) / (scores.length || 1);

// ---------------------------------------------------------------- reads

function moduleId(n) {
  return getDb().prepare("SELECT id FROM modules WHERE number = ?").get(n)?.id;
}

const MODULE_BY_SKILL = Object.fromEntries(Object.entries(SKILL_BY_MODULE).map(([n, s]) => [s, Number(n)]));

/** Read only: has the intern passed modules 1 to CAPSTONE_AFTER_MODULE? */
export function capstoneOpen(internId) {
  const rows = getDb().prepare(`SELECT m.number, p.state FROM modules m LEFT JOIN module_progress p ON p.module_id = m.id AND p.intern_id = ?
    WHERE m.number <= ?`).all(internId, CAPSTONE_AFTER_MODULE);
  return rows.length === CAPSTONE_AFTER_MODULE && rows.every((r) => r.state === "passed");
}

/** Every session stage has an approved rubric, and there's a case to use. */
export function capstoneReady() {
  const rubrics = SESSION_STAGES.every((s) => {
    const id = moduleId(MODULE_BY_SKILL[s.skill]);
    return id && approvedRubric(id, s.skill);
  });
  return rubrics && allVignettes().length > 0;
}

function allVignettes() {
  return getDb().prepare("SELECT number FROM modules ORDER BY number").all()
    .flatMap((m) => approvedVignettes(moduleId(m.number)));
}

function currentRow(internId) {
  return getDb().prepare("SELECT * FROM capstones WHERE intern_id = ? AND status != 'abandoned' ORDER BY id DESC LIMIT 1").get(internId) || null;
}

/** active, passed, or null when not started. */
export function capstoneState(internId) {
  return currentRow(internId)?.status || null;
}

export function capstonePassed(internId) {
  return currentRow(internId)?.status === "passed";
}

function sessionsOf(capstoneId) {
  return getDb().prepare(`SELECT r.id, r.skill, r.status, r.started_at, s.scores_json, s.passed FROM rehearsals r
    LEFT JOIN rehearsal_scores s ON s.id = (SELECT MAX(id) FROM rehearsal_scores WHERE rehearsal_id = r.id)
    WHERE r.capstone_id = ? ORDER BY r.id`).all(capstoneId).map((r) => {
    const scores = r.scores_json ? JSON.parse(r.scores_json) : null;
    return { id: r.id, skill: r.skill, status: r.status, startedAt: r.started_at, scores, mean: scores ? meanOf(scores) : null, passed: scores ? r.passed === 1 : null };
  });
}

const formulationsOf = (row) => (row.formulation_json ? JSON.parse(row.formulation_json) : []);

/**
 * Each stage's state: locked, open, in_progress or passed. Stages open in
 * order, so one that isn't passed holds back everything after it.
 */
function stagesOf(row) {
  const sessions = sessionsOf(row.id);
  const versions = formulationsOf(row);
  let previousDone = true;
  return CAPSTONE_STAGES.map((st) => {
    let done, out;
    if (st.kind === "written") {
      done = versions.length > 0;
      out = { ...st, formulation: versions.at(-1) || null, versions: versions.length };
    } else {
      const mine = sessions.filter((s) => s.skill === st.skill);
      done = mine.some((s) => s.passed);
      const current = mine.find((s) => s.status === "active" || s.status === "paused")?.id || null;
      out = { ...st, skillLabel: SKILL_LABELS[st.skill], sessions: mine, current };
    }
    out.state = done ? "passed" : !previousDone ? "locked" : out.current ? "in_progress" : "open";
    previousDone = done;
    return out;
  });
}

function caseOf(row) {
  const v = parse(getDb().prepare("SELECT * FROM content WHERE id = ?").get(row.vignette_id));
  return v.payload;
}

/** The capstone as the intern sees it. The hidden profile stays hidden until it's passed. */
export function capstoneView(internId) {
  const row = currentRow(internId);
  const base = {
    open: capstoneOpen(internId), ready: capstoneReady(), afterModule: CAPSTONE_AFTER_MODULE,
    passMean: PASS_MEAN, failScore: FAIL_SCORE,
    fields: FORMULATION_FIELDS, categories: CORE_FEAR_CATEGORIES, categorySource: CATEGORY_SOURCE,
    formulationMin: FORMULATION_MIN, formulationMax: FORMULATION_MAX,
  };
  if (!row) return { ...base, capstone: null };
  const p = caseOf(row);
  return {
    ...base,
    capstone: {
      id: row.id, status: row.status, startedAt: row.started_at, passedAt: row.passed_at,
      presenting: p.presenting, subtype: p.subtype,
      stages: stagesOf(row),
      profile: row.status === "passed" ? { ...p.profile, difficulty: p.difficulty, accommodation: p.accommodation } : null,
    },
  };
}

/**
 * For supervisors: read only, case and every formulation version included.
 * Visibility is checked by the caller (lib/supervision.js).
 */
export function capstoneSummary(internId) {
  const row = currentRow(internId);
  if (!row) return null;
  const p = caseOf(row);
  return {
    id: row.id, status: row.status, startedAt: row.started_at, passedAt: row.passed_at,
    vignette: { title: p.title, presenting: p.presenting, subtype: p.subtype, severity: p.severity, insight: p.insight, difficulty: p.difficulty, accommodation: p.accommodation, profile: p.profile },
    stages: stagesOf(row).map(({ versions, ...s }) => s),
    formulations: formulationsOf(row),
    categories: CORE_FEAR_CATEGORIES,
  };
}

// ---------------------------------------------------------------- actions

function activeRow(internId) {
  const row = currentRow(internId);
  if (!row) throw new LearnError("Start the capstone first.", 409);
  if (row.status !== "active") throw new LearnError("The capstone is already passed.", 409);
  return row;
}

export function startCapstone(internId) {
  const existing = currentRow(internId);
  if (existing) return { id: existing.id };
  if (!capstoneOpen(internId)) throw new LearnError(`The capstone opens once modules 1 to ${CAPSTONE_AFTER_MODULE} are passed.`, 403);
  if (!capstoneReady()) throw new LearnError("The capstone is still being reviewed.", 409);
  // The case this intern has rehearsed least, so the capstone is as close to
  // a new client as the approved cases allow. Any module's vignette can be
  // used: every vignette carries a full profile.
  const used = new Map(getDb().prepare("SELECT vignette_id, COUNT(*) AS n FROM rehearsals WHERE intern_id = ? GROUP BY vignette_id")
    .all(internId).map((r) => [r.vignette_id, r.n]));
  const v = allVignettes().sort((a, b) => (used.get(a.id) || 0) - (used.get(b.id) || 0) || a.id - b.id)[0];
  const id = Number(getDb().prepare("INSERT INTO capstones (intern_id, vignette_id) VALUES (?, ?)").run(internId, v.id).lastInsertRowid);
  audit(`user:${internId}`, "capstone_started", { capstone: id, vignette: v.id });
  return { id };
}

function stageFor(row, key) {
  const st = stagesOf(row).find((s) => s.key === key);
  if (!st) throw new LearnError("No such stage.", 404);
  if (st.state === "locked") throw new LearnError("Finish the stage before this one first.", 409);
  return st;
}

/** Starts (or returns the running) session for a stage. A stage that didn't pass can be redone. */
export function startStage(internId, key) {
  const row = activeRow(internId);
  if (CAPSTONE_STAGES.find((s) => s.key === key)?.kind === "written") throw new LearnError("That stage is written, not a session.");
  const st = stageFor(row, key);
  if (st.state === "passed") throw new LearnError("That stage is already passed.", 409);
  if (st.current) return { id: st.current };
  const mod = moduleId(MODULE_BY_SKILL[st.skill]);
  if (!approvedRubric(mod, st.skill)) throw new LearnError("The rubric for this stage is being reviewed. Try again later.", 409);
  const id = Number(getDb().prepare("INSERT INTO rehearsals (intern_id, vignette_id, skill, week, capstone_id) VALUES (?,?,?,?,?)")
    .run(internId, row.vignette_id, st.skill, CAPSTONE_WEEK, row.id).lastInsertRowid);
  audit(`user:${internId}`, "rehearsal_started", { rehearsal: id, capstone: row.id, stage: key, vignette: row.vignette_id });
  return { id };
}

/**
 * The written formulation. Screened like every free text field. It can be
 * revised while the capstone is open; every version is kept.
 */
export function submitFormulation(internId, fields) {
  const row = activeRow(internId);
  stageFor(row, "formulation");
  const f = fields || {};
  const out = {};
  for (const { id, label } of FORMULATION_FIELDS) {
    const t = String(f[id] ?? "").trim();
    if (t.length < FORMULATION_MIN) throw new LearnError(`Fill in ${label.toLowerCase()} in a sentence or so.`);
    if (t.length > FORMULATION_MAX) throw new LearnError(`Keep ${label.toLowerCase()} under ${FORMULATION_MAX} characters.`);
    out[id] = t;
  }
  if (!CORE_FEAR_CATEGORIES.some((c) => c.id === f.category)) throw new LearnError("Pick the kind of core fear.");
  out.category = f.category;
  const s = screenFields(Object.fromEntries(FORMULATION_FIELDS.map(({ id }) => [id, out[id]])));
  if (!s.ok) throw new LearnError("Identifier found", 422, { phi: s.hits, surface: "capstone" });
  const versions = [...formulationsOf(row), { ...out, at: new Date().toISOString() }];
  getDb().prepare("UPDATE capstones SET formulation_json = ? WHERE id = ?").run(JSON.stringify(versions), row.id);
  audit(`user:${internId}`, "capstone_formulation", { capstone: row.id, version: versions.length });
  settleCapstone(row.id);
  return { ok: true, version: versions.length };
}

/** Marks the capstone passed once every stage is. Called after grading and after the formulation. */
export function settleCapstone(capstoneId) {
  const row = getDb().prepare("SELECT * FROM capstones WHERE id = ?").get(capstoneId);
  if (!row || row.status !== "active") return false;
  if (!stagesOf(row).every((s) => s.state === "passed")) return false;
  getDb().prepare("UPDATE capstones SET status = 'passed', passed_at = ? WHERE id = ? AND status = 'active'").run(new Date().toISOString(), row.id);
  audit(`user:${row.intern_id}`, "capstone_passed", { capstone: row.id });
  return true;
}
