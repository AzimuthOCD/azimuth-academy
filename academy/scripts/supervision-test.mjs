// Supervisor dashboard and signoff, offline.
//
// What must hold:
// - A program supervisor sees only their own interns; site supervisors and
//   admin see everyone. An intern you can't see reads as missing.
// - Looking at an intern changes nothing about their progress.
// - Co-lead clearance is a site supervisor's, after modules 1 to 6. Final
//   competency is the assigned program supervisor's alone, after all 10 and
//   the capstone, and only with the live roleplay box ticked. The
//   co-sign is an assigned site supervisor's, after the final signoff.
// - Solo clearance needs the final signoff, plus the co-sign when required.
// - Revoking needs a reason, keeps the row, and revoking a final signoff
//   takes its co-sign with it. Everything is audited.
// - Notes and reasons go through the identifier screen.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, done } from "./_harness.mjs";

delete process.env.ANTHROPIC_API_KEY;
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-sup-"));
process.env.DB_PATH = path.join(dir, "sup.sqlite");

const { getDb } = await import("../lib/db.js");
const { importCurriculum } = await import("../lib/curriculum.js");
const { LearnError } = await import("../lib/learn.js");
const S = await import("../lib/supervision.js");
const { rolesFor } = await import("../lib/users.js");

const d = getDb();
importCurriculum(JSON.parse(fs.readFileSync(path.join(here, "..", "content", "curriculum", "curriculum.json"), "utf8")));

function person(email, ...roles) {
  const id = Number(d.prepare("INSERT INTO users (email, status) VALUES (?, 'active')").run(email).lastInsertRowid);
  for (const r of roles) d.prepare("INSERT INTO user_roles (user_id, role) VALUES (?, ?)").run(id, r);
  if (roles.includes("intern")) d.prepare("INSERT INTO interns (user_id) VALUES (?)").run(id);
  return id;
}
const as = (id) => ({ id, roles: rolesFor(id) });

const lukas = as(person("lukas@azimuthocd.com", "site_supervisor", "admin"));
const ann = as(person("ann@azimuthocd.com", "site_supervisor"));
const admin = as(person("ops@azimuthocd.com", "admin"));
const prof = as(person("prof@school.edu", "program_supervisor"));
const other = as(person("other@school.edu", "program_supervisor"));
const both = as(person("dual@azimuthocd.com", "site_supervisor", "program_supervisor"));
const ana = person("ana@school.edu", "intern");
const ben = person("ben@school.edu", "intern");
const anaUser = as(ana);

const rejects = (fn, status, phi) => {
  try { fn(); return false; } catch (e) { return e instanceof LearnError && (!status || e.status === status) && (!phi || e.phi.length > 0); }
};
const why = (fn) => { try { fn(); return ""; } catch (e) { return e.message; } };
// A passed capstone, as lib/capstone.js leaves it. Its own suite covers how
// one gets there.
const caseId = Number(d.prepare("INSERT INTO content (type, status, payload_json) VALUES ('vignette', 'approved', ?)").run(JSON.stringify({
  title: "Case", subtype: "harm", presenting: "An adult with harm doubts.", severity: "moderate", insight: "good", difficulty: "seeks_reassurance", accommodation: "none",
  profile: { obsessions: ["Harming someone"], overt_rituals: [], covert_rituals: ["Reviewing"], reassurance_style: "Asks", avoidance: ["Knives"] },
})).lastInsertRowid);
const passCapstone = (intern) => d.prepare("INSERT INTO capstones (intern_id, vignette_id, status, passed_at) VALUES (?, ?, 'passed', datetime('now'))").run(intern, caseId);
const ok = { liveRoleplay: true };
const passModules = (intern, through) => {
  for (const m of d.prepare("SELECT id FROM modules WHERE number <= ?").all(through)) {
    d.prepare(`INSERT INTO module_progress (intern_id, module_id, state, checkpoint_best, passed_at) VALUES (?, ?, 'passed', 0.9, datetime('now'))
      ON CONFLICT(intern_id, module_id) DO UPDATE SET state = 'passed'`).run(intern, m.id);
  }
};
const audits = (action) => d.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = ?").get(action).n;
const signoffRows = () => d.prepare("SELECT COUNT(*) AS n FROM signoffs").get().n;

// ---------------------------------------------------------------- assignment

