// The attitudes check, offline.
//
// What must hold:
// - The committed items are original, complete, pass the framing guard, and
//   load as drafts once. Interns see nothing until they're approved.
// - Baseline comes before module 1, week 4 before module 4, completion before
//   the final signoff. A check that's due holds back its modules, and every
//   answer route goes through that gate.
// - A timepoint reached before the items were approved is missed, not taken
//   late. Each timepoint is taken once, with every item answered 1 to 5.
// - Scoring: reverse scored items flip, so higher always means more caution.
//   The intern never gets a score.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, done } from "./_harness.mjs";

delete process.env.ANTHROPIC_API_KEY;
const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.join(here, "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-att-"));
process.env.DB_PATH = path.join(dir, "att.sqlite");

const { getDb } = await import("../lib/db.js");
const { importCurriculum } = await import("../lib/curriculum.js");
const C = await import("../lib/content.js");
const L = await import("../lib/learn.js");
const A = await import("../lib/attitudes.js");
const S = await import("../lib/supervision.js");
const { rolesFor } = await import("../lib/users.js");
const { checkFramingDeep } = await import("../lib/habituation-guard.js");

const d = getDb();
importCurriculum(JSON.parse(fs.readFileSync(path.join(appRoot, "content", "curriculum", "curriculum.json"), "utf8")));
function person(email, ...roles) {
  const id = Number(d.prepare("INSERT INTO users (email, status) VALUES (?, 'active')").run(email).lastInsertRowid);
  for (const r of roles) d.prepare("INSERT INTO user_roles (user_id, role) VALUES (?, ?)").run(id, r);
  if (roles.includes("intern")) d.prepare("INSERT INTO interns (user_id) VALUES (?)").run(id);
  return id;
}
const lukas = person("lukas@azimuthocd.com", "site_supervisor", "admin");
const prof = person("prof@school.edu", "program_supervisor");
const ana = person("ana@school.edu", "intern");
const ben = person("ben@school.edu", "intern");
const cat = person("cat@school.edu", "intern");
const rejects = (fn, status) => { try { fn(); return false; } catch (e) { return (e instanceof A.AttitudesError || e instanceof L.LearnError) && (!status || e.status === status); } };
const passModules = (intern, through) => {
  for (const m of d.prepare("SELECT id FROM modules WHERE number <= ?").all(through)) {
    d.prepare(`INSERT INTO module_progress (intern_id, module_id, state, checkpoint_best, passed_at) VALUES (?, ?, 'passed', 0.9, datetime('now'))
      ON CONFLICT(intern_id, module_id) DO UPDATE SET state = 'passed'`).run(intern, m.id);
  }
};

// ---------------------------------------------------------------- the items

const file = JSON.parse(fs.readFileSync(path.join(appRoot, A.ATTITUDES_FILE), "utf8"));
check("the file has a version and enough items", typeof file.version === "string" && file.items.length >= A.MIN_ITEMS);
check("the file says it isn't the TBES", /Not the Therapist Beliefs about Exposure Scale/.test(file.note));
for (const [i, it] of file.items.entries()) {
  const errs = C.validatePayload("attitudes_item", it);
  check(`item ${i + 1} is a complete attitudes item`, !errs.length, errs.join("; "));
  check(`item ${i + 1} has a known construct`, Boolean(A.CONSTRUCT_LABELS[it.construct]), it.construct);
}
check("every construct has items both ways or at least two", Object.keys(A.CONSTRUCT_LABELS).every((c) => file.items.filter((x) => x.construct === c).length >= 2));
check("some items are reverse scored and most aren't", file.items.some((x) => x.reverse_scored) && file.items.filter((x) => x.reverse_scored).length < file.items.length);
check("items pass the framing guard", checkFramingDeep(file.items).ok);
check("no em dashes", !JSON.stringify(file).includes("—"));
check("statements are unique", new Set(file.items.map((x) => x.statement)).size === file.items.length);

