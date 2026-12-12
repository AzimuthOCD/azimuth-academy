// Supervisor dashboard and signoff. Server only.
//
// Who sees whom (spec): a program supervisor sees only the interns assigned
// to them; site supervisors and admin see every intern. An intern someone
// can't see reads as missing, not forbidden.
//
// Hard rule 4: the app supports supervision; it isn't supervision. Final
// competency signoff is the program supervisor's action, and only theirs.
// Every signoff and revocation is audited, and nothing is deleted: a revoked
// signoff keeps its row with who revoked it and why.
//
// Everything here READS learner state. It never calls lib/learn.js
// overview(), which unlocks modules as a side effect of an intern visiting;
// a supervisor looking must not change what the intern sees.
//
// The gating numbers below are teaching decisions and belong to Lukas.
import { getDb, audit } from "./db.js";
import { screenFields } from "./phi-screen.js";
import { LearnError, CHECKPOINT_PASS, REHEARSAL_FROM_MODULE } from "./learn.js";
import { PASS_MEAN, FAIL_SCORE, MAINTENANCE_WEEK } from "./rehearsal.js";
import { SKILL_LABELS } from "./skills.js";
import { userById, rolesFor } from "./users.js";
import { attitudesHistory, blocksFinalSignoff } from "./attitudes.js";
import { capstonePassed, capstoneState, capstoneSummary } from "./capstone.js";
import { maintenanceView } from "./maintenance.js";

// Spec: interns may co-lead once modules 1 to 6 are passed (decision
// 2026-12-08: clearance is a site supervisor's action, not automatic).
export const COLEAD_AFTER_MODULE = 6;
// Final competency needs every module passed, the week 11 capstone passed,
// and the program supervisor's confirmation that they ran the live roleplay
// (decision 2026-12-12: a required box on the signoff form, no separate record).
export const FINAL_AFTER_MODULE = 10;
export const CAPSTONE_REQUIRED_FOR_FINAL = true;
// Starts the stored note of a final signoff, so the confirmation stays with it.
export const LIVE_ROLEPLAY_NOTE = "Live roleplay conducted.";
// Review retention is reported over this window, and over all time.
export const RETENTION_WINDOW_DAYS = 30;
export const NOTE_MAX = 1000;
export const REASON_MIN = 10;

export const SIGNOFF_LABELS = {
  colead_clearance: "Co-lead clearance",
  final_competency: "Final competency signoff",
  azimuth_cosign: "Azimuth co-sign",
};

const has = (user, ...roles) => roles.some((r) => user.roles.includes(r));
const seesAll = (user) => has(user, "site_supervisor", "admin");

// ---------------------------------------------------------------- who

function internRow(internId) {
  return getDb().prepare(`SELECT u.id, u.email, u.display_name, u.status AS account_status, i.program_name, i.start_date,
      i.program_supervisor_id, i.require_azimuth_cosign, i.status
    FROM interns i JOIN users u ON u.id = i.user_id
    JOIN user_roles r ON r.user_id = u.id AND r.role = 'intern'
    WHERE u.id = ?`).get(Number(internId));
}

function siteSupervisorIds(internId) {
  return getDb().prepare("SELECT supervisor_id FROM intern_site_supervisors WHERE intern_id = ? ORDER BY supervisor_id")
    .all(internId).map((r) => r.supervisor_id);
}

export function canSee(user, internId) {
  const row = internRow(internId);
  if (!row || !user) return false;
  if (seesAll(user)) return true;
  return has(user, "program_supervisor") && row.program_supervisor_id === user.id;
}

function visible(user, internId) {
  if (!canSee(user, internId)) throw new LearnError("No such intern.", 404);
  return internRow(internId);
}

const nameOf = (u) => (u ? u.display_name || u.email : null);

// ---------------------------------------------------------------- progress

function modulesFor(internId) {
  return getDb().prepare(`SELECT m.number, m.title, m.part, p.state, p.checkpoint_best, p.rehearsal_best, p.passed_at
    FROM modules m LEFT JOIN module_progress p ON p.module_id = m.id AND p.intern_id = ?
    ORDER BY m.number`).all(internId).map((m) => ({
    number: m.number, title: m.title, part: m.part,
    state: m.state || "locked",
    checkpointBest: m.checkpoint_best,
    checkpointPassed: m.checkpoint_best != null && m.checkpoint_best >= CHECKPOINT_PASS,
    needsRehearsal: m.number >= REHEARSAL_FROM_MODULE,
    rehearsalBest: m.rehearsal_best,
    passedAt: m.passed_at,
  }));
}

