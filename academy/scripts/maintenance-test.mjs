// Maintenance after final signoff, run offline (mock client and grader).
//
// What must hold:
// - Nothing before a final signoff; the clock starts at it and stops if it's
//   revoked. A new signoff starts a new cycle.
// - Review sets open at 30, 60 and 90 days, mix questions across modules,
//   hold the answers back until submitted, and can be done once.
// - One scored rehearsal a month, skills in turn, on the least rehearsed
//   subtype, scored on that skill's rubric, never touching module progress.
// - Overdue and low results are flagged, nothing is gated, and nothing new
//   comes due while the intern isn't active.
// - Supervisors see it without changing anything.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, done } from "./_harness.mjs";

delete process.env.ANTHROPIC_API_KEY;
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-mt-"));
process.env.DB_PATH = path.join(dir, "mt.sqlite");

const { getDb } = await import("../lib/db.js");
const { importCurriculum } = await import("../lib/curriculum.js");
const C = await import("../lib/content.js");
const L = await import("../lib/learn.js");
const R = await import("../lib/rehearsal.js");
const M = await import("../lib/maintenance.js");
const S = await import("../lib/supervision.js");
const { rolesFor } = await import("../lib/users.js");
const { REHEARSAL_SKILLS, SKILL_BY_MODULE } = await import("../lib/skills.js");

const d = getDb();
importCurriculum(JSON.parse(fs.readFileSync(path.join(here, "..", "content", "curriculum", "curriculum.json"), "utf8")));

function person(email, ...roles) {
  const id = Number(d.prepare("INSERT INTO users (email, status) VALUES (?, 'active')").run(email).lastInsertRowid);
  for (const r of roles) d.prepare("INSERT INTO user_roles (user_id, role) VALUES (?, ?)").run(id, r);
  if (roles.includes("intern")) d.prepare("INSERT INTO interns (user_id) VALUES (?)").run(id);
  return id;
}
const as = (id) => ({ id, roles: rolesFor(id) });
const lukas = person("lukas@azimuthocd.com", "site_supervisor", "admin");
const prof = person("prof@school.edu", "program_supervisor");
const ana = person("ana@school.edu", "intern");
const ben = person("ben@school.edu", "intern");
S.assignIntern(lukas, { internId: ana, programSupervisorId: prof, siteSupervisorIds: [lukas], requireCosign: true });

const rejects = async (fn, status, msg) => {
  try { await fn(); return false; } catch (e) { return e instanceof L.LearnError && (!status || e.status === status) && (!msg || msg.test(e.message)); }
};
const audits = (action) => d.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = ?").get(action).n;
const view = () => M.maintenanceView(ana);

// ---------------------------------------------------------------- content

// Three approved questions per module, answer always option 1.
const answerOf = new Map();
for (let n = 1; n <= 10; n++) {
  for (let k = 0; k < 3; k++) {
    const id = C.insertDraft({ type: "checkpoint_q", moduleNumber: n, ord: k, payload: { stem: `M${n} question ${k}?`, options: ["a", "b", "c"], answer: 1, rationale: "Because the client learns something new." } });
    C.approve(id, lukas);
    answerOf.set(id, 1);
  }
}
const anchors = { 1: "Missing or works against ERP.", 2: "Partly there.", 3: "Adequate for a trainee.", 4: "Skilled." };
const rubricIds = {};
for (const [n, skill] of Object.entries(SKILL_BY_MODULE)) {
  rubricIds[skill] = C.insertDraft({ type: "rubric", moduleNumber: Number(n), payload: {
    title: `${skill} rubric`, skill, items: [{ id: "specific", label: "Specific and collaborative", anchors }, { id: "new_learning", label: "Keeps the focus on new learning", anchors }],
  } });
  C.approve(rubricIds[skill], lukas);
}
const vignette = (subtype) => {
  const id = C.insertDraft({ type: "vignette", moduleNumber: 3, payload: {
    title: `${subtype} case`, subtype, difficulty: "seeks_reassurance", severity: "moderate", insight: "good", accommodation: "none",
    presenting: `An adult client describes ${subtype} doubts that take hours a day.`,
    profile: { obsessions: ["A doubt"], overt_rituals: ["Checking"], covert_rituals: ["Reviewing"], reassurance_style: "Asks", avoidance: ["Some places"], parent: "" },
  } });
  C.approve(id, lukas);
  return id;
};
const vCont = vignette("contamination");
// Never used, but the same subtype ana already practiced.
const vCont2 = vignette("contamination");
const vHarm = vignette("harm");
const vSex = vignette("sexual");
// Ana practiced a contamination case during training.
d.prepare("INSERT INTO rehearsals (intern_id, vignette_id, skill, week, status) VALUES (?, ?, 'symptom_mapping', 3, 'graded')").run(ana, vCont);
for (const m of d.prepare("SELECT id FROM modules").all()) {
  d.prepare("INSERT INTO module_progress (intern_id, module_id, state, checkpoint_best, rehearsal_best) VALUES (?, ?, 'passed', 0.9, NULL)").run(ana, m.id);
}
const progress = () => JSON.stringify(d.prepare("SELECT * FROM module_progress WHERE intern_id = ? ORDER BY module_id").all(ana));
const progressBefore = progress();

