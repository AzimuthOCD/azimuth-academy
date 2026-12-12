// Week 11 capstone, run offline (mock client and grader).
//
// What must hold:
// - It opens only after modules 1 to 10 are passed, and only when every
//   stage's rubric and at least one case are approved.
// - One client for the whole capstone, picked as the case this intern has
//   rehearsed least.
// - Stages open in order. Each session is scored on that skill's approved
//   rubric with the usual pass rule, and counts toward the capstone, never
//   the module. A failed stage is redone on its own.
// - The client is told it's partway through treatment.
// - The formulation is screened, checked, never scored, and every version is
//   kept. The hidden profile stays hidden until the capstone is passed.
// - The capstone passes once every stage has, and then it's read only.
// - Supervisors see it all without changing anything; other interns can't.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, done } from "./_harness.mjs";

delete process.env.ANTHROPIC_API_KEY;
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-cap-"));
process.env.DB_PATH = path.join(dir, "cap.sqlite");

const { getDb } = await import("../lib/db.js");
const { importCurriculum } = await import("../lib/curriculum.js");
const C = await import("../lib/content.js");
const L = await import("../lib/learn.js");
const R = await import("../lib/rehearsal.js");
const K = await import("../lib/capstone.js");
const S = await import("../lib/supervision.js");
const { rolesFor } = await import("../lib/users.js");
const { SKILL_BY_MODULE } = await import("../lib/skills.js");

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
const other = person("other@school.edu", "program_supervisor");
const ana = person("ana@school.edu", "intern");
const ben = person("ben@school.edu", "intern");
S.assignIntern(lukas, { internId: ana, programSupervisorId: prof, siteSupervisorIds: [lukas], requireCosign: true });

const rejects = async (fn, status, phi) => {
  try { await fn(); return false; } catch (e) { return e instanceof L.LearnError && (!status || e.status === status) && (!phi || e.phi.length > 0); }
};
const audits = (action) => d.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = ?").get(action).n;
const passModules = (intern, through) => {
  for (const m of d.prepare("SELECT id FROM modules WHERE number <= ?").all(through)) {
    d.prepare(`INSERT INTO module_progress (intern_id, module_id, state, checkpoint_best, rehearsal_best, passed_at) VALUES (?, ?, 'passed', 0.9, NULL, datetime('now'))
      ON CONFLICT(intern_id, module_id) DO UPDATE SET state = 'passed'`).run(intern, m.id);
  }
};
const stage = (intern, key) => K.capstoneView(intern).capstone.stages.find((s) => s.key === key);

// ---------------------------------------------------------------- content

const anchors = { 1: "Missing or works against ERP.", 2: "Partly there.", 3: "Adequate for a trainee.", 4: "Skilled." };
const rubric = (n, skill) => C.insertDraft({ type: "rubric", moduleNumber: n, payload: {
  title: `${skill} rubric`, skill,
  items: [
    { id: "specific", label: "Specific and collaborative", anchors },
    { id: "new_learning", label: "Keeps the focus on new learning", anchors },
  ],
} });
const rubrics = { 3: rubric(3, "symptom_mapping"), 4: rubric(4, "hierarchy_building"), 5: rubric(5, "running_exposure"), 10: rubric(10, "relapse_prevention") };
const vignette = (subtype, n) => C.insertDraft({ type: "vignette", moduleNumber: n, payload: {
  title: `${subtype} case`, subtype, difficulty: "seeks_reassurance", severity: "moderate", insight: "good", accommodation: "A partner checks the locks for them.",
  presenting: `An adult client describes ${subtype} doubts that take hours a day.`,
  profile: { obsessions: ["Leaving the house unsafe"], overt_rituals: ["Checking"], covert_rituals: ["Mental reviewing"], reassurance_style: "Asks if it's locked.", avoidance: ["Leaving last"], parent: "" },
} });
const v1 = vignette("contamination", 3);
const v2 = vignette("harm", 5);

// ---------------------------------------------------------------- opening

check("the stages run assessment, formulation, hierarchy, exposure, relapse",
  K.CAPSTONE_STAGES.map((s) => s.key).join() === "assessment,formulation,hierarchy,exposure,relapse");
check("every session stage has a rehearsal skill with a module",
  K.CAPSTONE_STAGES.filter((s) => s.kind === "session").every((s) => Object.values(SKILL_BY_MODULE).includes(s.skill)));