check("assigning a non program supervisor is refused", rejects(() => S.assignIntern(admin.id, { internId: ana, programSupervisorId: ann.id, siteSupervisorIds: [], requireCosign: true })));
check("a site supervisor list with a non site supervisor is refused", rejects(() => S.assignIntern(admin.id, { internId: ana, programSupervisorId: prof.id, siteSupervisorIds: [prof.id], requireCosign: true })));
check("requireCosign has to be said", rejects(() => S.assignIntern(admin.id, { internId: ana, programSupervisorId: prof.id, siteSupervisorIds: [], requireCosign: "yes" })));
check("assigning a non intern is refused", rejects(() => S.assignIntern(admin.id, { internId: prof.id, programSupervisorId: null, siteSupervisorIds: [], requireCosign: true }), 404));
S.assignIntern(admin.id, { internId: ana, programSupervisorId: prof.id, siteSupervisorIds: [lukas.id, ann.id], requireCosign: true });
S.assignIntern(admin.id, { internId: ana, programSupervisorId: prof.id, siteSupervisorIds: [lukas.id], requireCosign: true });
check("assignment replaces the site supervisor list", JSON.stringify(S.internAssignments().interns.find((i) => i.id === ana).siteSupervisorIds) === JSON.stringify([lukas.id]));
check("assignments are audited", audits("intern_assigned") === 2);
check("the admin list offers program and site supervisors", S.internAssignments().programSupervisors.length === 3 && S.internAssignments().siteSupervisors.length === 3);

// ---------------------------------------------------------------- visibility

const ids = (u) => S.internList(u).map((i) => i.id);
check("the assigned program supervisor sees their intern only", JSON.stringify(ids(prof)) === JSON.stringify([ana]));
check("another program supervisor sees no one", ids(other).length === 0);
check("a site supervisor sees every intern", ids(ann).length === 2);
check("someone with both roles sees every intern", ids(both).length === 2);
check("admin sees every intern", ids(admin).length === 2);
check("an unassigned program supervisor gets 404 for the intern", rejects(() => S.internDetail(other, ana), 404));
check("the program supervisor gets 404 for an intern who isn't theirs", rejects(() => S.internDetail(prof, ben), 404));
check("an intern can't open the dashboard for anyone", rejects(() => S.internDetail(anaUser, ana), 404));
check("a non intern id reads as missing", rejects(() => S.internDetail(lukas, prof.id), 404));

const before = d.prepare("SELECT COUNT(*) AS n FROM module_progress").get().n;
const view = S.internDetail(prof, ana);
S.internList(lukas);
check("looking changes no progress rows", d.prepare("SELECT COUNT(*) AS n FROM module_progress").get().n === before);
check("an untouched intern shows every module locked", view.modules.length === 10 && view.modules.every((m) => m.state === "locked"));
check("the detail names the supervisors", view.intern.programSupervisor === "prof@school.edu" && view.intern.siteSupervisors.length === 1);

// ---------------------------------------------------------------- co-lead

check("co-lead is closed before module 6", /modules 1 to 6/.test(S.internDetail(lukas, ana).actions.colead_clearance.why));
check("signing it early is refused", rejects(() => S.sign(lukas, ana, "colead_clearance"), 409));
passModules(ana, 5);
check("five modules isn't enough", rejects(() => S.sign(lukas, ana, "colead_clearance"), 409));
passModules(ana, 6);
check("a program supervisor can't give co-lead clearance", rejects(() => S.sign(prof, ana, "colead_clearance"), 409));
check("admin alone can't give it either", rejects(() => S.sign(admin, ana, "colead_clearance"), 409));
check("an unassigned site supervisor can (any site supervisor clears co-lead)", S.internDetail(ann, ana).actions.colead_clearance.can);
const colead = S.sign(lukas, ana, "colead_clearance", "Solid hierarchy work in rehearsal.");
check("co-lead clearance signed and audited", colead.id > 0 && audits("signoff_signed") === 1);
check("it can't be signed twice", rejects(() => S.sign(ann, ana, "colead_clearance"), 409));
check("the intern sees co-lead clearance", S.ownClearance(ana).colead && !S.ownClearance(ana).solo);

// ---------------------------------------------------------------- final and co-sign

