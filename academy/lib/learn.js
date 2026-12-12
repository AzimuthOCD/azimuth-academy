// The learner flow: pretest, chunks with a retrieval question after each,
// checkpoint, and the FSRS daily review. Server only.
//
// Everything an intern sees comes from approved content (hard rule 3). The
// answer key never leaves the server: pages get options in a shuffled order
// with their original index, and the routes grade the index sent back.
//
// Numbers in the block below are teaching decisions, so they belong to Lukas
// (CLAUDE.md, working style). Change them here, nowhere else.
import { fsrs, generatorParameters, createEmptyCard, Rating } from "ts-fsrs";
import { getDb, audit } from "./db.js";
import { WORKED_SKILLS } from "./content.js";
import { screenText } from "./phi-screen.js";
import { gradeExplain, gradeWorked } from "./grade.js";
import { PhiBlockedError } from "./llm.js";
import { blocksModule } from "./attitudes.js";

// Spec: "a module unlocks after 85% on its checkpoint quiz".
export const CHECKPOINT_PASS = 0.85;
// Decision 2026-12-08: modules 1 and 2 gate on the checkpoint only; 3 onward
// also need a rehearsal pass, which arrives with the rehearsal PR.
export const REHEARSAL_FROM_MODULE = 3;
// After a failed checkpoint the intern waits this long before retaking it.
// Without a wait, ten fixed questions can be passed by elimination.
export const CHECKPOINT_RETRY_HOURS = 12;
// Spec: desired retention 0.9. The 90 day cap keeps maintenance reviews
// coming at roughly 1, 2 and 3 months, as the spec's schedule asks.
export const DESIRED_RETENTION = 0.9;
export const MAX_INTERVAL_DAYS = 90;
// Spec: "Daily, about 15 minutes." About 30 seconds a question.
export const DAILY_LIMIT = 30;

const scheduler = fsrs(generatorParameters({
  request_retention: DESIRED_RETENTION,
  maximum_interval: MAX_INTERVAL_DAYS,
  enable_fuzz: true,
}));

export class LearnError extends Error {
  constructor(message, status = 400, { phi = [], surface = "" } = {}) {
    super(message);
    this.status = status;
    // Set when the identifier screen blocked the text. The route records the
    // rule ids (never the text) and asks the intern to rephrase.
    this.phi = phi;
    this.surface = surface;
  }
}

// Longest free-text answer, and the shortest that counts as an attempt.
export const ANSWER_MAX = 2000;
export const ANSWER_MIN = 20;

// ---------------------------------------------------------------- content

const parse = (r) => ({ ...r, payload: JSON.parse(r.payload_json) });

function modules() {
  return getDb().prepare("SELECT * FROM modules ORDER BY number").all();
}

function moduleByNumber(n) {
  return getDb().prepare("SELECT * FROM modules WHERE number = ?").get(Number(n));
}

function approvedOf(moduleId, type) {
  return getDb().prepare(`SELECT * FROM content WHERE module_id = ? AND type = ? AND status = 'approved'
    ORDER BY ord, id`).all(moduleId, type).map(parse);
}

/**
 * Maps every earlier version of each approved chunk to the approved one.
 * A question points at the chunk version it was written for; when Lukas
 * edits a chunk, the question still belongs after the new version.
 */
function chunkLineage(chunks) {
  const d = getDb();
  const map = new Map();
  for (const c of chunks) {
    let id = c.id;
    const seen = new Set();
    while (id && !seen.has(id)) {
      seen.add(id);
      map.set(id, c.id);
      id = d.prepare("SELECT supersedes_id FROM content WHERE id = ?").get(id)?.supersedes_id;
    }
  }
  return map;
}

/** Every version id behind a content row, itself included. */
function lineageIds(id) {
  const d = getDb();
  const ids = [];
  const seen = new Set();
  while (id && !seen.has(id)) {
    seen.add(id);
    ids.push(id);
    id = d.prepare("SELECT supersedes_id FROM content WHERE id = ?").get(id)?.supersedes_id;
  }
  return ids;
}

