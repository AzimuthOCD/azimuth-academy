// Committed drafts: review queue content written into the repo instead of
// drafted by a model call on the server. One file per module under
// content/drafts/, loaded at boot (instrumentation.js) the way the curriculum
// and the attitudes items are.
//
// Decision 2026-12-14 (Lukas): drafting module by module from /review was too
// many steps for filling an empty queue, so the first full set is written in
// the repo, reviewed as a PR, and loaded as drafts. The in-app drafting stays
// for topping up later.
//
// Nothing here is a shortcut past review. Every item still lands as a DRAFT
// (hard rule 3), and passes the same checks a drafting job applies before
// storing anything (lib/generate.js checkItem): complete for its type, the
// framing guard (hard rule 2), the identifier screen (hard rule 1), and for
// BTTI paraphrases the 8 word copy check against the slide when the deck
// export is on the server. scripts/drafts-test.mjs runs the copy check against
// the local deck export before a file is committed, so a paraphrase never
// depends on the upload to be checked. An item that fails is dropped and
// counted, never stored.
//
// Idempotent. Rows are tagged `drafts:<file version>`. A task is skipped when
// the module already has that kind of content (from a job or a person) or
// when anything from this version was ever imported for it, in any status. So
// a draft Lukas rejects stays rejected across restarts, and running the
// in-app drafting afterwards doesn't double the queue either. Bumping a file's
// version fills only the slots with nothing live in them, such as a set that
// was rejected, so a revised file can replace rejected drafts.
import fs from "node:fs";
import path from "node:path";
import { getDb, audit } from "./db.js";
import { fillDraft, insertDraft } from "./content.js";
import { checkItem, chunksFor, sourceSlide, provenance, withBody, CONTENT_TYPE, WORKED_BY_MODULE } from "./generate.js";

export const DRAFTS_DIR = path.join("content", "drafts");

// Module-level tasks in the order a drafting job runs them.
const MODULE_TASKS = ["pretest", "checkpoint", "explain_why", "scenario", "rubric", "vignette"];

function moduleRow(number) {
  return getDb().prepare("SELECT * FROM modules WHERE number = ?").get(number);
}

/** Anything from this file version, any status, already stored for this slot. */
function importedBefore(tag, type, moduleId, chunkId = null) {
  return Boolean(getDb().prepare(`SELECT 1 FROM content WHERE generated_by = ? AND type = ? AND module_id = ?
    ${chunkId ? "AND chunk_id = ?" : ""} LIMIT 1`).get(...[tag, type, moduleId, chunkId].filter((x) => x != null)));
}

function live(type, moduleId, { chunkId = null, skill = null } = {}) {
  const where = [chunkId ? "AND chunk_id = ?" : "", skill ? "AND json_extract(payload_json, '$.skill') = ?" : ""].join(" ");
  return getDb().prepare(`SELECT COUNT(*) AS n FROM content WHERE type = ? AND module_id = ? AND status IN ('draft','approved') ${where}`)
    .get(...[type, moduleId, chunkId, skill].filter((x) => x != null)).n;
}

function tally(entry, reasons) {
  entry.dropped++;
  for (const r of reasons) {
    const key = r.split(":")[0].split(" ")[0];
    entry.reasons[key] = (entry.reasons[key] || 0) + 1;
  }
}

function store(entry, type, item, place, tag, source = null) {
  const reasons = checkItem(type, item, source);
  if (reasons.length) return tally(entry, reasons);
  try {
    insertDraft({ type, ...place, payload: item, generatedBy: tag });
    entry.made++;
  } catch (e) {
    tally(entry, e.reasons?.length ? e.reasons.map((x) => `framing:${x}`) : [`store:${e.message}`]);
  }
}

/**
 * Loads one module's committed drafts. Returns a log shaped like a drafting
 * job's: per task, how many were made, dropped (with rule ids), skipped.
 */