check("final is closed before module 10", /all 10 modules/.test(S.internDetail(prof, ana).actions.final_competency.why));
passModules(ana, 10);
check("a site supervisor can't sign final competency", rejects(() => S.sign(lukas, ana, "final_competency", "", ok), 409));
check("a site supervisor who is also some other intern's program supervisor can't sign final", rejects(() => S.sign(both, ana, "final_competency", "", ok), 409));
check("another program supervisor can't even see the intern", rejects(() => S.sign(other, ana, "final_competency", "", ok), 404));
check("after module 10, final waits for the capstone", /passes the capstone/.test(S.internDetail(prof, ana).actions.final_competency.why));
check("signing before the capstone is refused", rejects(() => S.sign(prof, ana, "final_competency", "", ok), 409));
d.prepare("INSERT INTO capstones (intern_id, vignette_id) VALUES (?, ?)").run(ana, caseId);
check("a capstone still in progress doesn't open it", rejects(() => S.sign(prof, ana, "final_competency", "", ok), 409));
d.prepare("UPDATE capstones SET status = 'passed' WHERE intern_id = ?").run(ana);
check("a passed capstone opens it", S.internDetail(prof, ana).actions.final_competency.can);
check("the dashboard shows the capstone", S.internDetail(prof, ana).capstone?.status === "passed" && S.internList(prof).find((i) => i.id === ana).capstone === "passed");
check("signing without the live roleplay box is refused", rejects(() => S.sign(prof, ana, "final_competency"), 400));
check("only true counts as ticked", rejects(() => S.sign(prof, ana, "final_competency", "", { liveRoleplay: "true" }), 400));
check("the co-sign waits for the final signoff", /final signoff/.test(S.internDetail(lukas, ana).actions.azimuth_cosign.why));
const final = S.sign(prof, ana, "final_competency", "Strong exposure work in the roleplay.", ok);
check("the program supervisor signs final competency", final.id > 0);
const finalRow = d.prepare("SELECT note FROM signoffs WHERE id = ?").get(final.id);
check("the stored note leads with the roleplay confirmation", finalRow.note === `${S.LIVE_ROLEPLAY_NOTE} Strong exposure work in the roleplay.`, finalRow.note);
check("the audit records the confirmation", JSON.parse(d.prepare("SELECT detail FROM audit_log WHERE action = 'signoff_signed' ORDER BY id DESC LIMIT 1").get().detail).liveRoleplay === true);
check("the signer role is recorded", d.prepare("SELECT signer_role FROM signoffs WHERE id = ?").get(final.id).signer_role === "program_supervisor");
check("final without the required co-sign isn't solo clearance", !S.ownClearance(ana).solo && S.ownClearance(ana).final);
check("an unassigned site supervisor can't co-sign", rejects(() => S.sign(ann, ana, "azimuth_cosign"), 409));
check("the program supervisor can't co-sign", rejects(() => S.sign(prof, ana, "azimuth_cosign"), 409));
const cosign = S.sign(lukas, ana, "azimuth_cosign");
check("the assigned site supervisor co-signs, and the intern is cleared solo", cosign.id > 0 && S.ownClearance(ana).solo);

// ---------------------------------------------------------------- revoking

check("a revoke needs a reason", rejects(() => S.revoke(lukas, colead.id, "")));
check("a too short reason is refused", rejects(() => S.revoke(lukas, colead.id, "no")));
check("a program supervisor can't revoke co-lead clearance", rejects(() => S.revoke(prof, colead.id, "Not ready for co-leading yet."), 403));
check("a signoff named under another intern is missing", rejects(() => S.revoke(lukas, colead.id, "Not ready for co-leading yet.", ben), 404));
check("a site supervisor can't revoke final competency", rejects(() => S.revoke(ann, final.id, "Needs another live roleplay first."), 403));
const n0 = signoffRows();
S.revoke(prof, final.id, "Needs another live roleplay first.");
const rows = d.prepare("SELECT * FROM signoffs WHERE id IN (?, ?)").all(final.id, cosign.id);
check("revoking keeps the rows", signoffRows() === n0);
check("revoking final also revokes its co-sign", rows.every((r) => r.revoked_at && r.revoked_by === prof.id));
check("the co-sign says why it went", /countersigned was revoked/.test(rows.find((r) => r.id === cosign.id).revoke_reason));
check("solo clearance is gone", !S.ownClearance(ana).solo && !S.ownClearance(ana).final);
check("each revocation is audited", audits("signoff_revoked") === 2);
check("revoking twice is refused", rejects(() => S.revoke(prof, final.id, "Needs another live roleplay first."), 409));
check("final can be signed again after a revoke", S.sign(prof, ana, "final_competency", "", ok).id > 0);
check("with no note, the stored note is the confirmation alone", d.prepare("SELECT note FROM signoffs WHERE kind = 'final_competency' ORDER BY id DESC LIMIT 1").get().note === S.LIVE_ROLEPLAY_NOTE);
check("history shows every signoff, revoked ones included", S.internDetail(lukas, ana).signoffs.length === 4);
check("admin can revoke co-lead clearance", (S.revoke(admin, colead.id, "Recorded on the wrong intern."), !S.ownClearance(ana).colead));

