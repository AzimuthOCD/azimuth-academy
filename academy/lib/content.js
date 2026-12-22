// The review queue. Every piece of content an intern can see lives in the
// `content` table and reaches them only through this file.
//
// HARD RULE 3: Lukas approves all content. Generated and imported rows land as
// `draft`. Interns read through approvedContent(), which returns `approved`
// rows and nothing else. Only a site supervisor can approve, reject, edit or
// retire, and every one of those actions is audited.
//
// APPROVED ROWS ARE NEVER EDITED IN PLACE. Attempts, review logs and
// rehearsal transcripts point at a content id, and that id must keep meaning
// exactly what the intern saw. Editing an approved row inserts a new draft
// with supersedes_id set; approving that draft retires the old row. Drafts
// and rejected rows have never been seen by an intern, so they are edited in
// place (and a rejected row goes back to draft when edited).
//
// Every write runs the two guards. The habituation guard (hard rule 2) and the
// PHI screen (hard rule 1) both check every string in the payload, on edit and
// again on approve, so nothing reaches an intern without passing both. Approval
// also requires the payload to be complete for its type (validatePayload with
// strict), which is how an unparaphrased BTTI chunk is kept out.

import { REHEARSAL_SKILLS } from "./skills.js";
import crypto from "node:crypto";
import { getDb, audit } from "./db.js";
import { checkFramingDeep } from "./habituation-guard.js";
import { screenText } from "./phi-screen.js";

export const TYPES = [
  "chunk", "retrieval_q", "pretest_q", "checkpoint_q", "explain_why",
  "scenario_q", "worked_example", "vignette", "rubric", "attitudes_item",
];

export const TYPE_LABELS = {
  chunk: "Content chunk",
  retrieval_q: "Retrieval question",
  pretest_q: "Pretest question",
  checkpoint_q: "Checkpoint question",
  explain_why: "Explain why",
  scenario_q: "Scenario",
  worked_example: "Worked example",
  vignette: "Vignette",
  rubric: "Rubric",
  attitudes_item: "Attitudes item",
};

export const STATUSES = ["draft", "approved", "rejected", "retired"];

export const WORKED_SKILLS = [
  "formulation", "hierarchy", "functional_analysis", "covert_rituals",
  "exposure_design", "rp_plan",
];
export const VIGNETTE_SUBTYPES = [
  "contamination", "harm", "sexual", "scrupulosity", "relationship",
  "just_right", "health", "existential", "pediatric",
];
export const DIFFICULTIES = ["resists", "negotiates", "seeks_reassurance"];
// Spec: vignettes vary in "severity, insight, and accommodation".
export const SEVERITIES = ["mild", "moderate", "severe"];
export const INSIGHT = ["good", "fair", "poor"];

// Keys whose values are citations or provenance, not teaching text. They hold
// author names on purpose (Pollard, Saxena), so the PHI screen skips them.
// They are still checked by the framing guard.
const PROVENANCE_KEYS = new Set(["source_citations", "lines", "speaker_notes"]);

// ---------------------------------------------------------------- validation

const isStr = (v) => typeof v === "string" && v.trim().length > 0;
const isStrList = (v, min = 1) => Array.isArray(v) && v.length >= min && v.every(isStr);

function mcq(p, e) {
  if (!isStr(p.stem)) e.push("stem is required");
  if (!isStrList(p.options, 3) || p.options.length > 5) e.push("options needs 3 to 5 answers");
  if (!Number.isInteger(p.answer) || p.answer < 0 || p.answer >= (p.options?.length || 0)) e.push("answer must point at one of the options");
  if (!isStr(p.rationale)) e.push("rationale is required");
}

