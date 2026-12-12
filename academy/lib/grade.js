// Claude grading of intern free text: explain why answers and the blank steps
// of faded worked examples. Server only.
//
// Callers screen the intern's text first (hard rule 1); lib/llm.js screens it
// again. This feedback is written live for one answer, so nobody can review
// it before the intern reads it. What keeps it safe: the item it is judged
// against was approved, the reply is structured and checked here, dashes are
// stripped, and feedback that trips the framing guard is replaced with the
// approved reference and logged (hard rule 2).
import { llm } from "./llm.js";
import { audit } from "./db.js";
import { checkFramingDeep } from "./habituation-guard.js";
import { GRADER_ROLE, EXPLAIN_TASK, WORKED_TASK } from "./prompts/grade.js";
import { INHIBITORY_FRAME } from "./prompts/framing.js";

const VERDICTS = ["hit", "partial", "missed"];

// Test seam: scripts can set mockReply to a function returning the grader's
// raw reply, to check what happens when it misbehaves. Only the offline mock
// reads it; with an API key the real reply is always used.
export const testHooks = { mockReply: null };
const CREDIT = { hit: 1, partial: 0.5, missed: 0 };

const EXPLAIN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["points", "misconceptions", "feedback"],
  properties: {
    points: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["verdict", "evidence"],
        properties: { verdict: { type: "string", enum: VERDICTS }, evidence: { type: "string" } },
      },
    },
    misconceptions: { type: "array", items: { type: "integer" } },
    feedback: { type: "string" },
  },
};

const WORKED_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["steps", "overall"],
  properties: {
    steps: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["verdict", "feedback"],
        properties: { verdict: { type: "string", enum: VERDICTS }, feedback: { type: "string" } },
      },
    },
    overall: { type: "string" },
  },
};

const numbered = (list) => list.map((s, i) => `${i + 1}. ${s}`).join("\n");

function system(task, itemText) {
  return [
    { text: `${INHIBITORY_FRAME}\n\n${GRADER_ROLE}\n\n${task}`, cache: true },
    { text: itemText, cache: true },
  ];
}

/** Drops feedback that teaches distress reduction; logs which rule fired. */
function guardFeedback(texts, where) {
  const g = checkFramingDeep(texts);
  if (g.ok) return true;
  audit("system", "grader_feedback_blocked", { where, rules: g.hits.map((h) => h.id) });
  return false;
}

// ---------------------------------------------------------------- explain why

export async function gradeExplain(item, answer) {
  const p = item.payload;
  const itemText = [
    `QUESTION\n${p.prompt}`,
    `MODEL ANSWER\n${p.model_answer}`,
    `KEY POINTS (one verdict each, in this order)\n${numbered(p.key_points)}`,
    p.misconceptions?.length ? `MISCONCEPTIONS TO WATCH FOR\n${numbered(p.misconceptions)}` : "",
  ].filter(Boolean).join("\n\n");

  const { text, model } = await llm({
    job: "short_grade",
    system: system(EXPLAIN_TASK, itemText),
    user: answer,
    schema: EXPLAIN_SCHEMA,
    mock: () => (testHooks.mockReply ? testHooks.mockReply("explain") : mockExplain(p, answer)),
  });
  const r = JSON.parse(text);
  // The schema can't say "one per key point", so check it here and pad or
  // trim rather than show a verdict against the wrong point.
  const points = p.key_points.map((point, i) => {
    const v = r.points?.[i];
    return { point, verdict: VERDICTS.includes(v?.verdict) ? v.verdict : "missed", evidence: String(v?.evidence || "") };
  });
  const misconceptions = [...new Set((r.misconceptions || []).filter((n) => Number.isInteger(n) && n >= 1 && n <= (p.misconceptions?.length || 0)))]
    .map((n) => p.misconceptions[n - 1]);
  const score = points.reduce((a, x) => a + CREDIT[x.verdict], 0) / points.length;
  let feedback = String(r.feedback || "").trim();
  const safe = guardFeedback({ feedback, evidence: points.map((x) => x.evidence) }, `explain_why:${item.id}`);
  if (!safe) {
    feedback = "";
    for (const x of points) x.evidence = "";
  }
  return { score, points, misconceptions, feedback, model, replaced: !safe };
}

// ---------------------------------------------------------------- worked examples

export async function gradeWorked(item, answers) {
  const p = item.payload;
  const blanks = p.blanks;
  const itemText = [
    `SKILL\n${p.skill}`,
    `CASE\n${p.case}`,
    `STEPS (the intern sees the ones not marked blank)\n${p.steps.map((s, i) => `${i + 1}. ${s.label}${blanks.includes(i) ? " [BLANK]" : ""}\nReference: ${s.text}`).join("\n\n")}`,
    `BLANK STEPS, in the order to grade them: ${blanks.map((i) => i + 1).join(", ")}`,
  ].join("\n\n");
  const user = blanks.map((i, k) => `Step ${i + 1} (${p.steps[i].label}):\n${answers[k]}`).join("\n\n");

  const { text, model } = await llm({
    job: "short_grade",
    system: system(WORKED_TASK, itemText),
    user,
    schema: WORKED_SCHEMA,
    mock: () => (testHooks.mockReply ? testHooks.mockReply("worked") : mockWorked(p, answers)),
  });
  const r = JSON.parse(text);
  const steps = blanks.map((i, k) => {
    const v = r.steps?.[k];
    return { index: i, label: p.steps[i].label, verdict: VERDICTS.includes(v?.verdict) ? v.verdict : "missed", feedback: String(v?.feedback || "") };
  });
  const score = steps.reduce((a, x) => a + CREDIT[x.verdict], 0) / steps.length;
  let overall = String(r.overall || "").trim();
  const safe = guardFeedback({ overall, steps: steps.map((x) => x.feedback) }, `worked_example:${item.id}`);
  if (!safe) {
    overall = "";
    for (const x of steps) x.feedback = "";
  }
  return { score, steps, overall, model, replaced: !safe };
}

// ---------------------------------------------------------------- mock

// Offline grading for tests and keyless runs: a point is hit when the answer
// shares two or more of its longer words. Clearly not a real grader, and the
// feedback says so.
const words = (s) => new Set(String(s).toLowerCase().match(/[a-z]{5,}/g) || []);
const overlap = (a, b) => [...words(a)].filter((w) => words(b).has(w)).length;
const MOCK = "Placeholder feedback (no API key, so nothing was graded by Claude).";

function mockExplain(p, answer) {
  return JSON.stringify({
    points: p.key_points.map((k) => {
      const n = overlap(k, answer);
      return { verdict: n >= 2 ? "hit" : n === 1 ? "partial" : "missed", evidence: n ? k.split(" ").slice(0, 4).join(" ") : "" };
    }),
    misconceptions: [],
    feedback: `${MOCK} Compare your answer with the model answer below.`,
  });
}

function mockWorked(p, answers) {
  return JSON.stringify({
    steps: p.blanks.map((i, k) => {
      const n = overlap(p.steps[i].text, answers[k]);
      return { verdict: n >= 3 ? "hit" : n >= 1 ? "partial" : "missed", feedback: MOCK };
    }),
    overall: `${MOCK} Compare your steps with the reference under each one.`,
  });
}
