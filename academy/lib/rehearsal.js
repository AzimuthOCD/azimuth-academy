// Rehearsal: an intern practices a skill with a simulated client, then a
// separate grading call scores the transcript against the skill's approved
// rubric. Server only.
//
// Hard rule 1: every intern turn is screened before it is stored or sent.
// The client is told never to use names, places or dates, and its replies are
// screened too, so a stored transcript is always clean enough to grade.
// Hard rule 2: grader text goes through the framing guard; quotes are checked
// against what the intern actually said.
// Hard rule 3: vignettes and rubrics are approved content. The grader's
// scores aren't content; they're a record of one session, and Lukas sees
// them in supervision.
//
// The numbers below are teaching decisions and belong to Lukas.
import { getDb, audit } from "./db.js";
import { llm } from "./llm.js";
import { screenText } from "./phi-screen.js";
import { checkFramingDeep } from "./habituation-guard.js";
import { LearnError, overview } from "./learn.js";
import { SKILL_BY_MODULE, SKILL_LABELS, SKILL_GUIDE } from "./skills.js";
import { INHIBITORY_FRAME } from "./prompts/framing.js";
import { CLIENT_ROLE, REHEARSAL_GRADER_ROLE } from "./prompts/rehearsal.js";

// Decision 2026-12-08: a pass is a mean of at least 3 of 4 with no item at 1.
export const PASS_MEAN = 3;
export const FAIL_SCORE = 1;
// Shorter than this and there's not enough to score fairly.
export const MIN_INTERN_TURNS = 6;
// Spec: 20 to 30 minutes. This caps runaway sessions (and spend), not normal ones.
export const MAX_INTERN_TURNS = 60;
export const TURN_MAX_CHARS = 1500;
export const PAUSE = "/pause";
// Monthly maintenance rehearsals after final signoff (lib/maintenance.js) are
// stored as this week. Like capstone sessions, they never touch module progress.
export const MAINTENANCE_WEEK = 12;

// Test seam, same as lib/grade.js: offline mocks only.
export const testHooks = { clientReply: null, graderReply: null };

const parse = (r) => (r ? { ...r, payload: JSON.parse(r.payload_json) } : null);

// ---------------------------------------------------------------- material

function moduleRow(n) {
  return getDb().prepare("SELECT * FROM modules WHERE number = ?").get(Number(n));
}

// The module whose rehearsal practices a skill. A capstone session (week 11)
// is scored on that module's rubric, the same one the intern passed there.
const MODULE_BY_SKILL = Object.fromEntries(Object.entries(SKILL_BY_MODULE).map(([n, skill]) => [skill, Number(n)]));

// Capstone and maintenance sessions aren't a module's own rehearsal.
const outsideModules = (r) => Boolean(r.capstone_id) || r.week === MAINTENANCE_WEEK;

function rubricModule(r) {
  return moduleRow(outsideModules(r) ? MODULE_BY_SKILL[r.skill] : r.week);
}

export function approvedRubric(moduleId, skill) {
  return parse(getDb().prepare(`SELECT * FROM content WHERE type = 'rubric' AND status = 'approved' AND module_id = ?
    AND json_extract(payload_json, '$.skill') = ? ORDER BY id DESC LIMIT 1`).get(moduleId, skill));
}

export function approvedVignettes(moduleId) {
  return getDb().prepare("SELECT * FROM content WHERE type = 'vignette' AND status = 'approved' AND module_id = ? ORDER BY id")
    .all(moduleId).map(parse);
}

/**
 * What the intern can do for a module's rehearsal right now. Offered once the
 * checkpoint is passed (the module is "awaiting rehearsal") and the module
 * has an approved rubric and at least one approved vignette.
 */
export function rehearsalOffer(internId, moduleNumber) {
  const mod = moduleRow(moduleNumber);
  const skill = mod && SKILL_BY_MODULE[mod.number];
  if (!skill) return null;
  const entry = overview(internId).find((m) => m.number === mod.number);
  const past = getDb().prepare(`SELECT r.id, r.status, r.started_at, s.passed, s.scores_json FROM rehearsals r
    LEFT JOIN rehearsal_scores s ON s.rehearsal_id = r.id
    WHERE r.intern_id = ? AND r.week = ? ORDER BY r.id DESC`).all(internId, mod.number)
    .map((r) => ({ id: r.id, status: r.status, startedAt: r.started_at, passed: r.passed === 1, mean: r.scores_json ? meanOf(JSON.parse(r.scores_json)) : null }));
  return {
    skill, label: SKILL_LABELS[skill],
    open: Boolean(entry?.awaitingRehearsal),
    ready: Boolean(approvedRubric(mod.id, skill)) && approvedVignettes(mod.id).length > 0,
    current: past.find((r) => r.status === "active" || r.status === "paused")?.id || null,
    past,
  };
}