const passedThrough = (mods, n) => mods.filter((m) => m.number <= n).length === n && mods.filter((m) => m.number <= n).every((m) => m.state === "passed");

function retention(internId, now) {
  const since = new Date(now.getTime() - RETENTION_WINDOW_DAYS * 86400000).toISOString();
  const d = getDb();
  // answerReview logs Good (3) for a right answer and Again (1) for a wrong one.
  const rate = (rows) => (rows.n ? rows.right / rows.n : null);
  const all = d.prepare("SELECT COUNT(*) AS n, SUM(rating > 1) AS right FROM review_logs WHERE intern_id = ?").get(internId);
  const recent = d.prepare("SELECT COUNT(*) AS n, SUM(rating > 1) AS right FROM review_logs WHERE intern_id = ? AND reviewed_at >= ?").get(internId, since);
  const cards = d.prepare("SELECT COUNT(*) AS n, SUM(due <= ?) AS due FROM fsrs_cards WHERE intern_id = ?").get(now.toISOString(), internId);
  const last = d.prepare("SELECT MAX(reviewed_at) AS at FROM review_logs WHERE intern_id = ?").get(internId).at;
  return {
    windowDays: RETENTION_WINDOW_DAYS,
    recentReviews: recent.n, recentRate: rate(recent),
    allReviews: all.n, allRate: rate(all),
    cards: cards.n, due: cards.due || 0, lastReview: last,
  };
}

// Each checkpoint submission writes one attempt per question in a single
// statement batch, so a submission is the rows sharing a module and a second.
function checkpoints(internId) {
  return getDb().prepare(`SELECT m.number AS module, a.created_at AS at, COUNT(*) AS n, SUM(a.correct) AS right
    FROM attempts a JOIN content c ON c.id = a.content_id JOIN modules m ON m.id = c.module_id
    WHERE a.intern_id = ? AND a.context = 'checkpoint'
    GROUP BY m.number, a.created_at ORDER BY a.created_at`).all(internId)
    .map((r) => ({ module: r.module, at: r.at, score: r.n ? r.right / r.n : 0, passed: r.n > 0 && r.right / r.n >= CHECKPOINT_PASS }));
}

const meanOf = (scores) => scores.reduce((a, s) => a + s.score, 0) / (scores.length || 1);

function rehearsals(internId) {
  return getDb().prepare(`SELECT r.id, r.week, r.skill, r.status, r.started_at, r.ended_at, r.capstone_id,
      (SELECT COUNT(*) FROM rehearsal_turns t WHERE t.rehearsal_id = r.id AND t.role = 'intern') AS turns,
      s.scores_json, s.passed
    FROM rehearsals r LEFT JOIN rehearsal_scores s ON s.id = (SELECT MAX(id) FROM rehearsal_scores WHERE rehearsal_id = r.id)
    WHERE r.intern_id = ? ORDER BY r.started_at, r.id`).all(internId).map((r) => {
    const scores = r.scores_json ? JSON.parse(r.scores_json) : null;
    return {
      id: r.id, module: r.week, capstone: r.capstone_id || null, maintenance: r.week === MAINTENANCE_WEEK, skill: r.skill, skillLabel: SKILL_LABELS[r.skill] || r.skill,
      status: r.status, startedAt: r.started_at, endedAt: r.ended_at, internTurns: r.turns,
      scores, mean: scores ? meanOf(scores) : null, passed: scores ? r.passed === 1 : null,
    };
  });
}

function signoffs(internId) {
  return getDb().prepare(`SELECT s.*, u.display_name AS signer_name, u.email AS signer_email,
      v.display_name AS revoker_name, v.email AS revoker_email
    FROM signoffs s JOIN users u ON u.id = s.signer_id LEFT JOIN users v ON v.id = s.revoked_by
    WHERE s.intern_id = ? ORDER BY s.created_at, s.id`).all(internId).map((s) => ({
    id: s.id, kind: s.kind, label: SIGNOFF_LABELS[s.kind], signer: s.signer_name || s.signer_email, signerRole: s.signer_role,
    note: s.note, at: s.created_at, active: !s.revoked_at,
    revokedAt: s.revoked_at, revokedBy: s.revoked_at ? s.revoker_name || s.revoker_email : null, revokeReason: s.revoke_reason,
  }));
}

const activeOf = (list, kind) => list.find((s) => s.kind === kind && s.active) || null;