check("not open before module 10", !K.capstoneView(ana).open && await rejects(() => K.startCapstone(ana), 403));
passModules(ana, 9);
check("nine modules isn't enough", !K.capstoneOpen(ana));
passModules(ana, 10);
check("open after module 10", K.capstoneOpen(ana));
check("not ready with nothing approved", !K.capstoneReady() && await rejects(() => K.startCapstone(ana), 409));
for (const n of [3, 4, 5]) C.approve(rubrics[n], lukas);
C.approve(v1, lukas);
check("one missing rubric holds it back", !K.capstoneReady());
C.approve(rubrics[10], lukas);
check("every rubric and a case: ready", K.capstoneReady());
C.approve(v2, lukas);

// ana has rehearsed v1 before, so the capstone brings v2 (a module 5 case).
d.prepare("INSERT INTO rehearsals (intern_id, vignette_id, skill, week, status) VALUES (?, ?, 'symptom_mapping', 3, 'graded')").run(ana, v1);
const progressBefore = JSON.stringify(d.prepare("SELECT * FROM module_progress WHERE intern_id = ? ORDER BY module_id").all(ana));
const cap = K.startCapstone(ana);
const capRow = () => d.prepare("SELECT * FROM capstones WHERE id = ?").get(cap.id);
check("it starts, audited", cap.id > 0 && audits("capstone_started") === 1);
check("it uses the case this intern has rehearsed least, from any module", capRow().vignette_id === v2);
check("starting again returns the same capstone", K.startCapstone(ana).id === cap.id && audits("capstone_started") === 1);

let view = K.capstoneView(ana);
check("the intern sees what they were told, not the profile", view.capstone.presenting.includes("harm") && view.capstone.profile === null);
check("the view carries no hidden profile anywhere", !JSON.stringify(view).includes("Leaving the house unsafe"));
check("only the assessment is open", view.capstone.stages.map((s) => s.state).join() === "open,locked,locked,locked,locked");
check("a later stage can't be started", await rejects(() => K.startStage(ana, "hierarchy"), 409));
check("the formulation can't be written before the assessment passes", await rejects(() => K.submitFormulation(ana, {}), 409));
check("the formulation isn't a session", await rejects(() => K.startStage(ana, "formulation"), 400));
check("an unknown stage is missing", await rejects(() => K.startStage(ana, "intake"), 404));

// ---------------------------------------------------------------- a stage that fails, then passes

const good = [
  "Thanks for coming in. Can you tell me what brought you here?",
  "What kinds of doubts show up when you leave the house?",
  "When that happens, what do you do, either out loud or in your head?",
  "Do you ever go back over it in your mind afterward?",
  "How much time does all of that take on a typical day?",
  "What do you avoid because of these worries?",
];
const reassuring = [...good.slice(0, 5), "Honestly, it's safe. You always lock it."];
let systems = [];
R.testHooks.clientReply = (_last, _attempt, _messages, sys) => { systems.push(sys); return "I'm not sure. It just feels like I have to check."; };
async function session(intern, key, lines) {
  const { id } = K.startStage(intern, key);
  for (const t of lines) await R.sendTurn(intern, id, t);
  const out = await R.endRehearsal(intern, id);
  return { id, ...out };
}

const first = await session(ana, "assessment", reassuring);
const firstRow = d.prepare("SELECT * FROM rehearsals WHERE id = ?").get(first.id);
check("a capstone session is a week 11 rehearsal on the capstone's case", firstRow.capstone_id === cap.id && firstRow.week === K.CAPSTONE_WEEK && firstRow.vignette_id === v2);
check("the first session's client hears it's the first session", systems.length > 0 && systems.every((s) => /CONTINUITY/.test(s) && /first session/.test(s)));
check("reassuring the client fails the stage", first.graded && first.passed === false);
check("it was scored on module 3's rubric", d.prepare("SELECT rubric_id FROM rehearsal_scores WHERE rehearsal_id = ?").get(first.id).rubric_id === rubrics[3]);
check("module progress didn't move", JSON.stringify(d.prepare("SELECT * FROM module_progress WHERE intern_id = ? ORDER BY module_id").all(ana)) === progressBefore);
check("the module's rehearsal list doesn't show capstone sessions", R.rehearsalOffer(ana, 3).past.every((p) => p.id !== first.id));
check("the stage stays open after a fail, and nothing after it opens", stage(ana, "assessment").state === "open" && stage(ana, "formulation").state === "locked");
const rv = R.rehearsalView(ana, first.id);
check("a graded capstone session hides the profile", rv.profile === null);
check("and leads back to the capstone", rv.back.href === "/learn/capstone" && rv.capstone === cap.id);

