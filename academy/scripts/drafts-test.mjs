// Committed drafts (content/drafts/): the files themselves, and how they load.
//
// What must hold:
// - Every committed item passes the checks a drafting job applies (complete
//   for its type, framing guard, identifier screen), in the counts and shapes
//   the drafting prompts ask for.
// - BTTI paraphrases share no run of 8+ words with their slide. Checked here
//   against the local deck export (academy/source/, gitignored), so a
//   paraphrase is checked before it is committed, upload or no upload.
// - Loading makes drafts only. Interns see none of it.
// - Loading is idempotent, a rejected draft stays rejected across restarts,
//   and content that already exists (from a job or a person) is left alone.
// - An item that fails a check is dropped and counted, never stored.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, done } from "./_harness.mjs";

delete process.env.ANTHROPIC_API_KEY;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-drafts-"));
process.env.DB_PATH = path.join(dir, "d.sqlite");

const { getDb } = await import("../lib/db.js");
const { importCurriculum } = await import("../lib/curriculum.js");
const G = await import("../lib/generate.js");
const C = await import("../lib/content.js");
const D = await import("../lib/drafts.js");
const { SKILL_BY_MODULE } = await import("../lib/skills.js");
const { parse, BTTI } = await import("../lib/deck.js");
const { longestSharedRun, RUN_LIMIT } = await import("../lib/overlap.js");
const { storeSourceExport } = await import("../lib/sources.js");

const curriculum = JSON.parse(fs.readFileSync(path.join(root, "content", "curriculum", "curriculum.json"), "utf8"));
const draftsDir = path.join(root, D.DRAFTS_DIR);
const files = fs.readdirSync(draftsDir).filter((f) => f.endsWith(".json")).sort()
  .map((f) => ({ name: f, json: JSON.parse(fs.readFileSync(path.join(draftsDir, f), "utf8")) }));

// ---------------------------------------------------------------- the files

check("there are committed draft files", files.length > 0);
const deckFile = path.join(root, "source", "erp-clinician-training.txt");
const deck = fs.existsSync(deckFile) ? parse(fs.readFileSync(deckFile, "utf8")) : null;
if (!deck) console.log("  note: no local deck export in academy/source/, so the BTTI copy check is skipped here");
const slideText = (n) => {
  const s = deck[n - 1];
  return [...s.body, ...(s.notes.length ? ["Speaker notes:", ...s.notes] : [])].join("\n");
};
const strings = (v) => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);
const words = (s) => s.trim().split(/\s+/).length;

