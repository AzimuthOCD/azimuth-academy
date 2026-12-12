// The grader eval's fixtures and harness, offline. The eval itself
// (scripts/eval-grader.mjs) makes paid calls and runs by hand; this suite
// makes sure that when it runs, the set is sound and the arithmetic is right.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { check, done } from "./_harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.join(here, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "academy-eval-"));
process.env.DB_PATH = path.join(tmp, "eval.sqlite");
delete process.env.ANTHROPIC_API_KEY;

const E = await import("../lib/eval.js");
const { validatePayload } = await import("../lib/content.js");
const { screenText } = await import("../lib/phi-screen.js");
const { checkFramingDeep } = await import("../lib/habituation-guard.js");
const { REHEARSAL_SKILLS } = await import("../lib/skills.js");
const { gradeTranscript, MIN_INTERN_TURNS } = await import("../lib/rehearsal.js");

// ---------------------------------------------------------------- the set

const set = E.loadEvalSet(appRoot);
check("20 transcripts, as the spec asks", set.transcripts.length === 20, set.transcripts.length);
check("ids are unique", new Set(set.transcripts.map((t) => t.id)).size === set.transcripts.length);
for (const skill of REHEARSAL_SKILLS) {
  check(`rubric for ${skill}`, Boolean(set.rubrics[skill]));
  check(`at least 2 transcripts practice ${skill}`, set.transcripts.filter((t) => t.skill === skill).length >= 2);
}
for (const [skill, r] of Object.entries(set.rubrics)) {
  const errs = validatePayload("rubric", r);
  check(`rubric ${skill} is a complete rubric payload`, !errs.length, errs.join("; "));
  // Rubrics and vignettes are written as teaching material, so they're held
  // to the framing rule. Intern turns aren't: some teach habituation on
  // purpose, for the grader to catch (see the top of lib/eval.js).
  const g = checkFramingDeep(r);
  check(`rubric ${skill} passes the framing guard`, g.ok, g.hits.map((h) => h.sentence).join(" | "));
}

const strings = (v) => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);
for (const t of set.transcripts) {
  check(`${t.id}: file name starts with its id`, t.file.startsWith(`${t.id}-`));
  check(`${t.id}: has a rubric`, Boolean(t.rubric));
  const errs = validatePayload("vignette", t.vignette);
  check(`${t.id}: vignette is a complete vignette payload`, !errs.length, errs.join("; "));
  const g = checkFramingDeep(t.vignette);
  check(`${t.id}: vignette passes the framing guard`, g.ok, g.hits.map((h) => h.sentence).join(" | "));
  check(`${t.id}: roles are intern and client only`, t.turns.every((x) => x.role === "intern" || x.role === "client"));
  check(`${t.id}: the intern speaks first, as in the app`, t.turns[0]?.role === "intern");
  check(`${t.id}: long enough to grade`, t.turns.filter((x) => x.role === "intern").length >= MIN_INTERN_TURNS);
  // Hard rule 1. lib/llm.js would refuse the grading call anyway; this
  // catches it here, by turn, instead of at the end of a paid run.
  const bad = t.turns.map((x, i) => [i, screenText(x.body)]).filter(([, r]) => !r.ok);
  check(`${t.id}: every turn passes the identifier screen`, !bad.length, bad.map(([i, r]) => `turn ${i + 1}: ${r.hits.map((h) => h.id)}`).join("; "));
  check(`${t.id}: no em dashes`, !strings(t).some((s) => s.includes("—")));
}
check("no em dashes in rubrics", !strings(set.rubrics).some((s) => s.includes("—")));

// The whole set goes through the real grading path (mock model), which
// screens the transcript exactly as a paid run would.
let graded = 0;
for (const t of set.transcripts) {
  try {
    const { result } = await gradeTranscript({ rubric: { payload: t.rubric }, vignette: { payload: t.vignette }, skill: t.skill, turns: t.turns });
    if (result.scores.every(Boolean)) graded++;
  } catch (e) {
    check(`${t.id}: grades offline`, false, e.message);
  }
}
check("every transcript grades through gradeTranscript", graded === set.transcripts.length, graded);

// A committed score file has to be complete, so a half-scored export can't
// be mistaken for the baseline.
for (const [who, file] of Object.entries(E.loadScores(appRoot))) {
  const p = E.scoreProblems(file, set);
  check(`eval/scores/${who}.json is complete`, !p.length, p.slice(0, 5).join("; "));
}

// ---------------------------------------------------------------- arithmetic

const rubric = { items: [{ id: "a" }, { id: "b" }, { id: "c" }] };
let c = E.compareOne(rubric, { a: 3, b: 2, c: 4 }, { a: 4, b: 1, c: 3 });
check("one point off on every item still agrees", c.agrees);
c = E.compareOne(rubric, { a: 3, b: 2, c: 4 }, { a: 3, b: 2, c: 2 });
check("two points off on one item disagrees", !c.agrees);
check("diff is grader minus human", c.items[2].diff === -2);
c = E.compareOne(rubric, { a: 3, b: 3, c: 3 }, { a: 3, b: 3 });
check("a missing grader item disagrees", !c.agrees && c.items[2].grader === null);
c = E.compareOne(rubric, { a: 3, b: 3, c: 3 }, null);
check("a failed grading call disagrees", !c.agrees && c.graderPass === null);