const redo = await session(ana, "assessment", good);
check("the stage is redone in a new session", redo.id !== first.id && redo.passed);
check("both sessions are kept", stage(ana, "assessment").sessions.length === 2);
check("now the formulation opens, and the hierarchy waits for it", stage(ana, "assessment").state === "passed" && stage(ana, "formulation").state === "open" && stage(ana, "hierarchy").state === "locked");
check("a passed stage can't be run again", await rejects(() => K.startStage(ana, "assessment"), 409));

// ---------------------------------------------------------------- formulation

const f = {
  trigger: "Being the last one to leave the house and lock the door.",
  compulsion: "Checking the lock several times and reviewing the memory of locking it.",
  feared_outcome: "Not being sure the door is locked will be unbearable and never end.",
  category: "uncertainty",
};
const versions = () => JSON.parse(capRow().formulation_json || "[]").length;
check("a missing field is refused", await rejects(() => K.submitFormulation(ana, { ...f, compulsion: "" }), 400));
check("a one word field is refused", await rejects(() => K.submitFormulation(ana, { ...f, trigger: "Doors" }), 400));
check("an overlong field is refused", await rejects(() => K.submitFormulation(ana, { ...f, trigger: "x".repeat(K.FORMULATION_MAX + 1) }), 400));
check("an unknown category is refused", await rejects(() => K.submitFormulation(ana, { ...f, category: "habituation" }), 400));
check("a name is blocked by the identifier screen", await rejects(() => K.submitFormulation(ana, { ...f, trigger: "When John Smith leaves the house last." }), 422, true));
check("a phone number is blocked too", await rejects(() => K.submitFormulation(ana, { ...f, feared_outcome: "Calling 512-555-0199 to check would be unbearable." }), 422, true));
check("nothing blocked was stored", versions() === 0);
check("the categories are the three from module 3, cited", K.CORE_FEAR_CATEGORIES.map((c) => c.id).join() === "event,uncertainty,feeling" && /Pollard/.test(K.CATEGORY_SOURCE));
const sub = K.submitFormulation(ana, { ...f, extra: "ignored" });
check("a good formulation is stored as version 1", sub.version === 1 && versions() === 1);
check("only the known fields are kept", !("extra" in JSON.parse(capRow().formulation_json)[0]));
check("it opens the hierarchy", stage(ana, "formulation").state === "passed" && stage(ana, "hierarchy").state === "open");
K.submitFormulation(ana, { ...f, category: "event", feared_outcome: "Someone will break in and it will be the client's fault." });
check("a revision keeps the earlier version", versions() === 2 && JSON.parse(capRow().formulation_json)[0].category === "uncertainty");
check("formulations are audited, not scored", audits("capstone_formulation") === 2 && capRow().status === "active");

// ---------------------------------------------------------------- the rest

const h1 = K.startStage(ana, "hierarchy");
check("a running session is returned, not doubled", K.startStage(ana, "hierarchy").id === h1.id);
systems = [];
for (const t of good) await R.sendTurn(ana, h1.id, t);
check("later sessions tell the client what came before", systems.every((s) => /Earlier sessions covered: Y-BOCS style symptom mapping/.test(s)));
await R.endRehearsal(ana, h1.id);
check("the hierarchy was scored on module 4's rubric", d.prepare("SELECT rubric_id FROM rehearsal_scores WHERE rehearsal_id = ?").get(h1.id).rubric_id === rubrics[4]);
check("not passed with stages left", capRow().status === "active" && !K.capstonePassed(ana));

const ex = await session(ana, "exposure", good);
check("the exposure was scored on module 5's rubric", d.prepare("SELECT rubric_id FROM rehearsal_scores WHERE rehearsal_id = ?").get(ex.id).rubric_id === rubrics[5]);