const first = A.importCommittedAttitudes(appRoot);
check("import loads every item", first.imported && first.items === file.items.length);
check("import is idempotent", !A.importCommittedAttitudes(appRoot).imported && d.prepare("SELECT COUNT(*) AS n FROM content WHERE type = 'attitudes_item'").get().n === file.items.length);
check("imported items are drafts", d.prepare("SELECT COUNT(*) AS n FROM content WHERE type = 'attitudes_item' AND status != 'draft'").get().n === 0);
check("a file that fails the guard doesn't load", (() => { try { A.importAttitudes({ version: "x", items: [{ statement: "Exposure works through habituation.", construct: "safety", reverse_scored: false }] }); return false; } catch { return true; } })());

// ---------------------------------------------------------------- before approval

check("drafts aren't shown: nothing is due", A.attitudesStatus(ana).due === null && !A.attitudesStatus(ana).ready);
check("and nothing is held back", A.blocksModule(ana, 1) === null);
check("the form is empty", A.attitudesForm(ana).due === null);
check("submitting is refused", rejects(() => A.submitAttitudes(ana, "baseline", {}), 409));

// Cat reaches week 4 before the items are approved.
passModules(cat, 3);

const ids = d.prepare("SELECT id FROM content WHERE type = 'attitudes_item' ORDER BY ord").all().map((r) => r.id);
for (const id of ids.slice(0, A.MIN_ITEMS - 1)) C.approve(id, lukas);
check("below the minimum, still nothing is due", A.attitudesStatus(ana).due === null);
for (const id of ids.slice(A.MIN_ITEMS - 1)) C.approve(id, lukas);

// ---------------------------------------------------------------- baseline

check("baseline is due once the items are approved", A.attitudesStatus(ana).due?.timepoint === "baseline");
check("baseline holds back module 1", A.blocksModule(ana, 1)?.timepoint === "baseline");

// Module 1 ready, with a pretest, so the gate can be seen in the real flow.
const mcq = (stem) => ({ stem, options: ["Reassure", "Coach the client to stay with it", "Stop"], answer: 1, rationale: "Staying lets the client learn something new." });
for (const c of d.prepare("SELECT c.* FROM content c JOIN modules m ON m.id = c.module_id WHERE m.number = 1 AND c.type = 'chunk' AND c.btti_derived = 0").all()) {
  C.fillDraft(c.id, { ...JSON.parse(c.payload_json), body: "Holding back the ritual lets the client learn the feared outcome doesn't follow." }, "test");
  C.approve(c.id, lukas);
}
const pre = C.insertDraft({ type: "pretest_q", moduleNumber: 1, payload: mcq("Pretest?") });
C.approve(pre, lukas);
for (let i = 0; i < 10; i++) C.approve(C.insertDraft({ type: "checkpoint_q", moduleNumber: 1, ord: i, payload: mcq(`Q${i}?`) }), lukas);
const step = L.nextStep(ana, 1);
check("module 1's next step is the check", step.kind === "attitudes" && step.timepoint === "baseline", step.kind);
check("a pretest answer can't go around it", rejects(() => L.answerStep(ana, pre, 1), 409));

const form = A.attitudesForm(ana);
check("the form lists every approved item, in order", form.items.length === ids.length && form.items[0].id === ids[0]);
check("the form carries no scoring hints", form.items.every((it) => Object.keys(it).sort().join() === "id,statement"));
const all = (v) => Object.fromEntries(ids.map((id) => [id, v]));
check("a missing answer is refused", rejects(() => A.submitAttitudes(ana, "baseline", { ...all(3), [ids[0]]: undefined })));
check("an answer out of range is refused", rejects(() => A.submitAttitudes(ana, "baseline", { ...all(3), [ids[1]]: 6 })));
check("the wrong timepoint is refused", rejects(() => A.submitAttitudes(ana, "week4", all(3)), 409));