// Co-sign not required: final alone is solo clearance.
passModules(ben, 10);
passCapstone(ben);
S.assignIntern(admin.id, { internId: ben, programSupervisorId: prof.id, siteSupervisorIds: [], requireCosign: false });
check("without a site supervisor and no co-sign required, the co-sign isn't offered", /Not required/.test(S.internDetail(lukas, ben).actions.azimuth_cosign.why));
const benFinal = S.sign(prof, ben, "final_competency", "", ok).id;
check("with no co-sign required, final alone clears solo", S.ownClearance(ben).solo);

// ---------------------------------------------------------------- identifiers

const n1 = signoffRows();
check("a note with a name is blocked", rejects(() => S.sign(lukas, ben, "colead_clearance", "Did great with John Smith's case."), 422, true));
check("a reason with a phone number is blocked", rejects(() => S.revoke(prof, benFinal, "Call 512-555-0199 about it before signing."), 422, true));
check("nothing was stored", signoffRows() === n1 && !d.prepare("SELECT revoked_at FROM signoffs WHERE id = ?").get(benFinal).revoked_at);
check("a long note is refused", rejects(() => S.sign(lukas, ben, "colead_clearance", "x".repeat(S.NOTE_MAX + 1))));

// ---------------------------------------------------------------- the numbers

const now = new Date("2026-12-12T18:00:00Z");
const content = Number(d.prepare("SELECT id FROM content WHERE type = 'chunk' LIMIT 1").get().id);
const log = d.prepare(`INSERT INTO review_logs (intern_id, content_id, rating, state, due, stability, difficulty, elapsed_days, last_elapsed_days, scheduled_days, reviewed_at)
  VALUES (?, ?, ?, 2, ?, 1, 5, 1, 1, 1, ?)`);
log.run(ben, content, 3, now.toISOString(), "2026-12-10T10:00:00Z");
log.run(ben, content, 3, now.toISOString(), "2026-12-11T10:00:00Z");
log.run(ben, content, 1, now.toISOString(), "2026-12-11T11:00:00Z");
log.run(ben, content, 1, now.toISOString(), "2026-09-01T10:00:00Z");
d.prepare(`INSERT INTO fsrs_cards (intern_id, content_id, due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses, state)
  VALUES (?, ?, ?, 1, 5, 0, 1, 1, 0, 2)`).run(ben, content, "2026-12-12T00:00:00Z");
const ret = S.internDetail(lukas, ben, now).retention;
check("recent retention counts only the window", ret.recentReviews === 3 && Math.abs(ret.recentRate - 2 / 3) < 1e-9, ret);
check("all time retention counts everything", ret.allReviews === 4 && ret.allRate === 0.5);
check("due cards are counted", ret.cards === 1 && ret.due === 1);
check("an intern with no reviews has no rate", S.internDetail(lukas, ana, now).retention.recentRate === null);

const qs = d.prepare("SELECT id FROM content WHERE module_id = (SELECT id FROM modules WHERE number = 1) LIMIT 4").all().map((r) => r.id);
const att = d.prepare("INSERT INTO attempts (intern_id, content_id, context, response, correct, created_at) VALUES (?, ?, 'checkpoint', '0', ?, ?)");
qs.forEach((q, i) => att.run(ben, q, i < 3 ? 1 : 0, "2026-12-01 10:00:00"));
qs.forEach((q) => att.run(ben, q, 1, "2026-12-02 10:00:00"));
const cps = S.internDetail(lukas, ben).checkpoints;
check("checkpoint submissions are grouped and scored", cps.length === 2 && cps[0].score === 0.75 && !cps[0].passed && cps[1].passed, cps);

