// The attitudes check: an intern's beliefs about exposure at baseline, week 4
// and completion. Server only.
//
// Spec: use the Therapist Beliefs about Exposure Scale "if licensing allows";
// otherwise "build an original attitudes check and flag it". Decision
// 2026-12-08: the TBES isn't reproduced without the authors' permission. These
// items are original (content/attitudes/attitudes.json), go through the review
// queue like everything else (hard rule 3), and are labeled as a substitute
// wherever they appear. Nothing here is the TBES or scored against its norms.
//
// The intern never sees a score. There are no right answers on the page, and
// a score would invite answering to please. Supervisors see the mean and the
// mean per construct at each timepoint.
//
// The numbers and the timing below are clinical decisions and belong to Lukas.
import fs from "node:fs";
import path from "node:path";
import { getDb, audit } from "./db.js";
import { checkFramingDeep } from "./habituation-guard.js";

export const ATTITUDES_FILE = path.join("content", "attitudes", "attitudes.json");
export const INSTRUMENT = "azimuth_attitudes";
export const SUBSTITUTE_LABEL = "Azimuth attitudes check (an original substitute for the TBES)";

// Agreement, 1 to 5. Higher always means more caution about exposure:
// reverse scored items are the statements that agree with exposure.
export const SCALE = [
  [1, "Strongly disagree"], [2, "Disagree"], [3, "Neither"], [4, "Agree"], [5, "Strongly agree"],
];

// When each check is due, and what it holds back until it's done. Baseline
// comes before module 1, week 4 before module 4 (the spec's week count:
// modules run about a week each), and completion once module 10 is passed,
// before the program supervisor's final signoff.
export const TIMEPOINTS = [
  { timepoint: "baseline", label: "Baseline", reachedAfterModule: 0, blocksFromModule: 1 },
  { timepoint: "week4", label: "Week 4", reachedAfterModule: 3, blocksFromModule: 4 },
  { timepoint: "completion", label: "Completion", reachedAfterModule: 10, blocksFinalSignoff: true },
];

// Below this many approved items there's no check to give, and nothing is
// held back: interns aren't blocked on content Lukas hasn't approved.
export const MIN_ITEMS = 10;

export const CONSTRUCT_LABELS = {
  safety: "Safety", tolerability: "Tolerating distress", ethics: "Ethics and kindness",
  therapist_role: "Therapist's role", dilution: "Diluting exposures", effectiveness: "Effectiveness",
};

export class AttitudesError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------- items

