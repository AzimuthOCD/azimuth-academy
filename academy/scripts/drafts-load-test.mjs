// The committed drafts importer on files made up for the test, in a database
// with nothing but the curriculum: what it drops, what it skips, and what it
// refuses to touch. scripts/drafts-test.mjs covers the committed files.
//
// Kept apart from drafts-test so that test can load every committed module,
// while this one can use any module without a committed file getting there
// first.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, done } from "./_harness.mjs";

delete process.env.ANTHROPIC_API_KEY;
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-drafts-load-"));
process.env.DB_PATH = path.join(dir, "l.sqlite");

const { getDb } = await import("../lib/db.js");
const { importCurriculum } = await import("../lib/curriculum.js");
const C = await import("../lib/content.js");
const D = await import("../lib/drafts.js");
const { parse } = await import("../lib/deck.js");
const { storeSourceExport } = await import("../lib/sources.js");

const curriculum = JSON.parse(fs.readFileSync(path.join(root, "content", "curriculum", "curriculum.json"), "utf8"));
const d = getDb();
const lukas = Number(d.prepare("INSERT INTO users (email) VALUES ('lukas@azimuthocd.com')").run().lastInsertRowid);
importCurriculum(curriculum);
const rows = (where = "1", ...args) => d.prepare(`SELECT c.*, m.number AS module FROM content c LEFT JOIN modules m ON m.id = c.module_id WHERE ${where}`).all(...args);

const deckFile = path.join(root, "source", "erp-clinician-training.txt");
const deck = fs.existsSync(deckFile) ? parse(fs.readFileSync(deckFile, "utf8")) : null;
if (!deck) console.log("  note: no local deck export in academy/source/, so the load-time copy check is skipped here");
const slideText = (n) => {
  const s = deck[n - 1];
  return [...s.body, ...(s.notes.length ? ["Speaker notes:", ...s.notes] : [])].join("\n");
};

const goodQ = {
  stem: "During an exposure, a client asks whether the doorknob was really dirty. What should the clinician do?",
  options: ["Decline to settle the doubt and encourage the client to stay with not knowing", "Say it was cleaned this morning", "Suggest one quick wash", "Change the subject"],
  answer: 0,
  rationale: "The question asks for reassurance, which works like a ritual and blocks the learning the exposure is for.",
};

// Checks drop bad items, counted, never stored.
const m7chunks = curriculum.modules.find((x) => x.number === 7).chunks.map((c) => String(c.slide));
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
// is dropped at load time too, the same as a drafting job's.
if (deck) {
  storeSourceExport(fs.readFileSync(deckFile, "utf8"), lukas);
  const m5 = curriculum.modules.find((x) => x.number === 5);
  const bttiChunk = m5.chunks.find((c) => c.btti_derived);
  const copied = { module: 5, version: "test-copy", chunks: { [String(bttiChunk.slide)]: { title: "Copied", body: slideText(bttiChunk.slide) } } };
  const log = D.importModuleDrafts(copied).log.find((e) => e.task === "chunk_text");
  check("a BTTI paraphrase that copies the slide is dropped", log.dropped === 1 && log.reasons.verbatim === 1);
}

done("drafts loading");