const RULES = {
  chunk(p, e) {
    if (!isStr(p.title)) e.push("title is required");
    // The deck's slide text arrives as raw cells in `lines`. What an intern
    // reads is `body`. BTTI chunks have no lines at all on purpose, so their
    // body must be an original paraphrase before they can be approved.
    if (!isStr(p.body)) e.push(p.needs_paraphrase ? "body is required (BTTI slide: write an original paraphrase, keep the citation)" : "body is required");
  },
  retrieval_q: mcq,
  pretest_q: mcq,
  checkpoint_q: mcq,
  explain_why(p, e) {
    if (!isStr(p.prompt)) e.push("prompt is required");
    if (!isStr(p.model_answer)) e.push("model_answer is required");
    if (!isStrList(p.key_points, 2) || p.key_points.length > 6) e.push("key_points needs 2 to 6 points the grader looks for");
  },
  scenario_q(p, e) {
    if (!isStr(p.scenario)) e.push("scenario is required");
    if (!isStr(p.question)) e.push("question is required");
    if (!isStr(p.model_answer)) e.push("model_answer is required");
    if (!isStrList(p.key_points, 2)) e.push("key_points needs at least 2 points");
  },
  worked_example(p, e) {
    if (!isStr(p.title)) e.push("title is required");
    if (!WORKED_SKILLS.includes(p.skill)) e.push(`skill must be one of ${WORKED_SKILLS.join(", ")}`);
    if (!isStr(p.case)) e.push("case is required");
    if (!Array.isArray(p.steps) || p.steps.length < 2 || !p.steps.every((s) => isStr(s?.label) && isStr(s?.text))) {
      e.push("steps needs at least 2 steps, each with a label and text");
    }
    // Fading (Sweller): 0 is fully worked, 1 hides some steps, 2 hides all
    // but the first. Hidden steps are the ones the intern completes.
    if (![0, 1, 2].includes(p.fade)) e.push("fade must be 0, 1 or 2");
    if (p.fade > 0) {
      const ok = Array.isArray(p.blanks) && p.blanks.length > 0 &&
        p.blanks.every((i) => Number.isInteger(i) && i >= 0 && i < (p.steps?.length || 0));
      if (!ok) e.push("a faded example needs blanks: the step numbers the intern fills in");
    }
  },
  vignette(p, e) {
    if (!isStr(p.title)) e.push("title is required");
    if (!VIGNETTE_SUBTYPES.includes(p.subtype)) e.push(`subtype must be one of ${VIGNETTE_SUBTYPES.join(", ")}`);
    if (!isStr(p.presenting)) e.push("presenting (what the intern is told) is required");
    const pr = p.profile || {};
    if (!isStrList(pr.obsessions)) e.push("profile.obsessions is required");
    if (!isStrList(pr.overt_rituals, 0) || !isStrList(pr.covert_rituals, 0)) e.push("profile needs overt_rituals and covert_rituals lists");
    if (!isStr(pr.reassurance_style)) e.push("profile.reassurance_style is required");
    if (!isStrList(pr.avoidance, 0)) e.push("profile.avoidance must be a list");
    if (!DIFFICULTIES.includes(p.difficulty)) e.push(`difficulty must be one of ${DIFFICULTIES.join(", ")}`);
    if (!SEVERITIES.includes(p.severity)) e.push(`severity must be one of ${SEVERITIES.join(", ")}`);
    if (!INSIGHT.includes(p.insight)) e.push(`insight must be one of ${INSIGHT.join(", ")}`);
    if (typeof p.accommodation !== "string") e.push("accommodation must describe how others accommodate, or say none");
  },
  rubric(p, e) {
    if (!isStr(p.title)) e.push("title is required");
    // A rubric scores one skill's rehearsals; lib/skills.js names the skills.
    if (!REHEARSAL_SKILLS.includes(p.skill)) e.push(`skill must be one of ${REHEARSAL_SKILLS.join(", ")}`);
    if (!Array.isArray(p.items) || !p.items.length) e.push("items is required");
    for (const [i, it] of (p.items || []).entries()) {
      const a = it?.anchors || {};
      if (!isStr(it?.id) || !isStr(it?.label) || !["1", "2", "3", "4"].every((k) => isStr(a[k]))) {
        e.push(`item ${i + 1} needs an id, a label and anchors for 1 to 4`);
      }
    }
  },
  attitudes_item(p, e) {
    if (!isStr(p.statement)) e.push("statement is required");
    if (typeof p.reverse_scored !== "boolean") e.push("reverse_scored must be true or false");
    if (!isStr(p.construct)) e.push("construct is required");
  },
};