/** Loads the committed items as drafts, once per version of the file. */
export function importAttitudes(file) {
  const framing = checkFramingDeep(file.items);
  if (!framing.ok) throw new Error(`attitudes items fail the framing guard: ${framing.hits.map((h) => h.id).join(", ")}`);
  const tag = `attitudes:${file.version}`;
  const d = getDb();
  if (d.prepare("SELECT 1 FROM content WHERE type = 'attitudes_item' AND generated_by = ? LIMIT 1").get(tag)) return { imported: false, items: 0 };
  const ins = d.prepare("INSERT INTO content (type, ord, status, payload_json, generated_by) VALUES ('attitudes_item', ?, 'draft', ?, ?)");
  d.exec("BEGIN");
  try {
    file.items.forEach((it, i) => ins.run(i, JSON.stringify({ statement: it.statement, construct: it.construct, reverse_scored: it.reverse_scored }), tag));
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
  audit("system", "attitudes_imported", { version: file.version, items: file.items.length });
  return { imported: true, items: file.items.length };
}

export function importCommittedAttitudes(root = process.cwd()) {
  const f = path.join(root, ATTITUDES_FILE);
  if (!fs.existsSync(f)) return { missing: true };
  return importAttitudes(JSON.parse(fs.readFileSync(f, "utf8")));
}

/** Approved items in a fixed order, so every timepoint asks the same way. */
export function approvedItems() {
  return getDb().prepare("SELECT id, ord, payload_json FROM content WHERE type = 'attitudes_item' AND status = 'approved' ORDER BY ord, id")
    .all().map((r) => ({ id: r.id, ...JSON.parse(r.payload_json) }));
}

// ---------------------------------------------------------------- timing

function passedThrough(internId) {
  // The highest module N such that 1..N are all passed.
  const rows = getDb().prepare(`SELECT m.number, p.state FROM modules m
    LEFT JOIN module_progress p ON p.module_id = m.id AND p.intern_id = ? ORDER BY m.number`).all(internId);
  let n = 0;
  for (const r of rows) {
    if (r.state !== "passed") break;
    n = r.number;
  }
  return n;
}

function taken(internId) {
  return new Set(getDb().prepare("SELECT timepoint FROM beliefs_responses WHERE intern_id = ? AND instrument = ?")
    .all(internId, INSTRUMENT).map((r) => r.timepoint));
}

/**
 * Where an intern stands: which timepoints are done, which one is due now,
 * and which were missed. Only the latest reached timepoint can be due. If
 * the items were approved too late for an earlier one, it's marked missed
 * rather than taken late, because a "baseline" from week 5 isn't a baseline.
 */
export function attitudesStatus(internId) {
  const ready = approvedItems().length >= MIN_ITEMS;
  const done = taken(internId);
  const through = passedThrough(internId);
  const reached = TIMEPOINTS.filter((t) => through >= t.reachedAfterModule);
  const latest = reached[reached.length - 1];
  const due = ready && latest && !done.has(latest.timepoint) ? latest : null;
  return {
    ready,
    due,
    done: TIMEPOINTS.filter((t) => done.has(t.timepoint)).map((t) => t.timepoint),
    missed: reached.filter((t) => t !== latest && !done.has(t.timepoint)).map((t) => t.timepoint),
  };
}

/** The check that has to come first, for a module the intern hasn't passed. */
export function blocksModule(internId, moduleNumber) {
  const { due } = attitudesStatus(internId);
  return due && due.blocksFromModule && Number(moduleNumber) >= due.blocksFromModule ? due : null;
}

/** True when the completion check is due and not yet done. */
export function blocksFinalSignoff(internId) {
  const { due } = attitudesStatus(internId);
  return Boolean(due?.blocksFinalSignoff);
}

// ---------------------------------------------------------------- answering

/** What the intern sees: the due timepoint and the items. No scores. */
export function attitudesForm(internId) {
  const status = attitudesStatus(internId);
  if (!status.due) return { due: null };
  return {
    due: { timepoint: status.due.timepoint, label: status.due.label },
    items: approvedItems().map(({ id, statement }) => ({ id, statement })),
    scale: SCALE,
  };
}

function score(items, answers) {
  const scored = items.map((it) => ({ ...it, value: it.reverse_scored ? 6 - answers[it.id] : answers[it.id] }));
  const mean = (xs) => xs.reduce((a, x) => a + x.value, 0) / xs.length;
  const constructs = {};
  for (const c of [...new Set(scored.map((s) => s.construct))]) constructs[c] = mean(scored.filter((s) => s.construct === c));
  return { total: mean(scored), constructs };
}

/**
 * Records one timepoint. Every approved item needs an answer from 1 to 5;
 * the timepoint has to be the one that's due, and only once.
 */
export function submitAttitudes(internId, timepoint, answers) {
  const status = attitudesStatus(internId);
  if (!status.due) throw new AttitudesError("There's no attitudes check due right now.", 409);
  if (timepoint !== status.due.timepoint) throw new AttitudesError("That check isn't the one that's due.", 409);
  const items = approvedItems();
  const a = answers && typeof answers === "object" ? answers : {};
  const clean = {};
  for (const it of items) {
    const v = Number(a[it.id]);
    if (![1, 2, 3, 4, 5].includes(v)) throw new AttitudesError("Answer every statement before you submit.");
    clean[it.id] = v;
  }
  const { total, constructs } = score(items, clean);
  const record = { answers: clean, items: items.map((it) => it.id), constructs, afterModule: passedThrough(internId) };
  // attitudesStatus() above already refused a timepoint that's been taken.
  // This whole function is synchronous on one connection, so two tabs can't
  // interleave between that check and this insert.
  getDb().prepare("INSERT INTO beliefs_responses (intern_id, instrument, timepoint, answers_json, total) VALUES (?,?,?,?,?)")
    .run(internId, INSTRUMENT, timepoint, JSON.stringify(record), total);
  audit(`user:${internId}`, "attitudes_submitted", { timepoint });
  return { ok: true };
}

/** For the supervisor dashboard: each timepoint's mean and construct means. */
export function attitudesHistory(internId) {
  const rows = getDb().prepare("SELECT timepoint, answers_json, total, created_at FROM beliefs_responses WHERE intern_id = ? AND instrument = ? ORDER BY created_at")
    .all(internId, INSTRUMENT).map((r) => {
      const rec = JSON.parse(r.answers_json);
      return { timepoint: r.timepoint, label: TIMEPOINTS.find((t) => t.timepoint === r.timepoint)?.label, total: r.total, constructs: rec.constructs || {}, items: rec.items || [], afterModule: rec.afterModule ?? null, at: r.created_at };
    });
  const first = rows[0]?.items.join(",");
  const status = attitudesStatus(internId);
  return {
    label: SUBSTITUTE_LABEL,
    rows,
    // Means are only comparable over the same items.
    itemsChanged: rows.some((r) => r.items.join(",") !== first),
    missed: status.missed.map((t) => TIMEPOINTS.find((x) => x.timepoint === t).label),
    due: status.due?.label || null,
    ready: status.ready,
  };
}