/** What a module offers right now, from approved rows only. */
export function moduleContent(moduleNumber) {
  const mod = moduleByNumber(moduleNumber);
  if (!mod) return null;
  const chunks = approvedOf(mod.id, "chunk").filter((c) => c.payload.body);
  const lineage = chunkLineage(chunks);
  const retrieval = new Map();
  for (const q of approvedOf(mod.id, "retrieval_q")) {
    const owner = lineage.get(q.chunk_id);
    if (owner && !retrieval.has(owner)) retrieval.set(owner, q);
  }
  return {
    mod,
    chunks,
    retrieval,
    pretest: approvedOf(mod.id, "pretest_q"),
    explain: approvedOf(mod.id, "explain_why"),
    // Grouped by skill, fully worked first, then each fade (Sweller).
    worked: approvedOf(mod.id, "worked_example").sort((a, b) =>
      WORKED_SKILLS.indexOf(a.payload.skill) - WORKED_SKILLS.indexOf(b.payload.skill)
      || a.payload.fade - b.payload.fade || a.ord - b.ord || a.id - b.id),
    checkpoint: approvedOf(mod.id, "checkpoint_q"),
  };
}

/** A module is ready when it has something to read and a checkpoint to pass. */
const isReady = (mc) => Boolean(mc && mc.chunks.length && mc.checkpoint.length);

// ---------------------------------------------------------------- progress

function progressRow(internId, moduleId) {
  const d = getDb();
  d.prepare("INSERT OR IGNORE INTO module_progress (intern_id, module_id) VALUES (?, ?)").run(internId, moduleId);
  return d.prepare("SELECT * FROM module_progress WHERE intern_id = ? AND module_id = ?").get(internId, moduleId);
}

function setState(internId, moduleId, state, extra = {}) {
  const sets = ["state = ?"];
  const args = [state];
  for (const [k, v] of Object.entries(extra)) {
    sets.push(`${k} = ?`);
    args.push(v);
  }
  getDb().prepare(`UPDATE module_progress SET ${sets.join(", ")} WHERE intern_id = ? AND module_id = ?`)
    .run(...args, internId, moduleId);
}

const ORDER = ["locked", "open", "pretest_done", "content_done", "passed"];
const atLeast = (state, target) => ORDER.indexOf(state) >= ORDER.indexOf(target);

/** True once the checkpoint is passed and, from module 3, the rehearsal too. */
function checkpointPassed(row) {
  return row.checkpoint_best != null && row.checkpoint_best >= CHECKPOINT_PASS;
}

/**
 * Module list for an intern, unlocking in order. Module 1 opens on first
 * visit; each later one opens when the one before is passed. A module whose
 * content isn't approved yet shows as not ready, whatever its state.
 */
export function overview(internId) {
  const out = [];
  let previousPassed = true;
  for (const mod of modules()) {
    let row = progressRow(internId, mod.id);
    if (row.state === "locked" && previousPassed) {
      setState(internId, mod.id, "open", { unlocked_at: new Date().toISOString() });
      row = progressRow(internId, mod.id);
    }
    const mc = moduleContent(mod.number);
    const needsRehearsal = mod.number >= REHEARSAL_FROM_MODULE;
    out.push({
      number: mod.number,
      title: mod.title,
      part: mod.part,
      state: row.state,
      ready: isReady(mc),
      checkpointBest: row.checkpoint_best,
      checkpointPassed: checkpointPassed(row),
      needsRehearsal,
      awaitingRehearsal: needsRehearsal && checkpointPassed(row) && row.state !== "passed",
    });
    previousPassed = row.state === "passed";
  }
  return out;
}

function requireOpen(internId, moduleNumber) {
  const mod = moduleByNumber(moduleNumber);
  if (!mod) throw new LearnError("No such module.", 404);
  const entry = overview(internId).find((m) => m.number === mod.number);
  if (entry.state === "locked") throw new LearnError("That module isn't open yet.", 403);
  if (!entry.ready) throw new LearnError("That module is still being reviewed.", 409);
  return { mod, entry };
}

// ---------------------------------------------------------------- steps

function answeredIds(internId, context) {
  return new Set(getDb().prepare("SELECT DISTINCT content_id FROM attempts WHERE intern_id = ? AND context = ?")
    .all(internId, context).map((r) => r.content_id));
}