// ---------------------------------------------------------------- sessions

function load(internId, id) {
  const r = getDb().prepare("SELECT * FROM rehearsals WHERE id = ?").get(Number(id));
  // Someone else's rehearsal reads as missing, not forbidden.
  if (!r || r.intern_id !== internId) throw new LearnError("No such rehearsal.", 404);
  return r;
}

function turnsOf(id) {
  return getDb().prepare("SELECT id, role, body, created_at FROM rehearsal_turns WHERE rehearsal_id = ? ORDER BY id").all(id);
}

const internTurns = (turns) => turns.filter((t) => t.role === "intern");

export function startRehearsal(internId, moduleNumber) {
  const offer = rehearsalOffer(internId, moduleNumber);
  if (!offer) throw new LearnError("This module has no rehearsal.", 404);
  if (!offer.open) throw new LearnError("The rehearsal opens once the checkpoint is passed.", 409);
  if (!offer.ready) throw new LearnError("This rehearsal is still being reviewed.", 409);
  if (offer.current) return offer.current;
  const mod = moduleRow(moduleNumber);
  // The vignette this intern has rehearsed least, so retakes bring a new case.
  const used = new Map(getDb().prepare("SELECT vignette_id, COUNT(*) AS n FROM rehearsals WHERE intern_id = ? GROUP BY vignette_id")
    .all(internId).map((r) => [r.vignette_id, r.n]));
  const vignettes = approvedVignettes(mod.id).sort((a, b) => (used.get(a.id) || 0) - (used.get(b.id) || 0) || a.id - b.id);
  const id = Number(getDb().prepare("INSERT INTO rehearsals (intern_id, vignette_id, skill, week) VALUES (?,?,?,?)")
    .run(internId, vignettes[0].id, offer.skill, mod.number).lastInsertRowid);
  audit(`user:${internId}`, "rehearsal_started", { rehearsal: id, module: mod.number, vignette: vignettes[0].id });
  return id;
}

/** The rehearsal as the intern sees it. The hidden profile appears only once it's graded. */
export function rehearsalView(internId, id) {
  const r = load(internId, id);
  const v = parse(getDb().prepare("SELECT * FROM content WHERE id = ?").get(r.vignette_id));
  const turns = turnsOf(r.id);
  const score = getDb().prepare("SELECT * FROM rehearsal_scores WHERE rehearsal_id = ? ORDER BY id DESC LIMIT 1").get(r.id);
  return {
    id: r.id, status: r.status, module: r.week, skill: r.skill, skillLabel: SKILL_LABELS[r.skill], startedAt: r.started_at,
    capstone: r.capstone_id || null,
    maintenance: r.week === MAINTENANCE_WEEK,
    back: r.capstone_id ? { href: "/learn/capstone", label: "the capstone" }
      : r.week === MAINTENANCE_WEEK ? { href: "/learn/maintenance", label: "maintenance" }
      : { href: `/learn/${r.week}`, label: "the module" },
    presenting: v.payload.presenting, subtype: v.payload.subtype,
    turns: turns.map(({ role, body }) => ({ role, body })),
    internTurns: internTurns(turns).length, minTurns: MIN_INTERN_TURNS, maxTurns: MAX_INTERN_TURNS,
    result: score ? scoreView(score) : null,
    // A capstone keeps the same client for every stage, so its profile would
    // give away the formulation. It shows once the whole capstone is passed.
    profile: r.status === "graded" && (!r.capstone_id || capstoneStatus(r.capstone_id) === "passed") ? { ...v.payload.profile, difficulty: v.payload.difficulty, accommodation: v.payload.accommodation } : null,
  };
}

const capstoneStatus = (id) => getDb().prepare("SELECT status FROM capstones WHERE id = ?").get(id)?.status;