export function importModuleDrafts(file) {
  const mod = moduleRow(Number(file.module));
  if (!mod) throw new Error(`no module ${file.module}`);
  if (!file.version) throw new Error(`module ${file.module} drafts have no version`);
  const tag = `drafts:${file.version}`;
  const log = [];
  const task = (name) => {
    const entry = { task: name, made: 0, dropped: 0, skipped: [], reasons: {} };
    log.push(entry);
    return entry;
  };

  // Chunk text first: everything else is placed against the chunks.
  const chunkEntry = task("chunk_text");
  const bySlide = new Map(chunksFor(mod.id).map((c) => [String(c.slide_refs), c]));
  for (const [slide, text] of Object.entries(file.chunks || {})) {
    const c = bySlide.get(slide);
    // A rejected or retired chunk isn't listed at all, and an approved one
    // always has text, so only an empty draft is filled. A chunk with text
    // (from a job, a person or an earlier import) is left alone.
    if (!c) {
      chunkEntry.skipped.push(`slide ${slide}: no open chunk for this slide in module ${mod.number}`);
      continue;
    }
    if (c.payload.body) continue;
    const source = c.btti_derived ? sourceSlide(c.slide_refs) : null;
    const payload = { ...c.payload, title: text.title || c.payload.title, body: text.body };
    const reasons = checkItem("chunk", { title: payload.title, body: payload.body }, source);
    if (reasons.length) {
      tally(chunkEntry, reasons);
      continue;
    }
    fillDraft(c.id, payload, tag);
    chunkEntry.made++;
  }

  const chunks = chunksFor(mod.id);
  const ready = withBody(chunks);

  const retrievalEntry = task("retrieval");
  for (const [slide, item] of Object.entries(file.retrieval || {})) {
    const c = ready.find((x) => String(x.slide_refs) === slide);
    if (!c) {
      retrievalEntry.skipped.push(`slide ${slide}: the chunk has no text yet`);
      continue;
    }
    if (live("retrieval_q", mod.id, { chunkId: c.id }) || importedBefore(tag, "retrieval_q", mod.id, c.id)) continue;
    store(retrievalEntry, "retrieval_q", item, {
      moduleNumber: mod.number, chunkId: c.id, ord: c.ord, slideRefs: c.slide_refs, citation: c.citation, bttiDerived: Boolean(c.btti_derived),
    }, tag);
  }

  // Module-level items cite every slide with text, as a drafting job's do.
  const where = provenance(chunks);
  if (file.worked_example?.length) {
    const entry = task("worked_example");
    for (const skill of WORKED_BY_MODULE[mod.number] || []) {
      const items = file.worked_example.filter((w) => w.skill === skill);
      if (live("worked_example", mod.id, { skill })) continue;
      if (getDb().prepare(`SELECT 1 FROM content WHERE generated_by = ? AND type = 'worked_example' AND module_id = ?
        AND json_extract(payload_json, '$.skill') = ?`).get(tag, mod.id, skill)) continue;
      for (const w of items) store(entry, "worked_example", w, { moduleNumber: mod.number, ord: w.fade, ...where }, tag);
    }
    const stray = file.worked_example.filter((w) => !(WORKED_BY_MODULE[mod.number] || []).includes(w.skill)).length;
    if (stray) entry.skipped.push(`${stray} worked example(s) for a skill module ${mod.number} doesn't teach`);
  }

  for (const name of MODULE_TASKS) {
    const items = file[name];
    if (!items?.length) continue;
    const entry = task(name);
    const type = CONTENT_TYPE[name];
    if (!ready.length) {
      entry.skipped.push("no chunk has text yet");
      continue;
    }
    const have = live(type, mod.id);
    if (have) {
      entry.skipped.push(`module already has ${have}`);
      continue;
    }
    if (importedBefore(tag, type, mod.id)) continue;
    for (const item of items) store(entry, type, item, { moduleNumber: mod.number, ...where }, tag);
  }

  const made = log.reduce((a, e) => a + e.made, 0);
  if (made || log.some((e) => e.dropped)) {
    audit("system", "drafts_imported", { module: mod.number, version: file.version, log: log.map(({ task: t, made: m, dropped }) => ({ task: t, made: m, dropped })) });
  }
  return { module: mod.number, made, log };
}

/** Boot entry: every committed module file, in module order. */
export function importCommittedDrafts(root = process.cwd()) {
  const dir = path.join(root, DRAFTS_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => /^module-\d+\.json$/.test(f)).sort()
    .map((f) => importModuleDrafts(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))));
}