// ---------------------------------------------------------------- before signoff

check("nothing before the final signoff", view() === null && M.maintenanceDue(ana) === null);
check("no set can be opened", await rejects(() => M.openSet(ana, 1), 403));
check("no monthly rehearsal", await rejects(() => M.startMonthly(ana), 403));
// Co-lead clearance doesn't start it either.
d.prepare("INSERT INTO signoffs (intern_id, kind, signer_id, signer_role) VALUES (?, 'colead_clearance', ?, 'site_supervisor')").run(ana, lukas);
check("co-lead clearance doesn't start the clock", view() === null);

const signoff = Number(d.prepare("INSERT INTO signoffs (intern_id, kind, signer_id, signer_role, note) VALUES (?, 'final_competency', ?, 'program_supervisor', 'Live roleplay conducted.')").run(ana, prof).lastInsertRowid);
// Time passing: every stored time moves back together, so "now" is later.
let elapsed = 0;
const advance = (days) => {
  const by = `-${days} days`;
  d.prepare("UPDATE signoffs SET created_at = datetime(created_at, ?)").run(by);
  d.prepare("UPDATE rehearsals SET started_at = datetime(started_at, ?)").run(by);
  elapsed += days;
};
const advanceTo = (days) => advance(days - elapsed);

// ---------------------------------------------------------------- day 0

let v = view();
check("the clock starts at the signoff", v && v.days === 0 && v.active);
check("three sets at 30, 60 and 90 days, none open yet", v.sets.map((s) => `${s.day}:${s.state}`).join() === "30:upcoming,60:upcoming,90:upcoming");
check("month 1 practices the first skill", v.thisMonth.month === 1 && v.thisMonth.skill === REHEARSAL_SKILLS[0] && v.thisMonth.state === "open" && v.thisMonth.ready);
check("skills come in turn and start again after the eighth", M.skillForMonth(2) === REHEARSAL_SKILLS[1] && M.skillForMonth(9) === REHEARSAL_SKILLS[0]);
check("a set can't be opened early", await rejects(() => M.openSet(ana, 1), 409));
check("the home page shows the monthly rehearsal", M.maintenanceDue(ana).monthly && M.maintenanceDue(ana).sets.length === 0);
check("nothing overdue or flagged", !v.overdue && !v.flagged);

// ---------------------------------------------------------------- day 31

advanceTo(31);
v = view();
check("at 31 days, set 1 opens", v.sets[0].state === "open" && v.sets[1].state === "upcoming");
check("month 2 has started, with the second skill", v.thisMonth.month === 2 && v.thisMonth.skill === REHEARSAL_SKILLS[1]);
check("month 1 wasn't done, but isn't overdue inside the grace period", v.months[0].state === "missed" && !v.months[0].overdue && !v.overdue);
check("an unknown set is missing", await rejects(() => M.openSet(ana, 4), 404));