// A rehearsal to review.
const vig = Number(d.prepare("INSERT INTO content (type, status, module_id, payload_json) VALUES ('vignette', 'approved', (SELECT id FROM modules WHERE number = 3), ?)").run(JSON.stringify({
  title: "Door handles", subtype: "contamination", presenting: "An adult client with contamination fears.", difficulty: "negotiates", severity: "moderate", insight: "good", accommodation: "none",
  profile: { obsessions: ["Germs"], overt_rituals: ["Washing"], covert_rituals: [], reassurance_style: "Asks", avoidance: [] },
})).lastInsertRowid);
const rub = Number(d.prepare("INSERT INTO content (type, status, module_id, payload_json) VALUES ('rubric', 'approved', (SELECT id FROM modules WHERE number = 3), '{}')").run().lastInsertRowid);
const reh = Number(d.prepare("INSERT INTO rehearsals (intern_id, vignette_id, skill, week, status) VALUES (?, ?, 'symptom_mapping', 3, 'graded')").run(ben, vig).lastInsertRowid);
d.prepare("INSERT INTO rehearsal_turns (rehearsal_id, role, body) VALUES (?, 'intern', 'What brings you in?'), (?, 'client', 'Germs.')").run(reh, reh);
d.prepare(`INSERT INTO rehearsal_scores (rehearsal_id, rubric_id, scores_json, strengths_json, misses_json, try_next, passed, grader_model)
  VALUES (?, ?, ?, '[]', '[]', 'Ask about covert rituals.', 0, 'claude-sonnet-5-5')`).run(reh, rub, JSON.stringify([{ id: "a", label: "A", score: 4, rationale: "" }, { id: "b", label: "B", score: 1, rationale: "" }]));
const list = S.internDetail(lukas, ben).rehearsals;
check("rehearsals list with mean and result", list.length === 1 && list[0].mean === 2.5 && list[0].passed === false && list[0].internTurns === 1);
const rv = S.rehearsalForSupervisor(prof, ben, reh);
check("the supervisor sees the transcript, profile and grade", rv.turns.length === 2 && rv.vignette.profile.obsessions[0] === "Germs" && rv.result.tryNext === "Ask about covert rituals.");
check("a rehearsal under the wrong intern is missing", rejects(() => S.rehearsalForSupervisor(lukas, ana, reh), 404));
check("an unassigned program supervisor can't read it", rejects(() => S.rehearsalForSupervisor(other, ben, reh), 404));
const row = S.internList(prof).find((i) => i.id === ben);
check("the list shows progress and the last scored rehearsal", row.passed === 10 && row.lastRehearsal?.mean === 2.5 && row.clearance.solo);

// ---------------------------------------------------------------- proxy

process.env.SESSION_SECRET = "x".repeat(40);
const { register } = await import("node:module");
register("data:text/javascript," + encodeURIComponent(
  "export async function resolve(s, c, n) { return n(s === 'next/server' ? 'next/server.js' : s, c); }"
), import.meta.url);
const { proxy } = await import("../proxy.js");
const { issueSession, SESSION_COOKIE } = await import("../lib/session.js");
const { NextRequest } = await import("next/server");
const req = (p, roles) => new NextRequest(new URL(p, "http://localhost:3000"), { headers: roles ? { cookie: `${SESSION_COOKIE}=${issueSession(1, roles)}` } : {} });
const passes = (res) => res.status === 200 && res.headers.get("x-middleware-next") === "1";
check("an intern is kept off /supervise", !passes(proxy(req("/supervise", ["intern"]))));
check("an intern gets 403 from the supervise API", proxy(req("/api/supervise/1", ["intern"])).status === 403);
check("a program supervisor reaches /supervise", passes(proxy(req("/supervise/2", ["program_supervisor"]))));
check("a site supervisor reaches the supervise API", passes(proxy(req("/api/supervise/2", ["site_supervisor"]))));
check("admin reaches /supervise", passes(proxy(req("/supervise", ["admin"]))));
check("anonymous /supervise goes to login", proxy(req("/supervise")).headers.get("location")?.endsWith("/login"));
check("/supervisees is not caught by the prefix", passes(proxy(req("/supervisees", ["intern"]))));
check("the assignment API stays admin only", proxy(req("/api/admin/interns", ["site_supervisor"])).status === 403);

fs.rmSync(dir, { recursive: true, force: true });
done("supervision");