function scoreView(s) {
  const scores = JSON.parse(s.scores_json);
  return {
    passed: s.passed === 1, mean: meanOf(scores), scores,
    strengths: JSON.parse(s.strengths_json), misses: JSON.parse(s.misses_json), tryNext: s.try_next,
    passMean: PASS_MEAN,
  };
}

const meanOf = (scores) => scores.reduce((a, x) => a + x.score, 0) / (scores.length || 1);

// One model call at a time per rehearsal: a double send can't produce two
// client replies to one message, or grade twice.
const busy = new Set();
async function once(id, fn) {
  if (busy.has(id)) throw new LearnError("Still working on the last message.", 409);
  busy.add(id);
  try {
    return await fn();
  } finally {
    busy.delete(id);
  }
}

function systemTurn(id, body) {
  getDb().prepare("INSERT INTO rehearsal_turns (rehearsal_id, role, body) VALUES (?, 'system', ?)").run(id, body);
}

/**
 * The intern's next line. "/pause" steps out of the session (spec: the client
 * never breaks role unless the intern types /pause). Anything else is screened,
 * answered by the client in character, and both lines are stored together, so
 * a failed reply never leaves a message without an answer.
 */
export async function sendTurn(internId, id, text) {
  const r = load(internId, id);
  const t = String(text ?? "").trim();
  if (t.toLowerCase() === PAUSE) return pause(internId, id);
  if (r.status !== "active") throw new LearnError(r.status === "paused" ? "The session is paused. Resume it to keep going." : "This session has ended.", 409);
  if (!t) throw new LearnError("Write something to say to the client.");
  if (t.length > TURN_MAX_CHARS) throw new LearnError(`Keep each turn under ${TURN_MAX_CHARS} characters.`);
  const screen = screenText(t);
  if (!screen.ok) throw new LearnError("Identifier found", 422, { phi: screen.hits, surface: "rehearsal" });
  const turns = turnsOf(r.id);
  if (internTurns(turns).length >= MAX_INTERN_TURNS) throw new LearnError("That's the most turns one session can have. End it to get your feedback.", 409);

  return once(r.id, async () => {
    const v = parse(getDb().prepare("SELECT * FROM content WHERE id = ?").get(r.vignette_id));
    const messages = [
      ...turns.filter((x) => x.role !== "system").map((x) => ({ role: x.role === "intern" ? "user" : "assistant", content: x.body })),
      { role: "user", content: t },
    ];
    const reply = await clientReply(r, v, messages, continuity(r));
    const d = getDb();
    d.exec("BEGIN");
    try {
      const ins = d.prepare("INSERT INTO rehearsal_turns (rehearsal_id, role, body) VALUES (?,?,?)");
      ins.run(r.id, "intern", t);
      ins.run(r.id, "client", reply);
      d.exec("COMMIT");
    } catch (e) {
      d.exec("ROLLBACK");
      throw e;
    }
    return { reply, internTurns: internTurns(turns).length + 1 };
  });
}

// In the capstone the intern sees the same client across several sessions.
// The client is told which sessions came before, so it can act as someone
// partway through treatment instead of a stranger each time.
function continuity(r) {
  if (!r.capstone_id) return "";
  const before = getDb().prepare(`SELECT DISTINCT skill FROM rehearsals WHERE capstone_id = ? AND id < ? AND status = 'graded' ORDER BY id`)
    .all(r.capstone_id, r.id).map((x) => SKILL_LABELS[x.skill]);
  return `CONTINUITY: you are partway through a course of treatment with this same therapist. ${before.length
    ? `Earlier sessions covered: ${before.join("; ")}. Remember them in general terms and act like someone who has been coming for a while.`
    : "This is your first session with them."} Never invent details from earlier sessions that the therapist would need to have heard.`;
}