const set1 = M.openSet(ana, 1);
check("a set is 20 questions, 2 from each module", set1.items.length === 20 && new Set(set1.items.map((i) => i.moduleNumber)).size === 10);
check("no two in a row from the same module", set1.items.every((it, i) => i === 0 || it.moduleNumber !== set1.items[i - 1].moduleNumber));
check("answers and rationales stay on the server", !/"answer"|rationale|learns something new/.test(JSON.stringify(set1)));
check("opening it again gives the same questions, audited once", M.openSet(ana, 1).items.map((i) => i.id).join() === set1.items.map((i) => i.id).join() && audits("maintenance_set_opened") === 1);
const all = Object.fromEntries(set1.items.map((i) => [i.id, 1]));
check("every question must be answered", await rejects(() => M.submitSet(ana, 1, { [set1.items[0].id]: 1 }), 400, /every question/));
check("an answer must be one of the options", await rejects(() => M.submitSet(ana, 1, { ...all, [set1.items[0].id]: 7 }), 400));
// Four wrong: 80%, under the 85% flag.
const four = { ...all };
for (const it of set1.items.slice(0, 4)) four[it.id] = 0;
const res = M.submitSet(ana, 1, four);
check("it's scored", res.right === 16 && res.total === 20 && Math.abs(res.score - 0.8) < 1e-9);
check("results show the right answers", res.items.every((it) => it.answerText === "b" && it.rationale));
check("it can only be done once", await rejects(() => M.submitSet(ana, 1, all), 409) && await rejects(() => M.openSet(ana, 1), 409));
check("a low set is flagged", view().sets[0].flagged && view().flagged);
check("submitting is audited", audits("maintenance_set_submitted") === 1);
check("set 2 isn't open at 31 days", await rejects(() => M.openSet(ana, 2), 409));

// Monthly rehearsal, month 2.
const good = [
  "Thanks for coming in. What's been happening since we last met?",
  "What kinds of doubts have been showing up this week?",
  "When that happens, what do you do, out loud or in your head?",
  "Do you go back over it in your mind afterward?",
  "What have you been avoiding lately?",
  "What would you like to try before next time?",
];
const m2 = M.startMonthly(ana);
const m2row = d.prepare("SELECT * FROM rehearsals WHERE id = ?").get(m2.id);
check("the monthly rehearsal is a week 12 rehearsal with this month's skill", m2row.week === M.MAINTENANCE_WEEK && m2row.skill === REHEARSAL_SKILLS[1]);
check("it's on a subtype the intern hasn't rehearsed, over an unused case of a familiar one", m2row.vignette_id === vHarm && vCont2 < vHarm);
check("starting again returns the running session", M.startMonthly(ana).id === m2.id);
check("its view leads back to maintenance", R.rehearsalView(ana, m2.id).back.href === "/learn/maintenance" && R.rehearsalView(ana, m2.id).maintenance);
for (const t of good) await R.sendTurn(ana, m2.id, t);
const g = await R.endRehearsal(ana, m2.id);
check("it's graded", g.graded && g.passed);
check("on that skill's rubric", d.prepare("SELECT rubric_id FROM rehearsal_scores WHERE rehearsal_id = ?").get(m2.id).rubric_id === rubricIds[REHEARSAL_SKILLS[1]]);
check("module progress doesn't move", progress() === progressBefore);
check("it doesn't show in the module's own rehearsals", R.rehearsalOffer(ana, 3).past.every((p) => p.id !== m2.id));
check("month 2 is done, and another can't start this month", view().thisMonth.state === "done" && await rejects(() => M.startMonthly(ana), 409));
check("the home page has nothing left due", M.maintenanceDue(ana).sets.length === 0 && M.maintenanceDue(ana).monthly === null);

// ---------------------------------------------------------------- day 75

