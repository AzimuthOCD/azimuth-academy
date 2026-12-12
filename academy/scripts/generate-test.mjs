// Generators (PR 4b), run end to end in mock mode (no API key, no spend).
//
// What must hold:
// - Every generated item is a draft. Interns see none of it.
// - Items that fail validation, the framing guard, the identifier screen or
//   the BTTI copy check are dropped and counted, never stored.
// - BTTI chunks are skipped until the deck export is uploaded, and a
//   paraphrase that copies 8+ words of its slide is dropped.
// - Running the same request twice doesn't duplicate the queue.
// - A job left running by a dead process is marked interrupted at boot.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, done } from "./_harness.mjs";

delete process.env.ANTHROPIC_API_KEY;
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-generate-"));
process.env.DB_PATH = path.join(dir, "g.sqlite");

const { getDb } = await import("../lib/db.js");
const { importCurriculum } = await import("../lib/curriculum.js");
const G = await import("../lib/generate.js");
const C = await import("../lib/content.js");
const { longestSharedRun, copiesSource, RUN_LIMIT } = await import("../lib/overlap.js");
const { storeSourceExport, sourceStatus } = await import("../lib/sources.js");
const { FOOTER, BTTI } = await import("../lib/deck.js");

const d = getDb();
const lukas = Number(d.prepare("INSERT INTO users (email) VALUES ('lukas@azimuthocd.com')").run().lastInsertRowid);
importCurriculum(JSON.parse(fs.readFileSync(path.join(here, "..", "content", "curriculum", "curriculum.json"), "utf8")));

const count = (type, module) => d.prepare(`SELECT COUNT(*) AS n FROM content c JOIN modules m ON m.id = c.module_id
  WHERE c.type = ? AND m.number = ? AND c.status IN ('draft','approved')`).get(type, module).n;
const lastJob = () => G.jobsFor(null, 1)[0];

// ---------------------------------------------------------------- overlap

check("shared run counts words, ignoring case and punctuation", longestSharedRun("The client learns, slowly, that", "the CLIENT learns slowly that it") === 5);
check("no overlap is 0", longestSharedRun("alpha beta", "gamma delta") === 0);
check("copiesSource walks nested payloads", copiesSource({ steps: [{ text: "one two three four five six seven eight nine" }] }, "x one two three four five six seven eight nine y") === 9);
check("the limit is 8 words", RUN_LIMIT === 8);

// ---------------------------------------------------------------- task menu

check("module 4 offers worked examples", G.tasksFor(4).includes("worked_example"));
check("module 1 offers neither worked examples nor scenarios", !G.tasksFor(1).includes("worked_example") && !G.tasksFor(1).includes("scenario"));
check("module 9 offers scenarios", G.tasksFor(9).includes("scenario"));
check("an empty request is refused", (() => { try { G.createJob({ moduleNumber: 4, tasks: [], userId: lukas }); return false; } catch { return true; } })());
check("a task the module doesn't offer is ignored", (() => { try { G.createJob({ moduleNumber: 1, tasks: ["scenario"], userId: lukas }); return false; } catch { return true; } })());

// ---------------------------------------------------------------- full run, module 4