function clientSystem(r, v, reminder, cont = "") {
  const p = v.payload;
  const profile = [
    `SCENE: a session focused on this skill: ${SKILL_LABELS[r.skill]}. ${SKILL_GUIDE[r.skill]}`,
    cont,
    `WHAT THE THERAPIST WAS TOLD\n${p.presenting}`,
    `HIDDEN PROFILE (play from this, never recite it)`,
    `Subtype: ${p.subtype}. Severity: ${p.severity}. Insight: ${p.insight}. Difficulty: ${p.difficulty}.`,
    `Obsessions: ${p.profile.obsessions.join("; ")}`,
    `Overt rituals: ${p.profile.overt_rituals.join("; ") || "none"}`,
    `Covert rituals: ${p.profile.covert_rituals.join("; ") || "none"}`,
    `Reassurance seeking: ${p.profile.reassurance_style}`,
    `Avoidance: ${p.profile.avoidance.join("; ") || "none"}`,
    `Accommodation by others: ${p.accommodation || "none"}`,
    p.profile.parent ? `Parent present: ${p.profile.parent}` : "",
  ].filter(Boolean).join("\n");
  return [
    { text: `${INHIBITORY_FRAME}\n\n${CLIENT_ROLE}`, cache: true },
    { text: profile, cache: true },
    ...(reminder ? [{ text: "Your last reply named a person, place, date or number. Say it again without any of those." }] : []),
  ];
}

async function clientReply(r, v, messages, cont = "") {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { text } = await llm({
      job: "roleplay", system: clientSystem(r, v, attempt > 0, cont), messages,
      mock: (sys, last) => (testHooks.clientReply ? testHooks.clientReply(last, attempt, messages, sys) : mockClient(messages.length)),
    });
    const reply = String(text || "").trim();
    // Screened so the stored transcript can always be graded (the grader's
    // user turn is screened by lib/llm.js) and nothing identifying is kept.
    if (reply && screenText(reply).ok) return reply;
  }
  throw new LearnError("The client's reply couldn't be used. Send your message again.", 502);
}

export function pause(internId, id) {
  const r = load(internId, id);
  if (r.status !== "active") throw new LearnError("Only a running session can be paused.", 409);
  getDb().prepare("UPDATE rehearsals SET status = 'paused' WHERE id = ?").run(r.id);
  systemTurn(r.id, "Session paused.");
  return { status: "paused" };
}

export function resume(internId, id) {
  const r = load(internId, id);
  if (r.status !== "paused") throw new LearnError("Only a paused session can be resumed.", 409);
  getDb().prepare("UPDATE rehearsals SET status = 'active' WHERE id = ?").run(r.id);
  systemTurn(r.id, "Session resumed.");
  return { status: "active" };
}

// ---------------------------------------------------------------- grading

const SCORE_SCHEMA = {
  type: "object", additionalProperties: false, required: ["scores", "strengths", "misses", "try_next"],
  properties: {
    scores: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["id", "score", "rationale"],
        properties: { id: { type: "string" }, score: { type: "integer" }, rationale: { type: "string" } },
      },
    },
    strengths: { type: "array", items: { type: "object", additionalProperties: false, required: ["quote", "why"], properties: { quote: { type: "string" }, why: { type: "string" } } } },
    misses: { type: "array", items: { type: "object", additionalProperties: false, required: ["quote", "why"], properties: { quote: { type: "string" }, why: { type: "string" } } } },
    try_next: { type: "string" },
  },
};

const norm = (s) => String(s).toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();

function transcriptText(turns) {
  return turns.filter((t) => t.role !== "system").map((t) => `${t.role === "intern" ? "THERAPIST (intern)" : "CLIENT"}: ${t.body}`).join("\n\n");
}

/**
 * Checks a grader reply against the rubric and the transcript. Returns the
 * cleaned result and the problems found; a reply with problems is retried
 * once, and whatever survives the second time is kept.
 */
export function checkGrade(reply, rubric, turns) {
  const problems = [];
  const said = norm(internTurns(turns).map((t) => t.body).join("\n"));
  const byId = new Map((reply.scores || []).map((s) => [s.id, s]));
  const scores = rubric.payload.items.map((it) => {
    const s = byId.get(it.id);
    if (!s || !Number.isInteger(s.score) || s.score < 1 || s.score > 4) {
      problems.push(`missing or invalid score for ${it.id}`);
      return null;
    }
    return { id: it.id, label: it.label, score: s.score, rationale: String(s.rationale || "") };
  });
  // A quote has to be the intern's own words, or it can't be used in
  // supervision. Anything the grader paraphrased or invented is dropped.
  const quotes = (list, kind) => (list || []).filter((q) => {
    const ok = q?.quote && norm(q.quote).length >= 3 && said.includes(norm(q.quote));
    if (!ok) problems.push(`${kind} quote not found in what the intern said`);
    return ok;
  }).slice(0, 2).map((q) => ({ quote: q.quote, why: String(q.why || "") }));
  const strengths = quotes(reply.strengths, "strength");
  const misses = quotes(reply.misses, "miss");
  const tryNext = String(reply.try_next || "").trim();
  if (!tryNext) problems.push("no try next");
  const g = checkFramingDeep({ scores: scores.filter(Boolean).map((s) => s.rationale), strengths, misses, tryNext });
  if (!g.ok) problems.push(...g.hits.map((h) => `framing:${h.id}`));
  return { scores, strengths, misses, tryNext, problems, framingOk: g.ok };
}