for (const { name, json: f } of files) {
  const m = curriculum.modules.find((x) => x.number === f.module);
  check(`${name}: names its module`, Boolean(m) && name === `module-${String(f.module).padStart(2, "0")}.json`);
  check(`${name}: has a version`, typeof f.version === "string" && f.version.length > 0);
  if (!m) continue;
  check(`${name}: no em or en dashes`, !/[–—]/.test(JSON.stringify(f)));
  const slides = m.chunks.map((c) => String(c.slide));

  // Chunk text: one per slide in the module, 90 to 180 words (the drafting
  // prompt's length), passing every check.
  check(`${name}: text for every chunk`, slides.every((s) => f.chunks?.[s]) && Object.keys(f.chunks).every((s) => slides.includes(s)));
  for (const [slide, c] of Object.entries(f.chunks || {})) {
    const n = words(c.body);
    check(`${name}: slide ${slide} is 90 to 180 words`, n >= 90 && n <= 180, `${n} words`);
    const reasons = G.checkItem("chunk", c);
    check(`${name}: slide ${slide} passes the checks`, !reasons.length, reasons.join(", "));
  }

  // BTTI: the paraphrase, and every other item in the module, kept clear of
  // the slide's wording.
  const btti = slides.filter((s) => BTTI[s]);
  if (deck) {
    for (const s of btti) {
      const src = slideText(Number(s));
      const chunkRun = Math.max(...strings(f.chunks[s]).map((x) => longestSharedRun(x, src)));
      check(`${name}: slide ${s} paraphrase doesn't copy the slide`, chunkRun < RUN_LIMIT, `${chunkRun} words in a row`);
      const rest = { ...f, chunks: undefined };
      const run = Math.max(0, ...strings(rest).map((x) => longestSharedRun(x, src)));
      check(`${name}: no item copies slide ${s}`, run < RUN_LIMIT, `${run} words in a row`);
    }
  }

  check(`${name}: one retrieval question per chunk`, slides.every((s) => f.retrieval?.[s]) && Object.keys(f.retrieval).length === slides.length);
  for (const [slide, q] of Object.entries(f.retrieval || {})) {
    const reasons = G.checkItem("retrieval_q", q);
    check(`${name}: retrieval for slide ${slide} passes`, !reasons.length, reasons.join(", "));
    check(`${name}: retrieval for slide ${slide} has 4 options`, q.options.length === 4);
  }

  const want = { pretest: 5, checkpoint: 10, explain_why: 3 };
  for (const [task, n] of Object.entries(want)) check(`${name}: ${n} ${task} items`, f[task]?.length === n);
  check(`${name}: scenarios only where the curriculum has them`, !f.scenario || G.SCENARIO_MODULES.includes(f.module));
  for (const task of ["pretest", "checkpoint", "explain_why", "scenario", "worked_example", "rubric", "vignette"]) {
    (f[task] || []).forEach((item, i) => {
      const reasons = G.checkItem(G.CONTENT_TYPE[task], item);
      check(`${name}: ${task} ${i + 1} passes`, !reasons.length, reasons.join(", "));
    });
  }
  for (const task of ["pretest", "checkpoint"]) {
    check(`${name}: ${task} items have 4 options`, (f[task] || []).every((q) => q.options.length === 4));
    const stems = (f[task] || []).map((q) => q.stem);
    check(`${name}: ${task} stems are distinct`, new Set(stems).size === stems.length);
  }
  // Correct answers spread across positions, so a reviewer reading the file
  // isn't nudged by a pattern. (Interns get shuffled options regardless.)
  const answers = ["pretest", "checkpoint"].flatMap((t) => (f[t] || []).map((q) => q.answer));
  check(`${name}: answers aren't all in one position`, new Set(answers).size >= 3);

  // Worked examples: each skill the module teaches, fully worked then two
  // fades, with blanks as the drafting prompt describes.
  const skills = G.WORKED_BY_MODULE[f.module] || [];
  check(`${name}: worked examples only for the module's skills`, (f.worked_example || []).every((w) => skills.includes(w.skill)));
  for (const skill of skills) {
    const set = (f.worked_example || []).filter((w) => w.skill === skill);
    check(`${name}: ${skill} has fades 0, 1 and 2`, set.map((w) => w.fade).join() === "0,1,2");
    const steps = set.map((w) => w.steps.length);
    check(`${name}: ${skill} examples have the same number of steps`, new Set(steps).size === 1);
    const [, one, two] = set;
    if (one) check(`${name}: ${skill} fade 1 blanks about half`, one.blanks.length >= 1 && one.blanks.length <= Math.ceil(one.steps.length / 2));
    if (two) check(`${name}: ${skill} fade 2 blanks every step but the first`, two.blanks.join() === two.steps.slice(1).map((_, i) => i + 1).join());
  }

  // Rehearsal material belongs to the module's skill.
  const skill = SKILL_BY_MODULE[f.module];
  check(`${name}: rubric only where the module has a rehearsal skill`, !f.rubric || Boolean(skill));
  check(`${name}: rubric is for the module's skill`, (f.rubric || []).every((r) => r.skill === skill));
  if (skill) {
    check(`${name}: one rubric`, f.rubric?.length === 1);
    const items = f.rubric?.[0]?.items || [];
    check(`${name}: rubric has 4 to 6 items`, items.length >= 4 && items.length <= 6);
    check(`${name}: three vignettes`, f.vignette?.length === 3);
    const v = f.vignette || [];
    check(`${name}: vignettes vary subtype and difficulty`, new Set(v.map((x) => x.subtype)).size === 3 && new Set(v.map((x) => x.difficulty)).size === 3);
    check(`${name}: a pediatric vignette describes the parent`, v.filter((x) => x.subtype === "pediatric").every((x) => x.profile.parent.trim()));
  }
}