/**
 * Returns a list of problems. Loose mode (drafts) only checks that the payload
 * is an object; strict mode (approval) checks it is complete for its type.
 */
export function validatePayload(type, payload, { strict = true } = {}) {
  if (!TYPES.includes(type)) return [`unknown type "${type}"`];
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return ["payload must be an object"];
  if (!strict) return [];
  const errors = [];
  RULES[type](payload, errors);
  return errors;
}

// Every string a person could read, minus provenance fields, joined per field
// so a hit can say where it was.
function teachingStrings(value, where = "") {
  const out = [];
  const walk = (v, w) => {
    if (typeof v === "string") out.push([w, v]);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${w}[${i}]`));
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) if (!PROVENANCE_KEYS.has(k)) walk(x, w ? `${w}.${k}` : k);
    }
  };
  walk(value, where);
  return out;
}

/** Both guards over a payload. Hits carry rule ids and field paths only. */
export function guardPayload(payload) {
  const framing = checkFramingDeep(payload);
  const phi = [];
  for (const [where, text] of teachingStrings(payload)) {
    for (const h of screenText(text).hits) phi.push({ id: h.id, message: h.message, where });
  }
  return { framing: framing.hits, phi, ok: framing.ok && phi.length === 0 };
}

/** Everything that stands between a row and approval, as readable reasons. */
export function approvalBlockers(row) {
  const payload = typeof row.payload_json === "string" ? JSON.parse(row.payload_json) : row.payload;
  const reasons = validatePayload(row.type, payload, { strict: true });
  const g = guardPayload(payload);
  for (const h of g.framing) reasons.push(`framing guard: ${h.id} at ${h.where || "text"}`);
  for (const h of g.phi) reasons.push(`identifier screen: ${h.id} at ${h.where}`);
  if (row.btti_derived && !String(row.citation || "").trim()) reasons.push("BTTI-derived content must keep its citation");
  return reasons;
}

// ---------------------------------------------------------------- reads

function hydrate(row) {
  if (!row) return null;
  return { ...row, payload: JSON.parse(row.payload_json) };
}

/** What an intern may see. Approved rows only, in order. */
export function approvedContent({ type, moduleNumber } = {}) {
  const d = getDb();
  const where = ["c.status = 'approved'"];
  const args = [];
  if (type) { where.push("c.type = ?"); args.push(type); }
  if (moduleNumber) { where.push("m.number = ?"); args.push(moduleNumber); }
  return d.prepare(`SELECT c.*, m.number AS module_number FROM content c
    LEFT JOIN modules m ON m.id = c.module_id
    WHERE ${where.join(" AND ")} ORDER BY m.number, c.ord, c.id`).all(...args).map(hydrate);
}

export function getContent(id) {
  return hydrate(getDb().prepare(`SELECT c.*, m.number AS module_number, m.title AS module_title,
    u.display_name AS reviewer_name, u.email AS reviewer_email
    FROM content c LEFT JOIN modules m ON m.id = c.module_id LEFT JOIN users u ON u.id = c.reviewed_by
    WHERE c.id = ?`).get(Number(id)));
}

export function listQueue({ status = "draft", type, moduleNumber } = {}) {
  const where = [];
  const args = [];
  if (status && status !== "all") { where.push("c.status = ?"); args.push(status); }
  if (type) { where.push("c.type = ?"); args.push(type); }
  if (moduleNumber) { where.push("m.number = ?"); args.push(Number(moduleNumber)); }
  return getDb().prepare(`SELECT c.id, c.type, c.status, c.version, c.supersedes_id, c.slide_refs, c.btti_derived,
      c.created_at, c.payload_json, m.number AS module_number
    FROM content c LEFT JOIN modules m ON m.id = c.module_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY m.number, c.type, c.ord, c.id LIMIT 500`).all(...args).map((r) => {
    const p = JSON.parse(r.payload_json);
    return { ...r, payload_json: undefined, summary: summarize(r.type, p) };
  });
}

/**
 * The next item waiting for review in the same module, in queue order, so a
 * reviewer can work through a module without going back to the list. Wraps to
 * the module's first waiting item once the end is reached. Null when nothing
 * else in the module is waiting. Attitudes items have no module and are
 * grouped together the same way. With a type, only items of that type count,
 * so a reviewer who filtered the queue to one type stays in it.
 */
export function nextDraft(row, { type } = {}) {
  return adjacentDraft(row, type, ">", "ASC");
}

/** nextDraft in the other direction, wrapping from the first to the last. */
export function prevDraft(row, { type } = {}) {
  return adjacentDraft(row, type, "<", "DESC");
}

function adjacentDraft(row, type, cmp, dir) {
  const db = getDb();
  const where = ["c.status = 'draft'", row.module_id == null ? "c.module_id IS NULL" : "c.module_id = ?"];
  const args = row.module_id == null ? [] : [row.module_id];
  if (type) { where.push("c.type = ?"); args.push(type); }
  const base = where.join(" AND ");
  const order = `ORDER BY c.type ${dir}, c.ord ${dir}, c.id ${dir} LIMIT 1`;
  const found = db.prepare(`SELECT c.id FROM content c WHERE ${base}
    AND (c.type, c.ord, c.id) ${cmp} (?, ?, ?) ${order}`).get(...args, row.type, row.ord, row.id)
    || db.prepare(`SELECT c.id FROM content c WHERE ${base} AND c.id != ? ${order}`).get(...args, row.id);
  const left = db.prepare(`SELECT COUNT(*) AS n FROM content c WHERE ${base} AND c.id != ?`).get(...args, row.id).n;
  return found ? { id: found.id, left } : null;
}

/** Counts by module and status, for the queue's overview. */
export function queueCounts() {
  return getDb().prepare(`SELECT m.number AS module_number, c.status, COUNT(*) AS n
    FROM content c LEFT JOIN modules m ON m.id = c.module_id GROUP BY m.number, c.status`).all();
}

/** The supersede chain, oldest first, plus rows that replaced this one. */
export function history(id) {
  const d = getDb();
  const back = [];
  let row = d.prepare("SELECT id, status, version, supersedes_id, reviewed_at FROM content WHERE id = ?").get(Number(id));
  while (row?.supersedes_id) {
    row = d.prepare("SELECT id, status, version, supersedes_id, reviewed_at FROM content WHERE id = ?").get(row.supersedes_id);
    if (row) back.unshift(row);
  }
  const forward = d.prepare("SELECT id, status, version, reviewed_at FROM content WHERE supersedes_id = ? ORDER BY id").all(Number(id));
  // Actors are stored as "user:<id>"; show the person's name.
  const events = d.prepare(`SELECT a.created_at AS ts, a.action, a.detail,
      COALESCE(NULLIF(u.display_name, ''), u.email, a.actor) AS actor
    FROM audit_log a LEFT JOIN users u ON a.actor = 'user:' || u.id
    WHERE a.action LIKE 'content_%' AND json_extract(a.detail, '$.id') = ? ORDER BY a.id`).all(Number(id));
  return { earlier: back, later: forward, events };
}

export function summarize(type, p) {
  const s = p.title || p.stem || p.prompt || p.question || p.statement || p.scenario || "";
  return String(s).slice(0, 140);
}

// ---------------------------------------------------------------- writes

export class ReviewError extends Error {
  constructor(message, { status = 400, reasons = [], phi = [] } = {}) {
    super(message);
    this.status = status;
    this.reasons = reasons;
    this.phi = phi;
  }
}

// Review notes are free text a person typed, so they get the same screen.
function screenNote(note) {
  const hits = screenText(String(note || "")).hits;
  if (hits.length) throw new ReviewError("Possible identifier.", { status: 422, phi: hits.map((h) => ({ id: h.id, message: h.message, where: "note" })) });
}

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 12);

/**
 * Inserts a draft. Used by the curriculum import and the generators (PR 4b).
 * A draft that trips the framing guard never enters the queue: the spec says
 * generated items must pass the guard first, so this refuses rather than
 * storing it flagged.
 */
export function insertDraft({ type, moduleNumber, chunkId = null, ord = 0, slideRefs = "", citation = "", bttiDerived = false, payload, generatedBy }) {
  const loose = validatePayload(type, payload, { strict: false });
  if (loose.length) throw new ReviewError(loose.join("; "));
  const framing = checkFramingDeep(payload);
  if (!framing.ok) {
    throw new ReviewError("draft fails the framing guard", { reasons: framing.hits.map((h) => `${h.id} at ${h.where || "text"}`) });
  }
  const d = getDb();
  const mid = moduleNumber ? d.prepare("SELECT id FROM modules WHERE number = ?").get(moduleNumber)?.id : null;
  if (moduleNumber && !mid) throw new ReviewError(`no module ${moduleNumber}`);
  const id = d.prepare(`INSERT INTO content
    (type, module_id, chunk_id, ord, status, slide_refs, citation, btti_derived, payload_json, generated_by)
    VALUES (?,?,?,?, 'draft', ?,?,?,?,?)`)
    .run(type, mid, chunkId, ord, slideRefs, citation, bttiDerived ? 1 : 0, JSON.stringify(payload), generatedBy || "human").lastInsertRowid;
  return Number(id);
}

/**
 * The generator writing into a draft it didn't create, such as the body of an
 * imported chunk. Drafts only: an approved row is changed by revision, by a
 * person. Same framing gate as insertDraft.
 */
export function fillDraft(id, payload, generatedBy) {
  const row = load(id);
  if (row.status !== "draft") throw new ReviewError(`Only drafts can be filled; this one is ${row.status}.`, { status: 409 });
  const loose = validatePayload(row.type, payload, { strict: false });
  if (loose.length) throw new ReviewError(loose.join("; "));
  const framing = checkFramingDeep(payload);
  if (!framing.ok) throw new ReviewError("draft fails the framing guard", { reasons: framing.hits.map((h) => `${h.id} at ${h.where || "text"}`) });
  const json = JSON.stringify(payload);
  getDb().prepare("UPDATE content SET payload_json = ?, generated_by = ? WHERE id = ? AND status = 'draft'").run(json, generatedBy, row.id);
  audit("system", "content_drafted", { id: row.id, type: row.type, by: generatedBy, before: sha(row.payload_json), after: sha(json) });
  return row.id;
}

function load(id) {
  const row = getDb().prepare("SELECT * FROM content WHERE id = ?").get(Number(id));
  if (!row) throw new ReviewError("Not found", { status: 404 });
  return row;
}

export function approve(id, reviewerId, note = "") {
  const d = getDb();
  const row = load(id);
  if (row.status !== "draft") throw new ReviewError(`Only drafts can be approved; this one is ${row.status}.`, { status: 409 });
  screenNote(note);
  const reasons = approvalBlockers(row);
  if (reasons.length) throw new ReviewError("This can't be approved yet.", { status: 422, reasons });
  d.exec("BEGIN");
  try {
    d.prepare(`UPDATE content SET status = 'approved', reviewed_by = ?, reviewed_at = datetime('now'), review_note = ?
      WHERE id = ? AND status = 'draft'`).run(reviewerId, String(note || ""), row.id);
    let retired = null;
    if (row.supersedes_id) {
      // The new version takes over. The old row stays, retired, so anything
      // that already points at it keeps its meaning.
      const r = d.prepare("UPDATE content SET status = 'retired' WHERE id = ? AND status = 'approved'").run(row.supersedes_id);
      if (r.changes) retired = row.supersedes_id;
      // Review cards follow the question to its new version, so an edit
      // doesn't wipe out what interns have already learned. Review logs and
      // attempts stay on the old id: they record what was actually shown.
      if (retired) d.prepare("UPDATE OR IGNORE fsrs_cards SET content_id = ? WHERE content_id = ?").run(row.id, retired);
    }
    d.exec("COMMIT");
    audit(`user:${reviewerId}`, "content_approved", { id: row.id, type: row.type, version: row.version, retired, payload: sha(row.payload_json) });
    if (retired) audit(`user:${reviewerId}`, "content_retired", { id: retired, supersededBy: row.id });
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
  return getContent(row.id);
}

export function reject(id, reviewerId, note) {
  const row = load(id);
  if (row.status !== "draft") throw new ReviewError(`Only drafts can be rejected; this one is ${row.status}.`, { status: 409 });
  if (!String(note || "").trim()) throw new ReviewError("Say why, so the next draft can fix it.");
  screenNote(note);
  getDb().prepare(`UPDATE content SET status = 'rejected', reviewed_by = ?, reviewed_at = datetime('now'), review_note = ?
    WHERE id = ?`).run(reviewerId, String(note), row.id);
  audit(`user:${reviewerId}`, "content_rejected", { id: row.id, type: row.type, note: String(note).slice(0, 500) });
  return getContent(row.id);
}

export function retire(id, reviewerId, note) {
  const row = load(id);
  if (row.status !== "approved") throw new ReviewError("Only approved content can be retired.", { status: 409 });
  if (!String(note || "").trim()) throw new ReviewError("Say why it's being retired.");
  screenNote(note);
  getDb().prepare(`UPDATE content SET status = 'retired', review_note = ? WHERE id = ?`).run(String(note), row.id);
  audit(`user:${reviewerId}`, "content_retired", { id: row.id, type: row.type, note: String(note).slice(0, 500) });
  return getContent(row.id);
}

/**
 * Edits a payload. Drafts and rejected rows change in place (a rejected row
 * returns to draft). An approved row gets a new draft version that supersedes
 * it. Returns the id that now holds the edit.
 */
export function edit(id, reviewerId, payload) {
  const d = getDb();
  const row = load(id);
  if (row.status === "retired") throw new ReviewError("Retired content can't be edited.", { status: 409 });
  const loose = validatePayload(row.type, payload, { strict: false });
  if (loose.length) throw new ReviewError(loose.join("; "));
  const g = guardPayload(payload);
  if (g.phi.length) throw new ReviewError("Possible identifier.", { status: 422, phi: g.phi });
  if (g.framing.length) {
    throw new ReviewError("This wording trips the framing guard.", { status: 422, reasons: g.framing.map((h) => `${h.id} at ${h.where || "text"}`) });
  }
  const json = JSON.stringify(payload);
  if (row.status === "approved") {
    // Only one pending revision at a time, so two edits can't race to replace
    // the same approved row.
    const pending = d.prepare("SELECT id FROM content WHERE supersedes_id = ? AND status = 'draft'").get(row.id);
    if (pending) throw new ReviewError(`There's already a draft revision of this (#${pending.id}). Edit that one.`, { status: 409 });
    const newId = Number(d.prepare(`INSERT INTO content
      (type, module_id, chunk_id, ord, status, version, supersedes_id, slide_refs, citation, btti_derived, payload_json, generated_by)
      VALUES (?,?,?,?, 'draft', ?,?,?,?,?,?, ?)`)
      .run(row.type, row.module_id, row.chunk_id, row.ord, row.version + 1, row.id, row.slide_refs, row.citation, row.btti_derived, json, `human:user:${reviewerId}`).lastInsertRowid);
    audit(`user:${reviewerId}`, "content_revised", { id: newId, supersedes: row.id, type: row.type });
    return newId;
  }
  d.prepare(`UPDATE content SET payload_json = ?, status = 'draft', reviewed_by = NULL, reviewed_at = NULL WHERE id = ?`).run(json, row.id);
  audit(`user:${reviewerId}`, "content_edited", { id: row.id, type: row.type, before: sha(row.payload_json), after: sha(json) });
  return row.id;
}