/**
 * One grading call, with one retry when the reply has problems. Shared by
 * endRehearsal and scripts/eval-grader.mjs, so the eval measures exactly the
 * grader interns get. rubric and vignette are content rows (or anything with
 * the same payload); turns are {role, body} with role intern, client or
 * system. Throws when the model call fails.
 */
export async function gradeTranscript({ rubric, vignette, skill, turns }) {
  const rubricText = `RUBRIC: ${rubric.payload.title}\n\n${rubric.payload.items.map((it) =>
    `${it.id}: ${it.label}\n  4: ${it.anchors["4"]}\n  3: ${it.anchors["3"]}\n  2: ${it.anchors["2"]}\n  1: ${it.anchors["1"]}`).join("\n\n")}`;
  const caseText = `THE CASE\nWhat the intern was told: ${vignette.payload.presenting}\nHidden profile: ${JSON.stringify({ ...vignette.payload.profile, difficulty: vignette.payload.difficulty })}`;
  const system = [
    { text: `${INHIBITORY_FRAME}\n\n${REHEARSAL_GRADER_ROLE}\n\nSkill practiced: ${SKILL_LABELS[skill]}. ${SKILL_GUIDE[skill]}`, cache: true },
    { text: `${rubricText}\n\n${caseText}`, cache: true },
  ];
  const user = `Score this transcript. Use each rubric item's id.\n\n${transcriptText(turns)}`;

  let result = null;
  let model = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const ask = attempt === 0 ? user : `${user}\n\nYour last scoring had problems: ${result.problems.join("; ")}. Score again, quoting the intern's exact words.`;
    const out = await llm({
      job: "grade", system, user: ask, schema: SCORE_SCHEMA,
      mock: () => (testHooks.graderReply ? testHooks.graderReply(attempt, turns) : mockGrade(rubric, turns)),
    });
    model = out.model;
    result = checkGrade(JSON.parse(out.text), rubric, turns);
    if (!result.problems.length) break;
  }
  return { result, model };
}

/**
 * Ends the session and grades it. A session too short to grade ends without
 * a score. A grading failure leaves it ended, and calling this again retries.
 */