advanceTo(75);
v = view();
check("at 75 days, set 2 opens", v.sets[1].state === "open" && v.sets[2].state === "upcoming");
check("month 3, third skill", v.thisMonth.month === 3 && v.thisMonth.skill === REHEARSAL_SKILLS[2]);
check("month 2's rehearsal still counts for month 2", v.months[1].graded?.id === m2.id);
check("month 1 is now overdue", v.months[0].overdue && v.overdue);
const set2 = M.openSet(ana, 2);
const used1 = new Set(set1.items.map((i) => i.id));
check("set 2 uses the questions set 1 didn't first", set2.items.filter((i) => !used1.has(i.id)).length === 10);
const m3 = M.startMonthly(ana);
check("the next month brings the next least rehearsed subtype", d.prepare("SELECT vignette_id FROM rehearsals WHERE id = ?").get(m3.id).vignette_id === vSex);

// Reassuring the client fails it, and a fail is flagged.
for (const t of [...good.slice(0, 5), "Honestly, it's safe. You're fine."]) await R.sendTurn(ana, m3.id, t);
const g3 = await R.endRehearsal(ana, m3.id);
check("a failed monthly rehearsal is flagged, a passed one isn't, nothing more", g3.graded && !g3.passed && view().months[2].flagged && !view().months[1].flagged && progress() === progressBefore);

// A question retired after the set opened drops out instead of breaking it.
const gone = set2.items[0].id;
C.retire(gone, lukas, "Rewritten.");
const res2 = M.submitSet(ana, 2, Object.fromEntries(set2.items.map((i) => [i.id, 1])));
check("a retired question drops out of the score", res2.total === 19 && res2.score === 1);

// ---------------------------------------------------------------- supervisors

const snapshot = () => JSON.stringify([d.prepare("SELECT * FROM maintenance_reviews ORDER BY id").all(), d.prepare("SELECT * FROM rehearsals ORDER BY id").all()]);
const before = snapshot();
const det = S.internDetail(as(prof), ana);
check("the program supervisor sees maintenance", det.maintenance.sets[0].score === 0.8 && det.maintenance.months.length === 3);
check("monthly rehearsals are marked in the rehearsal list", det.rehearsals.find((r) => r.id === m2.id)?.maintenance === true);
check("the list flags overdue and low results", (() => { const i = S.internList(as(prof)).find((x) => x.id === ana); return i.maintenance.overdue && i.maintenance.flagged; })());
check("looking changes nothing", snapshot() === before);
check("an intern without a signoff has none", S.internDetail(as(lukas), ben).maintenance === null);

// ---------------------------------------------------------------- not active

advanceTo(92);
check("at 92 days, set 3 opens", view().sets[2].state === "open");
d.prepare("UPDATE interns SET status = 'paused' WHERE user_id = ?").run(ana);
v = view();
check("a paused intern has nothing overdue", !v.active && !v.overdue && v.months[0].overdue === false);
check("and nothing new can be started", await rejects(() => M.openSet(ana, 3), 409) && await rejects(() => M.startMonthly(ana), 409));
check("nothing shows as due at home", M.maintenanceDue(ana) === null);
d.prepare("UPDATE interns SET status = 'active' WHERE user_id = ?").run(ana);

// ---------------------------------------------------------------- revoked and re-signed

d.prepare("UPDATE signoffs SET revoked_at = datetime('now'), revoked_by = ?, revoke_reason = 'Needs another roleplay.' WHERE id = ?").run(prof, signoff);
check("revoking the final signoff stops maintenance", view() === null && await rejects(() => M.startMonthly(ana), 403));
advance(1);
const again = Number(d.prepare("INSERT INTO signoffs (intern_id, kind, signer_id, signer_role) VALUES (?, 'final_competency', ?, 'program_supervisor')").run(ana, prof).lastInsertRowid);
advance(1);
v = view();
check("a new signoff starts a new cycle", v.days === 1 && v.sets.every((s) => s.state === "upcoming") && v.months.length === 1);
check("the old cycle's rehearsals don't count in the new one", v.months[0].sessions.length === 0);
check("the old cycle's rows are kept", d.prepare("SELECT COUNT(*) AS n FROM maintenance_reviews WHERE signoff_id = ?").get(signoff).n === 2);

R.testHooks.clientReply = null;
done("maintenance");