// The module 3 rubric is the one the grader eval scores against, so the eval
// measures the rubric interns would actually be graded on.
const m3 = files.find((x) => x.json.module === 3)?.json;
if (m3) {
  const evalRubric = JSON.parse(fs.readFileSync(path.join(root, "eval", "rubrics", "symptom_mapping.json"), "utf8"));
  check("module 3 rubric matches the grader eval's symptom mapping rubric", JSON.stringify(m3.rubric[0]) === JSON.stringify(evalRubric));
}

// ---------------------------------------------------------------- loading

const d = getDb();
const lukas = Number(d.prepare("INSERT INTO users (email) VALUES ('lukas@azimuthocd.com')").run().lastInsertRowid);
importCurriculum(curriculum);

const rows = (where = "1", ...args) => d.prepare(`SELECT c.*, m.number AS module FROM content c LEFT JOIN modules m ON m.id = c.module_id WHERE ${where}`).all(...args);
const imported = () => rows("c.generated_by LIKE 'drafts:%'");

// A job's worth of drafts already in module 2's pretest, from before the
// files existed. The import must leave that task alone.
const m2 = d.prepare("SELECT id FROM modules WHERE number = 2").get().id;
C.insertDraft({ type: "pretest_q", moduleNumber: 2, payload: files.find((x) => x.json.module === 2).json.pretest[0], generatedBy: "human" });
// Same for one of module 3's worked example skills: that skill is skipped,
// the other still loads.
const m3file = files.find((x) => x.json.module === 3).json;
C.insertDraft({ type: "worked_example", moduleNumber: 3, payload: m3file.worked_example.find((w) => w.skill === "functional_analysis"), generatedBy: "human" });

const first = D.importCommittedDrafts(root);
check("every file loads", first.length === files.length);
const all = imported();
check("everything loaded is a draft", all.length > 0 && all.every((r) => r.status === "draft"));
check("interns see none of it", C.approvedContent().length === 0);

for (const { json: f } of files) {
  const m = curriculum.modules.find((x) => x.number === f.module);
  const chunkRows = rows("c.type = 'chunk' AND m.number = ?", f.module);
  check(`module ${f.module}: every chunk has its text`, chunkRows.every((r) => JSON.parse(r.payload_json).body));
  check(`module ${f.module}: chunk text is tagged with the file version`, chunkRows.every((r) => r.generated_by === `drafts:${f.version}`));
  check(`module ${f.module}: chunks keep their slide lines and citations`, chunkRows.every((r) => {
    const p = JSON.parse(r.payload_json);
    const c = m.chunks.find((x) => String(x.slide) === r.slide_refs);
    return c && JSON.stringify(p.lines) === JSON.stringify(c.lines) && r.citation === c.citation;
  }));
  const q = rows("c.type = 'retrieval_q' AND m.number = ?", f.module);
  check(`module ${f.module}: retrieval questions sit on their chunks`, q.length === m.chunks.length && q.every((r) => {
    const chunk = chunkRows.find((c) => c.id === r.chunk_id);
    return chunk && r.slide_refs === chunk.slide_refs && r.citation === chunk.citation && r.btti_derived === chunk.btti_derived;
  }));
  const check3 = rows("c.type = 'checkpoint_q' AND m.number = ?", f.module);
  check(`module ${f.module}: ten checkpoint questions`, check3.length === 10);
  const bttiChunks = chunkRows.filter((r) => r.btti_derived);
  check(`module ${f.module}: module items carry the BTTI flag when the module draws on BTTI`, check3.every((r) => Boolean(r.btti_derived) === bttiChunks.length > 0));
  check(`module ${f.module}: module items cite the BTTI source`, check3.every((r) => bttiChunks.every((b) => r.citation.includes(b.citation))));
}
check("module 2's existing pretest was left alone", rows("c.type = 'pretest_q' AND c.module_id = ?", m2).length === 1);
check("the skip is logged", first.find((r) => r.module === 2).log.find((e) => e.task === "pretest").skipped[0]?.includes("already has 1"));
const worked3 = rows("c.type = 'worked_example' AND m.number = 3 AND c.generated_by LIKE 'drafts:%'");
check("a worked example skill that already has examples is skipped", worked3.length === 3 && worked3.every((r) => JSON.parse(r.payload_json).skill === "formulation"));
check("module 3 rubric and vignettes loaded", rows("c.type = 'rubric' AND m.number = 3").length === 1 && rows("c.type = 'vignette' AND m.number = 3").length === 3);