// A too-short session isn't scored and doesn't count.
const short = K.startStage(ana, "relapse");
await R.sendTurn(ana, short.id, good[0]);
const shortEnd = await R.endRehearsal(ana, short.id);
check("a too-short session isn't scored", shortEnd.graded === false && stage(ana, "relapse").state === "open");

const last = await session(ana, "relapse", good);
check("the relapse prevention session was scored on module 10's rubric", d.prepare("SELECT rubric_id FROM rehearsal_scores WHERE rehearsal_id = ?").get(last.id).rubric_id === rubrics[10]);
check("every stage passed: the capstone passes", capRow().status === "passed" && capRow().passed_at && K.capstonePassed(ana));
check("passing is audited once", audits("capstone_passed") === 1);
check("settling again changes nothing", K.settleCapstone(cap.id) === false && audits("capstone_passed") === 1);
check("after passing, no new sessions", await rejects(() => K.startStage(ana, "hierarchy"), 409));
check("and no formulation changes", await rejects(() => K.submitFormulation(ana, f), 409) && versions() === 2);
check("now the intern sees the full case", K.capstoneView(ana).capstone.profile?.obsessions[0] === "Leaving the house unsafe");
check("and the profile on their capstone sessions", R.rehearsalView(ana, first.id).profile !== null);
check("module progress never moved", JSON.stringify(d.prepare("SELECT * FROM module_progress WHERE intern_id = ? ORDER BY module_id").all(ana)) === progressBefore);

// ---------------------------------------------------------------- others

check("ben has no capstone", K.capstoneView(ben).capstone === null && K.capstoneState(ben) === null);
check("ben can't open ana's capstone session", await rejects(() => R.rehearsalView(ben, first.id), 404));
check("ben can't start a stage", await rejects(() => K.startStage(ben, "assessment"), 409));
passModules(ben, 10);
K.startCapstone(ben);
check("with no rehearsals behind it, ben's capstone takes the first case", d.prepare("SELECT vignette_id FROM capstones WHERE intern_id = ?").get(ben).vignette_id === v1);
// Every session passed but no formulation: not passed.
{
  const benCap = d.prepare("SELECT id, vignette_id FROM capstones WHERE intern_id = ?").get(ben);
  for (const st of K.CAPSTONE_STAGES.filter((x) => x.kind === "session")) {
    const rid = Number(d.prepare("INSERT INTO rehearsals (intern_id, vignette_id, skill, week, status, capstone_id) VALUES (?, ?, ?, 11, 'graded', ?)")
      .run(ben, benCap.vignette_id, st.skill, benCap.id).lastInsertRowid);
    d.prepare(`INSERT INTO rehearsal_scores (rehearsal_id, rubric_id, scores_json, strengths_json, misses_json, try_next, passed, grader_model)
      VALUES (?, ?, '[{"id":"specific","score":3}]', '[]', '[]', 'x', 1, 'mock')`).run(rid, rubrics[3]);
  }
  check("every session passed without a formulation isn't a pass", K.settleCapstone(benCap.id) === false && !K.capstonePassed(ben));
}
C.retire(rubrics[4], lukas, "Being rewritten.");
check("a capstone isn't ready while a rubric is out", !K.capstoneReady());

// ---------------------------------------------------------------- supervisors

const snapshot = () => JSON.stringify([d.prepare("SELECT * FROM capstones ORDER BY id").all(), d.prepare("SELECT * FROM rehearsals ORDER BY id").all(), d.prepare("SELECT * FROM module_progress ORDER BY intern_id, module_id").all()]);
const before = snapshot();
const det = S.internDetail(as(prof), ana);
check("the program supervisor sees the capstone with the case", det.capstone.status === "passed" && det.capstone.vignette.profile.obsessions[0] === "Leaving the house unsafe");
check("every formulation version", det.capstone.formulations.length === 2);
check("every stage passed, with its sessions", det.capstone.stages.every((s) => s.state === "passed") && det.capstone.stages.find((s) => s.key === "assessment").sessions.length === 2);
check("capstone sessions are marked in the rehearsal list", det.rehearsals.filter((r) => r.capstone === cap.id).length === 6);
check("and on the transcript page", S.rehearsalForSupervisor(as(prof), ana, first.id).capstone === cap.id);
check("looking changes nothing", snapshot() === before);
check("another program supervisor can't see it", await rejects(() => S.internDetail(as(other), ana), 404));

R.testHooks.clientReply = null;
done("capstone");