/** What the intern is cleared for, from the active signoffs. */
function clearance(row, list) {
  const final = activeOf(list, "final_competency");
  const cosign = activeOf(list, "azimuth_cosign");
  const needsCosign = row.require_azimuth_cosign === 1;
  return {
    colead: Boolean(activeOf(list, "colead_clearance")),
    final: Boolean(final),
    cosign: Boolean(cosign),
    needsCosign,
    solo: Boolean(final) && (!needsCosign || Boolean(cosign)),
  };
}

// ---------------------------------------------------------------- actions

/**
 * Which signoffs this user could give or revoke for this intern right now,
 * and, for each one they can't give, why not. The same rules guard sign()
 * and revoke(); the page only uses this to decide what to show.
 */
function actionsFor(user, row, mods, list) {
  const sites = siteSupervisorIds(row.id);
  const isProgram = has(user, "program_supervisor") && row.program_supervisor_id === user.id;
  const isAssignedSite = has(user, "site_supervisor") && sites.includes(user.id);
  const out = {};

  const colead = { can: false, why: "" };
  if (!has(user, "site_supervisor")) colead.why = "Co-lead clearance is a site supervisor's call.";
  else if (activeOf(list, "colead_clearance")) colead.why = "Already cleared.";
  else if (!passedThrough(mods, COLEAD_AFTER_MODULE)) colead.why = `Opens once modules 1 to ${COLEAD_AFTER_MODULE} are passed.`;
  else colead.can = true;
  out.colead_clearance = colead;

  const final = { can: false, why: "" };
  if (!isProgram) final.why = row.program_supervisor_id ? "Only this intern's program supervisor signs this." : "This intern has no program supervisor assigned yet.";
  else if (activeOf(list, "final_competency")) final.why = "Already signed.";
  else if (!passedThrough(mods, FINAL_AFTER_MODULE)) final.why = `Opens once all ${FINAL_AFTER_MODULE} modules are passed.`;
  else if (CAPSTONE_REQUIRED_FOR_FINAL && !capstonePassed(row.id)) final.why = "Opens once the intern passes the capstone.";
  else if (blocksFinalSignoff(row.id)) final.why = "Opens once the intern finishes the completion attitudes check.";
  else final.can = true;
  out.final_competency = final;

  const cosign = { can: false, why: "" };
  if (row.require_azimuth_cosign !== 1) cosign.why = "Not required for this intern.";
  else if (!isAssignedSite) cosign.why = sites.length ? "Only an assigned site supervisor co-signs." : "No site supervisor is assigned to this intern yet.";
  else if (activeOf(list, "azimuth_cosign")) cosign.why = "Already co-signed.";
  else if (!activeOf(list, "final_competency")) cosign.why = "Comes after the program supervisor's final signoff.";
  else cosign.can = true;
  out.azimuth_cosign = cosign;

  // Revoking: whoever could give that kind of signoff, or admin.
  out.revoke = {
    colead_clearance: has(user, "site_supervisor", "admin"),
    final_competency: isProgram || has(user, "admin"),
    azimuth_cosign: has(user, "site_supervisor", "admin"),
  };
  return out;
}

function screened(fields) {
  const s = screenFields(fields);
  if (!s.ok) throw new LearnError("Identifier found", 422, { phi: s.hits, surface: "signoff" });
}

export function sign(user, internId, kind, note = "", { liveRoleplay = false } = {}) {
  const row = visible(user, internId);
  if (!SIGNOFF_LABELS[kind]) throw new LearnError("Unknown signoff.");
  const text = String(note ?? "").trim();
  if (text.length > NOTE_MAX) throw new LearnError(`Keep the note under ${NOTE_MAX} characters.`);
  screened({ note: text });
  const list = signoffs(row.id);
  const a = actionsFor(user, row, modulesFor(row.id), list)[kind];
  if (!a.can) throw new LearnError(a.why, 409);
  // Spec: the live roleplay with the program supervisor comes before their
  // signoff. Only true counts, so a missing or stringly value can't slip by.
  const final = kind === "final_competency";
  if (final && liveRoleplay !== true) throw new LearnError("Confirm you conducted the live roleplay with this intern.");
  const stored = final ? (text ? `${LIVE_ROLEPLAY_NOTE} ${text}` : LIVE_ROLEPLAY_NOTE) : text;
  const role = kind === "final_competency" ? "program_supervisor" : "site_supervisor";
  const id = Number(getDb().prepare("INSERT INTO signoffs (intern_id, kind, signer_id, signer_role, note) VALUES (?,?,?,?,?)")
    .run(row.id, kind, user.id, role, stored).lastInsertRowid);
  audit(`user:${user.id}`, "signoff_signed", { signoff: id, intern: row.id, kind, ...(final ? { liveRoleplay: true } : {}) });
  return { id };
}