// Everything that came in can be approved: complete, clean, cited.
const blocked = all.filter((r) => C.approvalBlockers(r).length);
check("every loaded draft could be approved", blocked.length === 0, blocked.map((r) => `${r.type} ${r.id}: ${C.approvalBlockers(r).join("; ")}`).join("\n       "));

// Idempotent across restarts.
const count = imported().length;
const again = D.importCommittedDrafts(root);
check("a second boot adds nothing", imported().length === count && again.every((r) => r.made === 0));

// A rejected draft stays rejected: the next boot doesn't bring it back.
const target = rows("c.type = 'checkpoint_q' AND m.number = 1")[0];
C.reject(target.id, lukas, "Too easy, ask it a different way.");
const pretests = rows("c.type = 'pretest_q' AND m.number = 1");
for (const p of pretests) C.reject(p.id, lukas, "Redo the whole set.");
D.importCommittedDrafts(root);
check("rejecting one item doesn't bring the set back", rows("c.type = 'checkpoint_q' AND m.number = 1 AND c.status = 'draft'").length === 9);
const q1 = rows("c.type = 'retrieval_q' AND m.number = 1")[0];
C.reject(q1.id, lukas, "Ask about something else.");
D.importCommittedDrafts(root);
check("a rejected retrieval question doesn't come back", rows("c.type = 'retrieval_q' AND c.chunk_id = ? AND c.status = 'draft'", q1.chunk_id).length === 0);
check("rejecting a whole set doesn't bring it back", rows("c.type = 'pretest_q' AND m.number = 1 AND c.status = 'draft'").length === 0);

// An approved chunk is never overwritten by a later version of the file.
const chunk = rows("c.type = 'chunk' AND m.number = 1")[0];
C.approve(chunk.id, lukas);
const f1 = structuredClone(files.find((x) => x.json.module === 1).json);
f1.version = "test-v2";
f1.chunks[chunk.slide_refs].body = `${f1.chunks[chunk.slide_refs].body} A changed sentence.`;
D.importModuleDrafts(f1);
check("an approved chunk isn't changed by a new file version", JSON.parse(rows("c.id = ?", chunk.id)[0].payload_json).body === files.find((x) => x.json.module === 1).json.chunks[chunk.slide_refs].body);
const v2 = rows("c.generated_by = 'drafts:test-v2'");
check("a new version refills what was rejected and nothing else", v2.length === 6 && v2.filter((r) => r.type === "pretest_q").length === 5 &&
  v2.filter((r) => r.type === "retrieval_q" && r.chunk_id === q1.chunk_id).length === 1 && v2.every((r) => r.module === 1 && r.status === "draft"));

