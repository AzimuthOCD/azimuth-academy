// The deck itself never enters the repo, so the parser is tested against a
// small synthetic export in the same shape, and the committed curriculum.json
// is checked for the one property that matters most: no BTTI slide body text.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, done } from "./_harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-ingest-"));
process.env.DB_PATH = path.join(dir, "i.sqlite");
const { parse, classify } = await import("./ingest-deck.mjs");
const { importCurriculum } = await import("./import-curriculum.mjs");
const { getDb } = await import("../lib/db.js");

const F = "Azimuth Behavioral Health · ERP Clinician Training";
const slide = (n, lines, notes = []) => [...lines, F, String(n), ...notes, String(n)].join("\n");
// 50 slides: a title, then module 1 and 2 sections with filler content
// slides, with slide 8 standing in for a BTTI slide.
const blocks = ["BEHAVIORAL HEALTH\nSynthetic deck\n1"];
let n = 2;
blocks.push(`PART 1 · MODULE 1\nIntroduction\nWhy it works.\n${n++}`);
while (n <= 49) {
  if (n === 20) { blocks.push(`PART 1 · MODULE 2\nSecond module\nSubtitle.\n${n++}`); continue; }
  const mod = n < 20 ? 1 : 2;
  blocks.push(slide(n, [`MODULE ${mod} · TOPIC ${n}`, `Headline ${n}`, `Body line for slide ${n}.`, n === 8 ? "Saxena, IOCDF BTTI 2024, citing Someone et al." : "Plain line."], n === 5 ? ["A speaker note."] : []));
  n++;
}
blocks.push(slide(50, ["SOURCES", "References", "Pollard, C. A. (2024)."]));
const text = blocks.join("\n\n");

const slides = parse(text);
check("parses 50 slides", slides.length === 50);
check("speaker notes separated from body", slides[4].notes.join() === "A speaker note." && !slides[4].body.includes("A speaker note."));
check("footer and page number dropped", !slides[4].body.includes(F));
const { modules } = classify(slides);
check("two modules found", modules.length === 2);
const s8 = modules[0].chunks.find((c) => c.slide === 8);
check("BTTI slide body withheld", s8.btti_derived && s8.lines === null && s8.needs_paraphrase);
check("BTTI slide carries Saxena citation", /Saxena/.test(s8.citation));
check("BTTI speaker notes withheld", s8.speaker_notes.length === 0);
const s5 = modules[0].chunks.find((c) => c.slide === 5);
check("Azimuth slide keeps its lines", s5.lines.includes("Body line for slide 5."));
check("citation lines kept out of teaching lines", !modules[0].chunks.find((c) => c.slide === 9).lines.some((l) => /BTTI/.test(l)));

let threw = false;
try { parse(blocks.slice(0, 49).join("\n\n")); } catch { threw = true; }
check("refuses a deck with missing slides", threw);
threw = false;
try { parse(text.replace("\n9\n\n", "\n10\n\n")); } catch { threw = true; }
check("refuses broken slide numbering", threw);

// The committed curriculum: every BTTI slide has no body and no notes.
const cur = JSON.parse(fs.readFileSync(path.join(here, "..", "content", "curriculum", "curriculum.json"), "utf8"));
const BTTI = [8, 19, 20, 21, 22, 23, 28, 29, 30, 31, 36, 37, 38, 39, 45];
const chunks = cur.modules.flatMap((m) => m.chunks);
for (const s of BTTI) {
  const c = chunks.find((x) => x.slide === s);
  check(`committed slide ${s} is BTTI with body withheld`, c && c.btti_derived && c.lines === null && c.speaker_notes.length === 0 && /IOCDF/.test(c.citation));
}
check("no committed chunk is anything but a draft", chunks.every((c) => c.status === "draft"));
check("every module has objectives with a review status", cur.modules.every((m) => m.objectives.length > 0 && m.objectives.every((o) => o.status === "draft" || o.status === "approved")));

// Import: drafts only, idempotent.
const r1 = importCurriculum(cur);
const r2 = importCurriculum(cur);
check("import loads every chunk", r1.imported && r1.chunks === chunks.length);
check("second import is a no-op", !r2.imported);
const statuses = getDb().prepare("SELECT DISTINCT status FROM content").all().map((x) => x.status);
check("imported content is draft only", statuses.length === 1 && statuses[0] === "draft");
const leaked = getDb().prepare("SELECT COUNT(*) n FROM content WHERE btti_derived = 1 AND json_extract(payload_json, '$.lines') IS NOT NULL").get().n;
check("no BTTI body reaches the database", leaked === 0);

threw = false;
const bad = structuredClone(cur);
bad.source.export_sha256 = "different";
bad.modules[0].chunks[0].lines = ["Stay until your anxiety drops."];
try { importCurriculum(bad); } catch { threw = true; }
check("import refuses curriculum that fails the framing guard", threw);

fs.rmSync(dir, { recursive: true, force: true });
done("ingest");
