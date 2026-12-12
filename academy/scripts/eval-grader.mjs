// The grader eval. Runs the rehearsal grader (lib/rehearsal.js
// gradeTranscript, the same function interns are graded by) over the 20
// committed transcripts in eval/ and compares it with a supervisor's blind
// scores from eval/scores/<scorer>.json.
//
// THIS SPENDS MONEY. It makes one or two Sonnet calls per transcript per run,
// so it is not part of `npm test` and the pre-push gate (which strips the key)
// never runs it. Run it by hand with a key from the Academy's own workspace:
//
//   ANTHROPIC_API_KEY=... node scripts/eval-grader.mjs
//   ... --scorer lukas          whose scores to compare against (default lukas)
//   ... --model claude-haiku-5-5   try another model for the grade job
//   ... --runs 3                repeat to see how stable the grader is
//   ... --only 02,15            a subset, while iterating on the prompt
//   ... --mock                  no key, offline mock grader (tests the harness)
//
// Exits 0 when the grader agrees on at least TARGET of transcripts (lib/eval.js
// defines agreeing), 1 when it doesn't, 2 when it can't run.
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const flag = (name) => args.includes(`--${name}`);

const root = path.resolve(opt("root", process.cwd()));
const scorer = opt("scorer", "lukas");
const runs = Math.max(1, Number(opt("runs", 1)) || 1);
const only = opt("only", "") ? new Set(opt("only").split(",").map((s) => s.trim())) : null;
const mock = flag("mock");

if (!mock && !process.env.ANTHROPIC_API_KEY) {
  console.error("No ANTHROPIC_API_KEY. This eval makes paid calls; set the Academy key, or pass --mock to test the harness offline.");
  process.exit(2);
}
if (mock) delete process.env.ANTHROPIC_API_KEY;
// lib/models.js reads this at import, so it has to be set first.
if (opt("model")) process.env.GRADER_MODEL = opt("model");

const { loadEvalSet, loadScores, scoreProblems, compareOne, summarize, WITHIN, TARGET } = await import("../lib/eval.js");
const { gradeTranscript } = await import("../lib/rehearsal.js");
const { GRADER_MODEL } = await import("../lib/models.js");

const set = loadEvalSet(root);
const human = loadScores(root)[scorer];
if (!human) {
  console.error(`No scores from "${scorer}" in eval/scores/. Score the set at /review/eval, download, and commit the file.`);
  process.exit(2);
}
const problems = scoreProblems(human, set);
if (problems.length) {
  console.error(`${scorer}'s scores aren't complete:\n  ${problems.join("\n  ")}`);
  process.exit(2);
}
const cases = set.transcripts.filter((t) => !only || only.has(t.id));
if (!cases.length) {
  console.error("No transcripts to grade.");
  process.exit(2);
}

console.log(`Grading ${cases.length} transcript(s) x ${runs} run(s) with ${mock ? "the offline mock" : GRADER_MODEL}, against ${scorer}.\n`);

async function gradeCase(t, run) {
  try {
    const { result, model } = await gradeTranscript({
      rubric: { payload: t.rubric }, vignette: { payload: t.vignette }, skill: t.skill, turns: t.turns,
    });
    const grader = Object.fromEntries(result.scores.filter(Boolean).map((s) => [s.id, s.score]));
    return { id: t.id, skill: t.skill, run, model, ...compareOne(t.rubric, human.scores[t.id], grader), problems: result.problems, rationale: result.scores.filter(Boolean).map((s) => ({ id: s.id, rationale: s.rationale })) };
  } catch (e) {
    // A failed call counts as disagreeing. Grading that fails on a case is
    // itself something the eval should show.
    return { id: t.id, skill: t.skill, run, error: e?.message || String(e), ...compareOne(t.rubric, human.scores[t.id], null), problems: [] };
  }
}

// A few at a time: quick, and well under rate limits.
const jobs = [];
for (let run = 1; run <= runs; run++) for (const t of cases) jobs.push([t, run]);
const results = new Array(jobs.length);
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  while (next < jobs.length) {
    const i = next++;
    results[i] = await gradeCase(...jobs[i]);
  }
}));

const fmt = (o, items) => items.map((it) => o[it] ?? "-").join(" ");
for (const r of results) {
  const items = r.items.map((i) => i.id);
  const h = Object.fromEntries(r.items.map((i) => [i.id, i.human]));
  const g = Object.fromEntries(r.items.map((i) => [i.id, i.grader]));
  const mark = r.agrees ? "ok  " : "MISS";
  const passCall = r.graderPass === r.humanPass ? "" : `  pass call differs (${scorer} ${r.humanPass ? "pass" : "fail"}, grader ${r.graderPass ? "pass" : "fail"})`;
  console.log(`${mark} ${r.id}${runs > 1 ? `#${r.run}` : ""} ${r.skill.padEnd(22)} ${scorer} ${fmt(h, items)} | grader ${fmt(g, items)}${passCall}${r.error ? `  error: ${r.error}` : ""}`);
  if (!r.agrees && human.notes?.[r.id]) console.log(`       ${scorer}'s note: ${human.notes[r.id]}`);
}

const s = summarize(results);
console.log(`
Agreement: ${s.agreed} of ${s.transcripts} (${Math.round(s.rate * 100)}%) with every item within ${WITHIN}. Target ${Math.round(TARGET * 100)}%.
Items within ${WITHIN}: ${s.itemsWithin} of ${s.items}. Exact: ${s.itemsExact}.
Bias: ${s.bias >= 0 ? "+" : ""}${s.bias.toFixed(2)} (positive means the grader scores higher than ${scorer}).
Pass/fail calls that match: ${s.passCallsMatch} of ${s.transcripts}.
${s.passed ? "PASS" : "FAIL"}`);

if (!mock) {
  // Rationales and all, for reading the misses. Gitignored: it's a run log,
  // not a fixture.
  const dir = path.join(root, "eval", "results");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${GRADER_MODEL}.json`);
  fs.writeFileSync(file, JSON.stringify({ scorer, model: GRADER_MODEL, runs, summary: s, results }, null, 2));
  console.log(`\nFull results: ${path.relative(process.cwd(), file)}`);
}
process.exit(s.passed ? 0 : 1);