// Checks drop bad items, counted, never stored. Module 7 has no committed
// file yet, so it stands in.
const m7chunks = curriculum.modules.find((x) => x.number === 7).chunks.map((c) => String(c.slide));
const goodQ = files[0].json.pretest[0];
const bad = {
  module: 7, version: "test-bad",
  chunks: {
    [m7chunks[0]]: { title: "Hierarchy", body: "Stay with it until your anxiety drops, then move up the hierarchy." },
    [m7chunks[1]]: { title: "Building the list", body: "The hierarchy lists feared situations so exposures can be chosen with the client." },
    [m7chunks[2]]: { title: "Reviewed already", body: "Text for a chunk a reviewer already turned down." },
  },
  pretest: [
    goodQ,
    { ...goodQ, stem: "A different stem with no rationale.", rationale: "" },
    { ...goodQ, stem: "The client gave their number, 555-867-5309, at intake. What next?" },
  ],
};
// A reviewer turned down module 7's third chunk while it was still empty.
const turnedDown = rows("c.type = 'chunk' AND m.number = 7 AND c.slide_refs = ?", m7chunks[2])[0];
C.reject(turnedDown.id, lukas, "Not needed.");
const badLog = D.importModuleDrafts(bad);
const chunkLog = badLog.log.find((e) => e.task === "chunk_text");
check("a chunk that fails the framing guard is dropped", chunkLog.made === 1 && chunkLog.dropped === 1 && chunkLog.reasons.framing === 1);
check("a rejected chunk isn't filled", JSON.parse(rows("c.id = ?", turnedDown.id)[0].payload_json).body === undefined && rows("c.id = ?", turnedDown.id)[0].status === "rejected");
const pretestLog = badLog.log.find((e) => e.task === "pretest");
check("incomplete and identifying items are dropped, the clean one kept", pretestLog.made === 1 && pretestLog.dropped === 2);
check("the drops name the checks", Boolean(pretestLog.reasons.rationale) && Boolean(pretestLog.reasons.identifier), JSON.stringify(pretestLog.reasons));
check("the rejected chunk is skipped with a reason", chunkLog.skipped.some((x) => x.startsWith(`slide ${m7chunks[2]}:`)));
const stored = rows("c.generated_by = 'drafts:test-bad'");
check("only the clean items were stored", stored.length === 2 && stored.every((r) => !/555|until your anxiety/.test(r.payload_json)));

// When no chunk ends up with text, nothing else in the file loads: questions
// would have no text to sit on or cite. Module 10 has one chunk.
const m10slide = String(curriculum.modules.find((x) => x.number === 10).chunks[0].slide);
const noText = D.importModuleDrafts({
  module: 10, version: "test-notext",
  chunks: { [m10slide]: { title: "Relapse", body: "Practice until the fear goes down and stays down for good." } },
  retrieval: { [m10slide]: goodQ },
  pretest: [goodQ],
});
check("retrieval waits for its chunk's text", noText.log.find((e) => e.task === "retrieval").skipped[0]?.includes("no text yet"));
check("module items wait for chunk text", noText.log.find((e) => e.task === "pretest").skipped[0] === "no chunk has text yet");
check("nothing stored without chunk text", rows("c.generated_by = 'drafts:test-notext'").length === 0);

// With the deck export on the server, a BTTI paraphrase that copies its slide
// is dropped at load time too, the same as a drafting job's. Module 5 has BTTI
// slides and no committed file yet.
if (deck) {
  storeSourceExport(fs.readFileSync(deckFile, "utf8"), lukas);
  const m5 = curriculum.modules.find((x) => x.number === 5);
  const bttiChunk = m5.chunks.find((c) => c.btti_derived);
  const copied = { module: 5, version: "test-copy", chunks: { [String(bttiChunk.slide)]: { title: "Copied", body: slideText(bttiChunk.slide) } } };
  const log = D.importModuleDrafts(copied).log.find((e) => e.task === "chunk_text");
  check("a BTTI paraphrase that copies the slide is dropped", log.dropped === 1 && log.reasons.verbatim === 1);
}

// The in-app drafting afterwards finds nothing to do for a loaded module.
const before = rows("c.status IN ('draft','approved')").length;
G.createJob({ moduleNumber: 3, tasks: G.tasksFor(3), userId: lukas });
await G.kick();
check("in-app drafting doesn't double a loaded module", rows("c.status IN ('draft','approved')").length === before);

done("committed drafts");