// Ana agrees with everything: cautious items score 5, reverse items 1.
A.submitAttitudes(ana, "baseline", all(5));
const items = A.approvedItems();
const expect = items.reduce((a, it) => a + (it.reverse_scored ? 1 : 5), 0) / items.length;
const row = d.prepare("SELECT * FROM beliefs_responses WHERE intern_id = ?").get(ana);
check("the total flips reverse scored items", Math.abs(row.total - expect) < 1e-9, `${row.total} vs ${expect}`);
check("it's recorded as the substitute instrument", row.instrument === "azimuth_attitudes" && row.timepoint === "baseline");
const rec = JSON.parse(row.answers_json);
check("construct means are kept", Math.abs(rec.constructs.effectiveness - (5 + 1 + 5) / 3) < 1e-9, rec.constructs);
check("the item ids are kept, so later timepoints can be compared", rec.items.length === items.length);
check("baseline can't be taken twice", rejects(() => A.submitAttitudes(ana, "baseline", all(3)), 409));
check("after baseline, module 1 opens", L.nextStep(ana, 1).kind === "pretest");
check("submission is audited", d.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'attitudes_submitted'").get().n === 1);

// ---------------------------------------------------------------- week 4 and missed

passModules(ana, 3);
check("week 4 is due after module 3", A.attitudesStatus(ana).due?.timepoint === "week4");
check("week 4 holds back module 4", A.blocksModule(ana, 4)?.timepoint === "week4");
check("week 4 doesn't hold back an earlier module", A.blocksModule(ana, 3) === null);
check("cat's baseline is missed, not due late", A.attitudesStatus(cat).due?.timepoint === "week4" && A.attitudesStatus(cat).missed.join() === "baseline");
A.submitAttitudes(ana, "week4", all(1));
check("nothing due between week 4 and completion", A.attitudesStatus(ana).due === null);

// ---------------------------------------------------------------- completion and the final signoff

passModules(ana, 10);
// A passed capstone, so the only thing holding the final signoff is this check.
const caseId = Number(d.prepare("INSERT INTO content (type, status, payload_json) VALUES ('vignette', 'approved', '{}')").run().lastInsertRowid);
d.prepare("INSERT INTO capstones (intern_id, vignette_id, status) VALUES (?, ?, 'passed')").run(ana, caseId);
S.assignIntern(lukas, { internId: ana, programSupervisorId: prof, siteSupervisorIds: [lukas], requireCosign: true });
const profUser = { id: prof, roles: rolesFor(prof) };
check("completion is due after module 10", A.attitudesStatus(ana).due?.timepoint === "completion" && A.blocksFinalSignoff(ana));
check("completion holds no module back", A.blocksModule(ana, 10) === null);
check("the final signoff waits for it", /completion attitudes check/.test(S.internDetail(profUser, ana).actions.final_competency.why));
check("signing anyway is refused", rejects(() => S.sign(profUser, ana, "final_competency", "", { liveRoleplay: true }), 409));
A.submitAttitudes(ana, "completion", all(2));
check("then the final signoff opens", S.internDetail(profUser, ana).actions.final_competency.can);

// ---------------------------------------------------------------- the dashboard

const h = A.attitudesHistory(ana);
check("history has three timepoints in order", h.rows.map((r) => r.timepoint).join() === "baseline,week4,completion");
check("all 1s is the least cautious possible mix", Math.abs(h.rows[1].total - items.reduce((a, it) => a + (it.reverse_scored ? 5 : 1), 0) / items.length) < 1e-9);
check("history carries the substitute label", /original substitute for the TBES/.test(h.label));
check("same items throughout", !h.itemsChanged);
check("the supervisor sees missed timepoints", A.attitudesHistory(cat).missed.join() === "Baseline");
check("the dashboard detail includes it", S.internDetail(profUser, ana).beliefs.rows.length === 3);

// An item retired between timepoints is flagged.
const benIds = () => A.approvedItems().map((x) => x.id);
A.submitAttitudes(ben, "baseline", Object.fromEntries(benIds().map((id) => [id, 3])));
C.retire(ids[0], lukas, "Reworded later.");
passModules(ben, 3);
A.submitAttitudes(ben, "week4", Object.fromEntries(benIds().map((id) => [id, 3])));
check("a changed item set is flagged", A.attitudesHistory(ben).itemsChanged);

fs.rmSync(dir, { recursive: true, force: true });
done("attitudes check");