const touched = (ids, row) => lineageIds(row.id).some((id) => ids.has(id));

/** Shuffled options with their original index. The answer stays here. */
export function forDisplay(item) {
  const options = item.payload.options.map((text, i) => ({ i, text }));
  for (let k = options.length - 1; k > 0; k--) {
    const j = Math.floor(Math.random() * (k + 1));
    [options[k], options[j]] = [options[j], options[k]];
  }
  return { id: item.id, stem: item.payload.stem, options, citation: item.btti_derived ? item.citation : "" };
}

/**
 * The intern's next step in a module, and a progress count. Order: pretest
 * questions (if any are approved), then each chunk followed by its retrieval
 * question, then the checkpoint.
 */
export function nextStep(internId, moduleNumber) {
  const { mod, entry } = requireOpen(internId, moduleNumber);
  const mc = moduleContent(mod.number);
  let row = progressRow(internId, mod.id);
  // The attitudes check due now comes before this module (lib/attitudes.js
  // says which modules it holds back). Every answer route goes through
  // nextStep, so nothing in the module can be answered around it.
  const check = row.state !== "passed" ? blocksModule(internId, mod.number) : null;
  if (check) return { kind: "attitudes", module: entry, timepoint: check.timepoint, label: check.label };

  const pretestDone = answeredIds(internId, "pretest");
  const pretestLeft = mc.pretest.filter((q) => !touched(pretestDone, q));
  if (row.state === "open" && pretestLeft.length) {
    return {
      kind: "pretest", module: entry, item: forDisplay(pretestLeft[0]),
      position: mc.pretest.length - pretestLeft.length + 1, total: mc.pretest.length,
    };
  }
  if (row.state === "open") {
    setState(internId, mod.id, "pretest_done");
    row = progressRow(internId, mod.id);
  }

  const read = answeredIds(internId, "chunk");
  for (let i = 0; i < mc.chunks.length; i++) {
    const c = mc.chunks[i];
    const q = mc.retrieval.get(c.id);
    if (!touched(read, c)) {
      return {
        kind: "chunk", module: entry, position: i + 1, total: mc.chunks.length,
        chunk: {
          id: c.id, title: c.payload.title, body: c.payload.body,
          citation: c.btti_derived ? c.citation : "", hasQuestion: Boolean(q),
        },
      };
    }
    if (q && !touched(read, q)) {
      return { kind: "retrieval", module: entry, position: i + 1, total: mc.chunks.length, chunkTitle: c.payload.title, item: forDisplay(q) };
    }
  }
  // Explain why, then worked examples. Skipped once the checkpoint is passed,
  // so approving new items later never sends an intern back. Explain answers
  // are recorded with context 'chunk' (answered during the module content;
  // the attempts CHECK predates them and migrations are additive), told apart
  // by content type.
  if (!checkpointPassed(row)) {
    const explainLeft = mc.explain.filter((q) => !touched(read, q));
    if (explainLeft.length) {
      const q = explainLeft[0];
      return {
        kind: "explain", module: entry, position: mc.explain.length - explainLeft.length + 1, total: mc.explain.length,
        item: { id: q.id, prompt: q.payload.prompt, citation: q.btti_derived ? q.citation : "" },
      };
    }
    const workedDone = answeredIds(internId, "worked_example");
    const workedLeft = mc.worked.filter((w) => !touched(workedDone, w));
    if (workedLeft.length) {
      return {
        kind: "worked", module: entry, position: mc.worked.length - workedLeft.length + 1, total: mc.worked.length,
        item: workedForDisplay(workedLeft[0]),
      };
    }
  }

  if (row.state === "pretest_done") {
    setState(internId, mod.id, "content_done");
    row = progressRow(internId, mod.id);
  }

  if (checkpointPassed(row)) {
    return { kind: entry.needsRehearsal && row.state !== "passed" ? "awaiting_rehearsal" : "passed", module: { ...entry, state: row.state } };
  }
  const wait = retryWait(internId, mod.id);
  if (wait) return { kind: "checkpoint_wait", module: entry, until: wait, best: row.checkpoint_best };
  return { kind: "checkpoint", module: entry, items: mc.checkpoint.map(forDisplay), best: row.checkpoint_best };
}