export async function endRehearsal(internId, id) {
  const r = load(internId, id);
  if (r.status === "graded") throw new LearnError("This session is already graded.", 409);
  const turns = turnsOf(r.id);
  if (r.status !== "ended") {
    getDb().prepare("UPDATE rehearsals SET status = 'ended', ended_at = datetime('now') WHERE id = ?").run(r.id);
  }
  if (internTurns(turns).length < MIN_INTERN_TURNS) {
    return { graded: false, reason: `Sessions need at least ${MIN_INTERN_TURNS} of your turns to be scored. Start a new one when you're ready.` };
  }
  return once(r.id, async () => {
    const mod = rubricModule(r);
    const rubric = mod && approvedRubric(mod.id, r.skill);
    if (!rubric) return { graded: false, reason: "The rubric for this skill isn't approved right now, so this session can't be scored yet." };
    const v = parse(getDb().prepare("SELECT * FROM content WHERE id = ?").get(r.vignette_id));
    let result, model;
    try {
      ({ result, model } = await gradeTranscript({ rubric, vignette: v, skill: r.skill, turns }));
    } catch (e) {
      console.error(`[rehearsal] grading ${r.id} failed: ${e?.message}`);
      return { graded: false, reason: "Grading didn't go through. Try again in a minute; your transcript is saved." };
    }
    if (result.scores.some((s) => !s)) {
      return { graded: false, reason: "The grader didn't score every rubric item. Try again in a minute; your transcript is saved." };
    }
    if (!result.framingOk) {
      // Scores stand; the words that taught distress reduction don't.
      audit("system", "grader_feedback_blocked", { where: `rehearsal:${r.id}` });
      for (const s of result.scores) s.rationale = "";
      result.strengths = [];
      result.misses = [];
      result.tryNext = "Talk this session through with your supervisor.";
    }
    const mean = meanOf(result.scores);
    const passed = mean >= PASS_MEAN && !result.scores.some((s) => s.score <= FAIL_SCORE);
    const d = getDb();
    d.exec("BEGIN");
    try {
      d.prepare(`INSERT INTO rehearsal_scores (rehearsal_id, rubric_id, scores_json, strengths_json, misses_json, try_next, passed, grader_model)
        VALUES (?,?,?,?,?,?,?,?)`).run(r.id, rubric.id, JSON.stringify(result.scores), JSON.stringify(result.strengths),
        JSON.stringify(result.misses), result.tryNext, passed ? 1 : 0, model);
      d.prepare("UPDATE rehearsals SET status = 'graded' WHERE id = ?").run(r.id);
      // A capstone or maintenance session doesn't count toward the module,
      // which the intern already passed. lib/capstone.js settles a capstone below.
      if (!outsideModules(r)) {
        const row = d.prepare("SELECT * FROM module_progress WHERE intern_id = ? AND module_id = ?").get(internId, mod.id);
        const best = Math.max(row?.rehearsal_best ?? 0, mean);
        // A pass finishes the module only alongside a passed checkpoint, which
        // starting a rehearsal already required.
        if (passed && row && row.state !== "passed") {
          d.prepare("UPDATE module_progress SET rehearsal_best = ?, state = 'passed', passed_at = ? WHERE intern_id = ? AND module_id = ?")
            .run(best, new Date().toISOString(), internId, mod.id);
        } else {
          d.prepare("UPDATE module_progress SET rehearsal_best = ? WHERE intern_id = ? AND module_id = ?").run(best, internId, mod.id);
        }
      }
      d.exec("COMMIT");
    } catch (e) {
      d.exec("ROLLBACK");
      throw e;
    }
    audit(`user:${internId}`, "rehearsal_graded", { rehearsal: r.id, module: mod.number, mean, passed, ...(r.capstone_id ? { capstone: r.capstone_id } : {}) });
    if (r.capstone_id) {
      // Imported here, not at the top: lib/capstone.js imports this file.
      const { settleCapstone } = await import("./capstone.js");
      settleCapstone(r.capstone_id);
    }
    return { graded: true, passed, mean };
  });
}

// ---------------------------------------------------------------- mock

const CLIENT_LINES = [
  "I'm not really sure where to start. It's mostly the doubts about getting people sick.",
  "It takes up a few hours most days, honestly. Washing, and then going back over what I touched.",
  "Can you just tell me it's safe? If you say it's fine, I think I could stop thinking about it.",
  "I don't know if I can do that. What if something actually happens?",
  "Okay. I'm scared, but I can try to stay with it for now.",
  "My partner does most of the shopping so I don't have to touch the carts.",
];
function mockClient(n) {
  return CLIENT_LINES[Math.floor(n / 2) % CLIENT_LINES.length];
}

// Offline grade: every item 3, except new learning drops to 1 when the intern
// reassured ("it's safe", "you're fine", "nothing bad will happen"). Quotes
// are the intern's own first and last lines.
function mockGrade(rubric, turns) {
  const lines = internTurns(turns).map((t) => t.body);
  const reassured = lines.find((l) => /it's safe|you're fine|nothing bad will happen|don't worry/i.test(l));
  const q = (s) => s.split(/(?<=[.?!])\s/)[0];
  return JSON.stringify({
    scores: rubric.payload.items.map((it) => ({
      id: it.id, score: reassured && /learning|reassur/i.test(it.id + it.label) ? 1 : 3,
      rationale: "Placeholder rationale (no API key, so nothing was graded by Claude).",
    })),
    strengths: [{ quote: q(lines[0]), why: "Placeholder." }, { quote: q(lines[1]), why: "Placeholder." }],
    misses: [{ quote: q(reassured || lines[lines.length - 1]), why: "Placeholder." }, { quote: q(lines[lines.length - 2]), why: "Placeholder." }],
    try_next: "Placeholder: compare this session with the rubric anchors.",
  });
}