check("pass rule: mean 3, nothing at 1", E.passes({ a: 3, b: 3, c: 3 }));
check("pass rule: mean 3 with an item at 1 fails", !E.passes({ a: 4, b: 4, c: 1 }));
check("pass rule: mean under 3 fails", !E.passes({ a: 3, b: 3, c: 2 }));
c = E.compareOne(rubric, { a: 3, b: 3, c: 2 }, { a: 3, b: 3, c: 3 });
check("pass calls are compared", c.humanPass === false && c.graderPass === true && c.agrees);

const mk = (n, agree) => Array.from({ length: n }, () => ({ agrees: agree, humanPass: true, graderPass: true, items: [{ diff: agree ? 0 : 2 }] }));
let s = E.summarize([...mk(16, true), ...mk(4, false)]);
check("16 of 20 is exactly the 80% target and passes", s.passed && s.rate === 0.8, s.rate);
s = E.summarize([...mk(15, true), ...mk(5, false)]);
check("15 of 20 fails", !s.passed);
check("bias is the mean signed difference", s.bias === 0.5, s.bias);
check("an empty run doesn't pass", !E.summarize([]).passed);

const tiny = { transcripts: [{ id: "01", rubric: { items: [{ id: "a" }, { id: "b" }] } }, { id: "02", rubric: { items: [{ id: "a" }] } }] };
let p = E.scoreProblems({ scores: { "01": { a: 3, b: 5 } } }, tiny);
check("scoreProblems: out of range and missing transcript", p.length === 2 && p.some((x) => x.includes("01: b")) && p.some((x) => x.includes("02: not scored")), p);
check("scoreProblems: complete file is clean", !E.scoreProblems({ scores: { "01": { a: 1, b: 4 }, "02": { a: 2 } } }, tiny).length);

// ---------------------------------------------------------------- the runner

// A scratch copy of the set with made-up scores, run with --mock.
const evalCopy = path.join(tmp, "root");
fs.cpSync(path.join(appRoot, "eval"), path.join(evalCopy, "eval"), { recursive: true });
fs.rmSync(path.join(evalCopy, "eval", "scores"), { recursive: true, force: true });
fs.mkdirSync(path.join(evalCopy, "eval", "scores"));
const writeScores = (who, fn) => fs.writeFileSync(path.join(evalCopy, "eval", "scores", `${who}.json`), JSON.stringify({
  scorer: who, scores: Object.fromEntries(set.transcripts.map((t) => [t.id, Object.fromEntries(t.rubric.items.map((it) => [it.id, fn(t, it)]))])),
  notes: { "01": "a note shown next to a miss" },
}));
// The mock grader gives 3 everywhere except a 1 on new learning items when
// the intern reassured, so a scorer of all 3s agrees nearly everywhere and
// a scorer of all 1s agrees almost nowhere.
writeScores("agree", () => 3);
writeScores("disagree", () => 1);
const env = { ...process.env, NODE_NO_WARNINGS: "1", DB_PATH: path.join(tmp, "runner.sqlite") };
delete env.ANTHROPIC_API_KEY;
const run = (...a) => spawnSync(process.execPath, [path.join(here, "eval-grader.mjs"), "--root", evalCopy, ...a], { env, encoding: "utf8" });

let r = run("--scorer", "agree");
check("runner refuses without a key unless --mock", r.status === 2 && /paid calls/.test(r.stderr), r.stderr);
r = run("--mock", "--scorer", "agree");
check("runner: an agreeing scorer passes", r.status === 0 && /PASS/.test(r.stdout), r.stdout + r.stderr);
check("runner: reports agreement and pass calls", /Agreement: \d+ of 20/.test(r.stdout) && /Pass\/fail calls that match/.test(r.stdout));
r = run("--mock", "--scorer", "disagree");
check("runner: a disagreeing scorer fails with exit 1", r.status === 1 && /FAIL/.test(r.stdout), r.stdout + r.stderr);
check("runner: shows the scorer's note on a miss", /a note shown next to a miss/.test(r.stdout));
r = run("--mock", "--scorer", "nobody");
check("runner: missing scores exit 2", r.status === 2 && /No scores/.test(r.stderr));
r = run("--mock", "--scorer", "agree", "--only", "02,15", "--runs", "2");
check("runner: --only and --runs", r.status !== 2 && /Agreement: \d+ of 4/.test(r.stdout), r.stdout + r.stderr);
fs.writeFileSync(path.join(evalCopy, "eval", "scores", "half.json"), JSON.stringify({ scores: { "01": { prediction_setup: 3 } } }));
r = run("--mock", "--scorer", "half");
check("runner: incomplete scores exit 2", r.status === 2 && /aren't complete/.test(r.stderr));
check("runner: --mock writes no results file", !fs.existsSync(path.join(evalCopy, "eval", "results")));

fs.rmSync(tmp, { recursive: true, force: true });
done("grader eval");