/**
 * A worked example as the intern first sees it: blank steps carry their label
 * and no text, so the reference answer stays on the server until they submit.
 */
function workedForDisplay(w) {
  const p = w.payload;
  const blanks = p.fade > 0 ? p.blanks : [];
  return {
    id: w.id, title: p.title, skill: p.skill, fade: p.fade, case: p.case,
    steps: p.steps.map((st, i) => (blanks.includes(i) ? { label: st.label, blank: true } : { label: st.label, text: st.text })),
    takeaway: blanks.length ? "" : p.takeaway || "",
    citation: w.btti_derived ? w.citation : "",
  };
}

function retryWait(internId, moduleId) {
  const last = getDb().prepare(`SELECT a.created_at FROM attempts a JOIN content c ON c.id = a.content_id
    WHERE a.intern_id = ? AND a.context = 'checkpoint' AND c.module_id = ? ORDER BY a.id DESC LIMIT 1`).get(internId, moduleId);
  if (!last) return null;
  const until = new Date(`${last.created_at.replace(" ", "T")}Z`).getTime() + CHECKPOINT_RETRY_HOURS * 3600e3;
  return until > Date.now() ? new Date(until).toISOString() : null;
}

// ---------------------------------------------------------------- answers

function recordAttempt(internId, contentId, context, response, correct, score = null) {
  getDb().prepare(`INSERT INTO attempts (intern_id, content_id, context, response, correct, score)
    VALUES (?,?,?,?,?,?)`).run(internId, contentId, context, String(response), correct == null ? null : correct ? 1 : 0, score);
}

function approvedItem(id, types) {
  const row = getDb().prepare("SELECT c.*, m.number AS module_number FROM content c JOIN modules m ON m.id = c.module_id WHERE c.id = ?").get(Number(id));
  if (!row || row.status !== "approved" || !types.includes(row.type)) throw new LearnError("That question isn't available.", 404);
  return parse(row);
}

function choiceIndex(item, choice) {
  const i = Number(choice);
  if (!Number.isInteger(i) || i < 0 || i >= item.payload.options.length) throw new LearnError("Pick one of the answers.");
  return i;
}

const feedback = (item, correct) => ({
  correct, answer: item.payload.answer, answerText: item.payload.options[item.payload.answer], rationale: item.payload.rationale,
});

/** Marks a chunk read. Only the chunk the intern is on can be marked. */
export function markRead(internId, chunkId) {
  const chunk = approvedItem(chunkId, ["chunk"]);
  const step = nextStep(internId, chunk.module_number);
  if (step.kind !== "chunk" || step.chunk.id !== chunk.id) throw new LearnError("That isn't the section you're on.", 409);
  recordAttempt(internId, chunk.id, "chunk", "read", null);
  return nextStep(internId, chunk.module_number);
}

/**
 * Pretest and retrieval answers. Each must be the question the intern is on,
 * so the order holds and nothing is answered twice. A retrieval answer is
 * also the card's first review.
 */
export function answerStep(internId, contentId, choice) {
  const item = approvedItem(contentId, ["pretest_q", "retrieval_q"]);
  const step = nextStep(internId, item.module_number);
  const expected = item.type === "pretest_q" ? "pretest" : "retrieval";
  if (step.kind !== expected || step.item.id !== item.id) throw new LearnError("That isn't the question you're on.", 409);
  const i = choiceIndex(item, choice);
  const correct = i === item.payload.answer;
  recordAttempt(internId, item.id, item.type === "pretest_q" ? "pretest" : "chunk", i, correct);
  if (item.type === "retrieval_q") review(internId, item.id, correct ? Rating.Good : Rating.Again, new Date(), { create: true });
  return feedback(item, correct);
}

/**
 * Grades a whole checkpoint. Every approved checkpoint question must be
 * answered. On a pass the checkpoint questions join the daily review; on a
 * fail the intern learns the score and which sections to revisit, not the
 * answers, and waits before retaking it.
 */