G.createJob({ moduleNumber: 4, tasks: G.tasksFor(4), userId: lukas });
await G.kick();
let job = lastJob();
check("module 4 job finishes", job.status === "done", job.error);
const chunks4 = d.prepare("SELECT payload_json FROM content c JOIN modules m ON m.id = c.module_id WHERE m.number = 4 AND c.type = 'chunk'").all();
check("every module 4 chunk now has body text", chunks4.length > 0 && chunks4.every((r) => JSON.parse(r.payload_json).body));
check("one retrieval question per chunk", count("retrieval_q", 4) === chunks4.length);
check("five pretest questions", count("pretest_q", 4) === 5);
check("ten checkpoint questions", count("checkpoint_q", 4) === 10);
check("three explain-why prompts", count("explain_why", 4) === 3);
check("three worked examples (full, faded, mostly faded)", count("worked_example", 4) === 3);
check("every generated row is a draft", d.prepare("SELECT COUNT(*) AS n FROM content WHERE status != 'draft'").get().n === 0);
check("interns see none of it", C.approvedContent().length === 0);
check("generated rows record the model and prompt", d.prepare("SELECT generated_by FROM content WHERE type = 'checkpoint_q' LIMIT 1").get().generated_by.startsWith("mock:checkpoint:"));
check("retrieval questions point at their chunk", d.prepare("SELECT COUNT(*) AS n FROM content WHERE type = 'retrieval_q' AND chunk_id IS NULL").get().n === 0);
check("generated questions pass approval checks", C.approvalBlockers(d.prepare("SELECT * FROM content WHERE type = 'checkpoint_q' LIMIT 1").get()).length === 0);
check("the job log counts what was made", job.log.find((e) => e.task === "checkpoint").made === 10);
check("generation is audited", d.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action IN ('generation_requested','generation_finished')").get().n === 2);

G.createJob({ moduleNumber: 4, tasks: G.tasksFor(4), userId: lukas });
await G.kick();
job = lastJob();
check("a second identical run makes nothing new", job.status === "done" && job.log.every((e) => e.made === 0));
check("and says why the module-level sets were skipped", job.log.find((e) => e.task === "checkpoint").skipped.some((s) => s.includes("already has 10")));
check("counts are unchanged after the rerun", count("checkpoint_q", 4) === 10 && count("retrieval_q", 4) === chunks4.length);

// ---------------------------------------------------------------- questions need text first

G.createJob({ moduleNumber: 2, tasks: ["checkpoint"], userId: lukas });
await G.kick();
job = lastJob();
check("questions are skipped when no chunk has text", job.log[0].made === 0 && job.log[0].skipped[0].includes("chunk text first"));

// ---------------------------------------------------------------- BTTI

G.createJob({ moduleNumber: 1, tasks: ["chunk_text"], userId: lukas });
await G.kick();
job = lastJob();
const btti1 = d.prepare("SELECT * FROM content WHERE type = 'chunk' AND btti_derived = 1 AND slide_refs = '8'").get();
check("BTTI chunk is skipped before the export is uploaded", job.log[0].skipped.some((s) => s.startsWith("slide 8")));
check("and still has no body", !JSON.parse(btti1.payload_json).body);
check("non-BTTI chunks in the module were filled", d.prepare("SELECT COUNT(*) AS n FROM content c JOIN modules m ON m.id = c.module_id WHERE m.number = 1 AND c.btti_derived = 0 AND json_extract(c.payload_json, '$.body') IS NOT NULL").get().n > 0);

check("an upload that isn't the deck is refused", (() => { try { storeSourceExport("hello", lukas); return false; } catch (e) { return e.message.includes("text export"); } })());

// A synthetic 50-slide export in the deck's format. Slide 8's text is the
// mock paraphrase itself, so the copy check must drop it; slide 19's is
// unrelated, so its paraphrase must pass.
const mockBody = "Exposure gives the client a chance to learn that the feared outcome does not follow when the ritual is held back.";
const exportText = Array.from({ length: 50 }, (_, i) => {
  const n = i + 1;
  const body = n === 8 ? mockBody : `Slide ${n} teaching line about something else entirely.`;
  return [body, FOOTER, String(n), `Speaker note for slide ${n}.`, String(n)].join("\n");
}).join("\n\n");
const up = storeSourceExport(exportText, lukas);
check("upload keeps only the 15 BTTI slides", up.stored === 15 && d.prepare("SELECT COUNT(*) AS n FROM source_slides").get().n === Object.keys(BTTI).length);
check("non-BTTI slides are not stored", !d.prepare("SELECT 1 FROM source_slides WHERE slide = 25").get());
check("status reports the upload", sourceStatus().slides === 15);
check("a different export than the curriculum's is flagged", up.matchesCurriculum === false);

G.createJob({ moduleNumber: 1, tasks: ["chunk_text"], userId: lukas });
await G.kick();
job = lastJob();
check("a paraphrase that copies the slide is dropped as verbatim", (job.log[0].reasons.verbatim || 0) >= 1);
check("so slide 8 still has no body", !JSON.parse(d.prepare("SELECT payload_json FROM content WHERE id = ?").get(btti1.id).payload_json).body);
G.createJob({ moduleNumber: 3, tasks: ["chunk_text"], userId: lukas });
await G.kick();
const btti19 = d.prepare("SELECT * FROM content WHERE type = 'chunk' AND slide_refs = '19'").get();
const p19 = JSON.parse(btti19.payload_json);
check("an original paraphrase of a BTTI slide is stored", Boolean(p19.body));
check("it keeps its citation", btti19.citation.includes("IOCDF"));
check("and its BTTI flag", btti19.btti_derived === 1);
check("the stored paraphrase doesn't copy its slide", copiesSource({ body: p19.body }, d.prepare("SELECT text FROM source_slides WHERE slide = 19").get().text) < RUN_LIMIT);

// ---------------------------------------------------------------- item checks

const goodChunk = { title: "Why ritual prevention matters", body: "Holding back the ritual lets the client test the feared outcome and learn something new about it." };
check("a clean generated chunk passes checkItem", G.checkItem("chunk", goodChunk).length === 0);
check("a generated chunk that teaches habituation is dropped", G.checkItem("chunk", { ...goodChunk, body: "Stay in the exposure until the anxiety comes down, which is how the client gets better." }).some((r) => r.startsWith("framing:")));
check("a generated chunk with an identifier is dropped", G.checkItem("chunk", { ...goodChunk, body: `${goodChunk.body} Call 555-867-5309 to book.` }).some((r) => r.startsWith("identifier:")));

// ---------------------------------------------------------------- non-drafts

const m10 = d.prepare("SELECT c.* FROM content c JOIN modules m ON m.id = c.module_id WHERE m.number = 10 AND c.type = 'chunk'").get();
C.reject(m10.id, lukas, "Testing that rejected chunks stay rejected.");
G.createJob({ moduleNumber: 10, tasks: ["chunk_text"], userId: lukas });
await G.kick();
check("the generator skips it without trying", lastJob().status === "done" && Object.keys(lastJob().log[0].reasons).length === 0 && lastJob().log[0].dropped === 0);
check("a rejected chunk is not refilled by the generator", !JSON.parse(d.prepare("SELECT payload_json FROM content WHERE id = ?").get(m10.id).payload_json).body);
check("fillDraft refuses a row that isn't a draft", (() => { try { C.fillDraft(m10.id, { ...JSON.parse(m10.payload_json), body: goodChunk.body }, "test"); return false; } catch (e) { return e.message.includes("Only drafts"); } })());

// ---------------------------------------------------------------- restart

d.prepare("INSERT INTO generation_jobs (module_id, tasks_json, status) VALUES (1, '[\"pretest\"]', 'running')").run();
check("markInterrupted catches a job the last process left running", G.markInterrupted() === 1);
check("it's marked interrupted, not running", lastJob().status === "interrupted");

done("generate");