export function revoke(user, signoffId, reason, internId = null) {
  const s = getDb().prepare("SELECT * FROM signoffs WHERE id = ?").get(Number(signoffId));
  if (!s || (internId != null && s.intern_id !== internId)) throw new LearnError("No such signoff.", 404);
  const row = visible(user, s.intern_id);
  if (s.revoked_at) throw new LearnError("Already revoked.", 409);
  const why = String(reason ?? "").trim();
  if (why.length < REASON_MIN) throw new LearnError("Say why it's being revoked, in a sentence.");
  if (why.length > NOTE_MAX) throw new LearnError(`Keep the reason under ${NOTE_MAX} characters.`);
  screened({ reason: why });
  const list = signoffs(row.id);
  if (!actionsFor(user, row, modulesFor(row.id), list).revoke[s.kind]) throw new LearnError("You can't revoke this signoff.", 403);
  const d = getDb();
  const stamp = new Date().toISOString();
  const revokeRow = d.prepare("UPDATE signoffs SET revoked_at = ?, revoked_by = ?, revoke_reason = ? WHERE id = ? AND revoked_at IS NULL");
  d.exec("BEGIN");
  try {
    revokeRow.run(stamp, user.id, why, s.id);
    // A co-sign countersigns one final signoff. If that signoff goes, so
    // does the co-sign, or it would silently carry over to the next one.
    const cosign = s.kind === "final_competency" ? activeOf(list, "azimuth_cosign") : null;
    if (cosign) revokeRow.run(stamp, user.id, "The final signoff it countersigned was revoked.", cosign.id);
    d.exec("COMMIT");
    audit(`user:${user.id}`, "signoff_revoked", { signoff: s.id, intern: row.id, kind: s.kind });
    if (cosign) audit(`user:${user.id}`, "signoff_revoked", { signoff: cosign.id, intern: row.id, kind: "azimuth_cosign", with: s.id });
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
  return { ok: true };
}

// ---------------------------------------------------------------- views

/** The dashboard list: every intern this user can see, with a summary line. */
export function internList(user, now = new Date()) {
  const ids = getDb().prepare(`SELECT u.id FROM users u JOIN user_roles r ON r.user_id = u.id AND r.role = 'intern'
    JOIN interns i ON i.user_id = u.id ORDER BY COALESCE(NULLIF(u.display_name, ''), u.email)`).all().map((r) => r.id);
  return ids.filter((id) => canSee(user, id)).map((id) => {
    const row = internRow(id);
    const mods = modulesFor(id);
    const reh = rehearsals(id);
    const lastReh = [...reh].reverse().find((r) => r.mean != null) || null;
    const ret = retention(id, now);
    return {
      id, name: row.display_name || row.email, email: row.email, status: row.status,
      passed: mods.filter((m) => m.state === "passed").length, modules: mods.length,
      current: mods.find((m) => m.state !== "passed" && m.state !== "locked")?.number ?? null,
      retention: ret.recentRate, due: ret.due,
      lastRehearsal: lastReh ? { mean: lastReh.mean, passed: lastReh.passed, at: lastReh.startedAt } : null,
      capstone: capstoneState(id),
      maintenance: (() => { const m = maintenanceView(id, now); return m ? { overdue: m.overdue, flagged: m.flagged } : null; })(),
      clearance: clearance(row, signoffs(id)),
    };
  });
}

/** One intern, everything the dashboard shows, and what this user may do. */
export function internDetail(user, internId, now = new Date()) {
  const row = visible(user, internId);
  const mods = modulesFor(row.id);
  const list = signoffs(row.id);
  return {
    intern: {
      id: row.id, name: row.display_name || row.email, email: row.email, status: row.status,
      programName: row.program_name, startDate: row.start_date,
      programSupervisor: nameOf(row.program_supervisor_id ? userById(row.program_supervisor_id) : null),
      siteSupervisors: siteSupervisorIds(row.id).map((id) => nameOf(userById(id))),
      requireCosign: row.require_azimuth_cosign === 1,
    },
    modules: mods,
    retention: retention(row.id, now),
    checkpoints: checkpoints(row.id),
    rehearsals: rehearsals(row.id),
    beliefs: attitudesHistory(row.id),
    capstone: capstoneSummary(row.id),
    maintenance: maintenanceView(row.id, now),
    signoffs: list,
    clearance: clearance(row, list),
    actions: actionsFor(user, row, mods, list),
    rules: { coleadAfter: COLEAD_AFTER_MODULE, finalAfter: FINAL_AFTER_MODULE, passMean: PASS_MEAN, failScore: FAIL_SCORE, checkpointPass: CHECKPOINT_PASS },
  };
}

/** A rehearsal transcript for supervision, hidden profile included. */
export function rehearsalForSupervisor(user, internId, rehearsalId) {
  const row = visible(user, internId);
  const r = getDb().prepare("SELECT * FROM rehearsals WHERE id = ? AND intern_id = ?").get(Number(rehearsalId), row.id);
  if (!r) throw new LearnError("No such rehearsal.", 404);
  const v = JSON.parse(getDb().prepare("SELECT payload_json FROM content WHERE id = ?").get(r.vignette_id).payload_json);
  const s = getDb().prepare("SELECT * FROM rehearsal_scores WHERE rehearsal_id = ? ORDER BY id DESC LIMIT 1").get(r.id);
  const scores = s ? JSON.parse(s.scores_json) : null;
  return {
    intern: { id: row.id, name: row.display_name || row.email },
    id: r.id, module: r.week, capstone: r.capstone_id || null, maintenance: r.week === MAINTENANCE_WEEK, skill: r.skill, skillLabel: SKILL_LABELS[r.skill] || r.skill, status: r.status,
    startedAt: r.started_at, endedAt: r.ended_at,
    vignette: { title: v.title, presenting: v.presenting, subtype: v.subtype, severity: v.severity, insight: v.insight, difficulty: v.difficulty, accommodation: v.accommodation, profile: v.profile },
    turns: getDb().prepare("SELECT role, body FROM rehearsal_turns WHERE rehearsal_id = ? ORDER BY id").all(r.id),
    result: s ? {
      scores, mean: meanOf(scores), passed: s.passed === 1,
      strengths: JSON.parse(s.strengths_json), misses: JSON.parse(s.misses_json), tryNext: s.try_next, model: s.grader_model,
    } : null,
  };
}

/** What an intern sees about their own clearance on their home page. */
export function ownClearance(internId) {
  const row = internRow(internId);
  return row ? clearance(row, signoffs(row.id)) : null;
}

// ---------------------------------------------------------------- admin

/** Admin: who supervises an intern, and whether an Azimuth co-sign is required. */
export function internAssignments() {
  const d = getDb();
  const people = (role) => d.prepare(`SELECT u.id, u.email, u.display_name FROM users u JOIN user_roles r ON r.user_id = u.id
    WHERE r.role = ? AND u.status != 'disabled' ORDER BY COALESCE(NULLIF(u.display_name, ''), u.email)`).all(role)
    .map((u) => ({ id: u.id, name: u.display_name || u.email }));
  return {
    interns: people("intern").map((u) => {
      const row = internRow(u.id);
      return { ...u, programSupervisorId: row?.program_supervisor_id ?? null, siteSupervisorIds: row ? siteSupervisorIds(u.id) : [], requireCosign: row ? row.require_azimuth_cosign === 1 : true };
    }),
    programSupervisors: people("program_supervisor"),
    siteSupervisors: people("site_supervisor"),
  };
}

export function assignIntern(adminId, { internId, programSupervisorId, siteSupervisorIds: sites, requireCosign }) {
  const row = internRow(internId);
  if (!row) throw new LearnError("No such intern.", 404);
  const ps = programSupervisorId == null || programSupervisorId === "" ? null : Number(programSupervisorId);
  if (ps != null && !rolesFor(ps).includes("program_supervisor")) throw new LearnError("That person isn't a program supervisor.");
  const siteIds = [...new Set((Array.isArray(sites) ? sites : []).map(Number))];
  if (siteIds.some((id) => !rolesFor(id).includes("site_supervisor"))) throw new LearnError("Everyone in the site supervisor list has to be a site supervisor.");
  if (typeof requireCosign !== "boolean") throw new LearnError("Say whether an Azimuth co-sign is required.");
  const d = getDb();
  d.exec("BEGIN");
  try {
    d.prepare("UPDATE interns SET program_supervisor_id = ?, require_azimuth_cosign = ? WHERE user_id = ?").run(ps, requireCosign ? 1 : 0, row.id);
    d.prepare("DELETE FROM intern_site_supervisors WHERE intern_id = ?").run(row.id);
    const ins = d.prepare("INSERT INTO intern_site_supervisors (intern_id, supervisor_id) VALUES (?, ?)");
    for (const id of siteIds) ins.run(row.id, id);
    d.exec("COMMIT");
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
  audit(`user:${adminId}`, "intern_assigned", { intern: row.id, programSupervisor: ps, siteSupervisors: siteIds, requireCosign });
  return { ok: true };
}