export function submitCheckpoint(internId, moduleNumber, answers) {
  const step = nextStep(internId, moduleNumber);
  if (step.kind === "checkpoint_wait") throw new LearnError("You can retake the checkpoint after the wait shown.", 409);
  if (step.kind !== "checkpoint") throw new LearnError("The checkpoint isn't the next step.", 409);
  const mc = moduleContent(moduleNumber);
  const picks = mc.checkpoint.map((q) => {
    if (answers?.[q.id] == null) throw new LearnError("Answer every question before you submit.");
    return { q, i: choiceIndex(q, answers[q.id]) };
  });
  const d = getDb();
  const right = picks.filter(({ q, i }) => i === q.payload.answer).length;
  const score = right / picks.length;
  const passed = score >= CHECKPOINT_PASS;
  const row = progressRow(internId, mc.mod.id);
  d.exec("BEGIN");
  try {
    for (const { q, i } of picks) recordAttempt(internId, q.id, "checkpoint", i, i === q.payload.answer, score);
    const best = Math.max(row.checkpoint_best ?? 0, score);
    const needsRehearsal = mc.mod.number >= REHEARSAL_FROM_MODULE;
    if (passed && !needsRehearsal) setState(internId, mc.mod.id, "passed", { checkpoint_best: best, passed_at: new Date().toISOString() });
    else setState(internId, mc.mod.id, row.state, { checkpoint_best: best });
    if (passed) {
      // Due tomorrow, not now: they were just answered.
      const tomorrow = new Date(Date.now() + 86400e3);
      for (const { q } of picks) ensureCard(internId, q.id, tomorrow);
    }
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
  audit(`user:${internId}`, "checkpoint_submitted", { module: mc.mod.number, score, passed });
  const result = { score, right, total: picks.length, passed, pass: CHECKPOINT_PASS };
  if (passed) return { ...result, items: picks.map(({ q, i }) => ({ stem: q.payload.stem, chose: q.payload.options[i], ...feedback(q, i === q.payload.answer) })) };
  const lineage = chunkLineage(mc.chunks);
  const titles = new Map(mc.chunks.map((c) => [c.id, c.payload.title]));
  const revisit = [...new Set(picks.filter(({ q, i }) => i !== q.payload.answer)
    .map(({ q }) => titles.get(lineage.get(q.chunk_id))).filter(Boolean))];
  return { ...result, revisit, retryHours: CHECKPOINT_RETRY_HOURS };
}

// ---------------------------------------------------------------- free text

// One grading call at a time per intern and item, so a double click can't
// grade (and bill) the same answer twice or record it twice.
const grading = new Set();

function cleanAnswer(text, surface) {
  const t = String(text ?? "").trim();
  if (t.length < ANSWER_MIN) throw new LearnError("Write a little more: a few sentences in your own words.");
  if (t.length > ANSWER_MAX) throw new LearnError(`Keep it under ${ANSWER_MAX} characters.`);
  // Hard rule 1. Screened before anything is stored or sent to the model.
  const r = screenText(t);
  if (!r.ok) throw new LearnError("Identifier found", 422, { phi: r.hits, surface });
  return t;
}

async function once(key, fn) {
  if (grading.has(key)) throw new LearnError("Still grading your last answer.", 409);
  grading.add(key);
  try {
    return await fn();
  } finally {
    grading.delete(key);
  }
}

/**
 * Grades an explain why answer. Grading failure (no reply, a refusal) still
 * records the attempt and shows the model answer, so the intern isn't stuck
 * on something they can't fix.
 */
export async function answerExplain(internId, contentId, text) {
  const item = approvedItem(contentId, ["explain_why"]);
  const step = nextStep(internId, item.module_number);
  if (step.kind !== "explain" || step.item.id !== item.id) throw new LearnError("That isn't the question you're on.", 409);
  const answer = cleanAnswer(text, "explain_why");
  return once(`${internId}:${item.id}`, async () => {
    let g = null;
    try {
      g = await gradeExplain(item, answer);
    } catch (e) {
      if (e instanceof PhiBlockedError) throw new LearnError("Identifier found", 422, { phi: e.hits, surface: "explain_why" });
      console.error(`[grade] explain_why ${item.id} failed: ${e?.message}`);
    }
    getDb().prepare(`INSERT INTO attempts (intern_id, content_id, context, response, score, feedback_json, grader_model)
      VALUES (?,?,?,?,?,?,?)`).run(internId, item.id, "chunk", answer, g ? g.score : null, JSON.stringify(g || { error: true }), g?.model || "");
    return {
      graded: Boolean(g),
      points: g?.points || item.payload.key_points.map((point) => ({ point, verdict: null, evidence: "" })),
      misconceptions: g?.misconceptions || [],
      feedback: g?.feedback || "",
      modelAnswer: item.payload.model_answer,
    };
  });
}

/** A fully worked example is studied, not answered. */
export function markWorkedRead(internId, contentId) {
  const item = approvedItem(contentId, ["worked_example"]);
  const step = nextStep(internId, item.module_number);
  if (step.kind !== "worked" || step.item.id !== item.id) throw new LearnError("That isn't the example you're on.", 409);
  if (item.payload.fade > 0) throw new LearnError("Fill in the blank steps first.");
  recordAttempt(internId, item.id, "worked_example", "read", null);
  return nextStep(internId, item.module_number);
}

/** Grades the blank steps of a faded example, then reveals the reference. */
export async function submitWorked(internId, contentId, answers) {
  const item = approvedItem(contentId, ["worked_example"]);
  const step = nextStep(internId, item.module_number);
  if (step.kind !== "worked" || step.item.id !== item.id) throw new LearnError("That isn't the example you're on.", 409);
  const p = item.payload;
  if (!(p.fade > 0)) throw new LearnError("This example has nothing to fill in.");
  if (!Array.isArray(answers) || answers.length !== p.blanks.length) throw new LearnError("Fill in every blank step.");
  const texts = answers.map((a) => String(a ?? "").trim());
  if (texts.some((t) => t.length < ANSWER_MIN)) throw new LearnError("Write a little more in each blank step.");
  if (texts.some((t) => t.length > ANSWER_MAX)) throw new LearnError(`Keep each step under ${ANSWER_MAX} characters.`);
  const r = screenText(texts.join("\n\n"));
  if (!r.ok) throw new LearnError("Identifier found", 422, { phi: r.hits, surface: "worked_example" });
  return once(`${internId}:${item.id}`, async () => {
    let g = null;
    try {
      g = await gradeWorked(item, texts);
    } catch (e) {
      if (e instanceof PhiBlockedError) throw new LearnError("Identifier found", 422, { phi: e.hits, surface: "worked_example" });
      console.error(`[grade] worked_example ${item.id} failed: ${e?.message}`);
    }
    getDb().prepare(`INSERT INTO attempts (intern_id, content_id, context, response, score, feedback_json, grader_model)
      VALUES (?,?,?,?,?,?,?)`).run(internId, item.id, "worked_example", JSON.stringify(texts), g ? g.score : null, JSON.stringify(g || { error: true }), g?.model || "");
    return {
      graded: Boolean(g),
      steps: p.blanks.map((i, k) => ({
        index: i, label: p.steps[i].label, yours: texts[k], reference: p.steps[i].text,
        verdict: g?.steps[k]?.verdict || null, feedback: g?.steps[k]?.feedback || "",
      })),
      overall: g?.overall || "",
      takeaway: p.takeaway || "",
    };
  });
}

// ---------------------------------------------------------------- FSRS

function toCard(r) {
  return {
    due: new Date(r.due), stability: r.stability, difficulty: r.difficulty, elapsed_days: r.elapsed_days,
    scheduled_days: r.scheduled_days, learning_steps: r.learning_steps, reps: r.reps, lapses: r.lapses,
    state: r.state, last_review: r.last_review ? new Date(r.last_review) : undefined,
  };
}

function saveCard(internId, contentId, c) {
  getDb().prepare(`INSERT INTO fsrs_cards (intern_id, content_id, due, stability, difficulty, elapsed_days, scheduled_days,
      learning_steps, reps, lapses, state, last_review) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (intern_id, content_id) DO UPDATE SET due = excluded.due, stability = excluded.stability,
      difficulty = excluded.difficulty, elapsed_days = excluded.elapsed_days, scheduled_days = excluded.scheduled_days,
      learning_steps = excluded.learning_steps, reps = excluded.reps, lapses = excluded.lapses, state = excluded.state,
      last_review = excluded.last_review`)
    .run(internId, contentId, c.due.toISOString(), c.stability, c.difficulty, c.elapsed_days, c.scheduled_days,
      c.learning_steps ?? 0, c.reps, c.lapses, c.state, c.last_review ? new Date(c.last_review).toISOString() : null);
}

function cardRow(internId, contentId) {
  return getDb().prepare("SELECT * FROM fsrs_cards WHERE intern_id = ? AND content_id = ?").get(internId, contentId);
}

function ensureCard(internId, contentId, due) {
  if (cardRow(internId, contentId)) return;
  const c = createEmptyCard(due);
  saveCard(internId, contentId, c);
}

function review(internId, contentId, rating, now, { create = false } = {}) {
  const existing = cardRow(internId, contentId);
  if (!existing && !create) throw new LearnError("That question isn't in your review.", 404);
  const { card, log } = scheduler.next(existing ? toCard(existing) : createEmptyCard(now), now, rating);
  saveCard(internId, contentId, card);
  getDb().prepare(`INSERT INTO review_logs (intern_id, content_id, rating, state, due, stability, difficulty, elapsed_days,
      last_elapsed_days, scheduled_days, learning_steps, reviewed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(internId, contentId, log.rating, log.state, new Date(log.due).toISOString(), log.stability, log.difficulty,
      log.elapsed_days, log.last_elapsed_days, log.scheduled_days, log.learning_steps ?? 0, new Date(log.review).toISOString());
  return card;
}

/**
 * Today's review: due cards on approved questions, oldest due first, capped
 * at DAILY_LIMIT, then interleaved so consecutive questions come from
 * different modules whenever more than one module is in the mix (spec:
 * interleave once 2+ modules are unlocked).
 */
export function dailyQueue(internId, now = new Date()) {
  const due = getDb().prepare(`SELECT f.content_id, f.due, c.module_id, m.number AS module_number
    FROM fsrs_cards f JOIN content c ON c.id = f.content_id JOIN modules m ON m.id = c.module_id
    WHERE f.intern_id = ? AND f.due <= ? AND c.status = 'approved' ORDER BY f.due, f.content_id`)
    .all(internId, now.toISOString());
  return { total: due.length, cards: interleave(due.slice(0, DAILY_LIMIT)) };
}

export function interleave(cards) {
  const byModule = new Map();
  for (const c of cards) {
    if (!byModule.has(c.module_number)) byModule.set(c.module_number, []);
    byModule.get(c.module_number).push(c);
  }
  const out = [];
  let last = null;
  while (out.length < cards.length) {
    // Take from the module with the most left that isn't the one just used.
    const pick = [...byModule.entries()].filter(([m, l]) => l.length && m !== last)
      .sort((a, b) => b[1].length - a[1].length || a[0] - b[0])[0]
      || [...byModule.entries()].find(([, l]) => l.length);
    out.push(pick[1].shift());
    last = pick[0];
  }
  return out;
}

/** The next question in today's review, or null when done. */
export function nextReview(internId, now = new Date()) {
  const q = dailyQueue(internId, now);
  if (!q.cards.length) return { item: null, left: 0, total: q.total };
  const item = approvedItem(q.cards[0].content_id, ["retrieval_q", "checkpoint_q"]);
  return { item: { ...forDisplay(item), moduleNumber: item.module_number }, left: q.cards.length, total: q.total };
}

/**
 * Grades a review answer. Right is Good and wrong is Again: the intern
 * doesn't rate their own recall, because the answer is checked for them.
 */
export function answerReview(internId, contentId, choice, now = new Date()) {
  const item = approvedItem(contentId, ["retrieval_q", "checkpoint_q"]);
  const row = cardRow(internId, item.id);
  if (!row || new Date(row.due) > now) throw new LearnError("That question isn't due.", 409);
  const i = choiceIndex(item, choice);
  const correct = i === item.payload.answer;
  recordAttempt(internId, item.id, "review", i, correct);
  const card = review(internId, item.id, correct ? Rating.Good : Rating.Again, now);
  return { ...feedback(item, correct), nextDue: card.due.toISOString() };
}

export function dueCount(internId, now = new Date()) {
  return dailyQueue(internId, now).total;
}
