// The grader eval (spec: "20 seeded transcripts with my scores; grader must
// land within 1 point on 80%"). Server only.
//
// The set lives in eval/ as committed JSON, not in the database, so it never
// depends on what a deployment happens to hold:
//   eval/rubrics/<skill>.json        one rubric per skill, rubric payload shape
//   eval/transcripts/<id>-<skill>.json  vignette payload plus turns
//   eval/scores/<scorer>.json        a supervisor's blind scores
//
// eval/ sits outside content/ on purpose. Some intern turns are deliberately
// bad practice, including teaching habituation, because the grader has to
// catch exactly that. The framing guard runs over content/, which interns
// see; it would (rightly) fail on those lines. scripts/eval-test.mjs still
// guards the rubrics and vignettes, which are written as teaching material.
//
// Nothing here is shown to interns. The scoring screen is site supervisors
// only, and the grader's scores are never in the repo, so scoring is blind.
import fs from "node:fs";
import path from "node:path";
import { PASS_MEAN, FAIL_SCORE } from "./rehearsal.js";

// How close counts as agreeing, and how often it has to happen. A transcript
// agrees when EVERY rubric item is within WITHIN points of the supervisor's
// score; the eval passes when at least TARGET of transcripts agree. This is
// the stricter reading of the spec (a mean within one point would hide an
// item scored 4 against a 1). Both numbers belong to Lukas.
export const WITHIN = 1;
export const TARGET = 0.8;

export const EVAL_DIR = "eval";

const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const jsonFiles = (d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith(".json")).sort() : []);

/** Rubrics by skill, and transcripts in id order, each with its rubric attached. */
export function loadEvalSet(root = process.cwd()) {
  const dir = path.join(root, EVAL_DIR);
  const rubrics = Object.fromEntries(jsonFiles(path.join(dir, "rubrics")).map((f) => {
    const r = readJson(path.join(dir, "rubrics", f));
    return [r.skill, r];
  }));
  const transcripts = jsonFiles(path.join(dir, "transcripts")).map((f) => {
    const t = readJson(path.join(dir, "transcripts", f));
    return { ...t, file: f, rubric: rubrics[t.skill] || null };
  });
  return { rubrics, transcripts };
}

/** Every committed score file, by scorer. */
export function loadScores(root = process.cwd()) {
  const dir = path.join(root, EVAL_DIR, "scores");
  return Object.fromEntries(jsonFiles(dir).map((f) => [path.basename(f, ".json"), readJson(path.join(dir, f))]));
}

/**
 * Problems with a score file against the set: a transcript or item missing,
 * or a score outside 1 to 4. An empty list means it's complete.
 */
export function scoreProblems(file, set) {
  const out = [];
  for (const t of set.transcripts) {
    const s = file?.scores?.[t.id];
    if (!s) { out.push(`${t.id}: not scored`); continue; }
    for (const it of t.rubric?.items || []) {
      if (![1, 2, 3, 4].includes(s[it.id])) out.push(`${t.id}: ${it.id} not scored 1 to 4`);
    }
  }
  return out;
}

export const passes = (scores) => {
  const vals = Object.values(scores);
  return vals.length > 0 && vals.reduce((a, b) => a + b, 0) / vals.length >= PASS_MEAN && !vals.some((v) => v <= FAIL_SCORE);
};

/**
 * One transcript: the supervisor's scores against the grader's, both as
 * {itemId: score}. A grader score that's missing counts as disagreeing.
 */
export function compareOne(rubric, human, grader) {
  const items = rubric.items.map((it) => {
    const h = human[it.id];
    const g = grader?.[it.id] ?? null;
    return { id: it.id, human: h, grader: g, diff: g == null ? null : g - h };
  });
  const agrees = items.every((i) => i.diff != null && Math.abs(i.diff) <= WITHIN);
  return {
    items, agrees,
    humanPass: passes(human),
    graderPass: grader ? passes(Object.fromEntries(items.map((i) => [i.id, i.grader ?? 0]))) : null,
  };
}

/** Totals across transcripts: the headline rate and the numbers behind it. */
export function summarize(results) {
  const items = results.flatMap((r) => r.items);
  const scored = items.filter((i) => i.diff != null);
  const agreed = results.filter((r) => r.agrees).length;
  const rate = results.length ? agreed / results.length : 0;
  return {
    transcripts: results.length,
    agreed,
    rate,
    passed: results.length > 0 && rate >= TARGET,
    itemsWithin: scored.filter((i) => Math.abs(i.diff) <= WITHIN).length,
    itemsExact: scored.filter((i) => i.diff === 0).length,
    items: items.length,
    // Positive means the grader scores higher than the supervisor.
    bias: scored.length ? scored.reduce((a, i) => a + i.diff, 0) / scored.length : 0,
    passCallsMatch: results.filter((r) => r.graderPass === r.humanPass).length,
  };
}
