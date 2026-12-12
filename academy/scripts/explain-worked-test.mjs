// Explain why answers and worked examples, run offline (mock grader).
//
// What must hold:
// - They come after the sections and before the checkpoint, in order:
//   explain why, then worked examples grouped by skill, fully worked first.
// - The page never gets the model answer, the key points or a blank step's
//   reference text before the intern submits.
// - Free text is screened first: a blocked answer is refused with the rule
//   ids and nothing is stored or graded.
// - Grader feedback that teaches distress reduction never reaches the intern.
// - A grader failure still records the attempt and shows the reference.
// - Each step is answered once; a passed module is never reopened by new
//   items.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, done } from "./_harness.mjs";

delete process.env.ANTHROPIC_API_KEY;
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-ew-"));
process.env.DB_PATH = path.join(dir, "ew.sqlite");

const { getDb } = await import("../lib/db.js");
const { importCurriculum } = await import("../lib/curriculum.js");
const C = await import("../lib/content.js");
const L = await import("../lib/learn.js");
const { testHooks } = await import("../lib/grade.js");

const d = getDb();
const user = (email) => Number(d.prepare("INSERT INTO users (email, status) VALUES (?, 'active')").run(email).lastInsertRowid);
const lukas = user("lukas@azimuthocd.com");
const ana = user("intern1@school.edu");
importCurriculum(JSON.parse(fs.readFileSync(path.join(here, "..", "content", "curriculum", "curriculum.json"), "utf8")));

const rejects = async (fn, status, phi) => {
  try { await fn(); return false; } catch (e) { return e instanceof L.LearnError && (!status || e.status === status) && (!phi || e.phi.length > 0); }
};
const attempts = () => d.prepare("SELECT COUNT(*) AS n FROM attempts WHERE intern_id = ?").get(ana).n;

// ---------------------------------------------------------------- setup: module 3

const N = 3;
const chunks = d.prepare("SELECT * FROM content WHERE module_id = (SELECT id FROM modules WHERE number = ?) AND type = 'chunk' AND btti_derived = 0 ORDER BY ord").all(N);
for (const c of chunks) {
  C.fillDraft(c.id, { ...JSON.parse(c.payload_json), body: "Holding back the ritual lets the client test the feared outcome and learn it doesn't follow." }, "test");
  C.approve(c.id, lukas);
}
const mcq = (stem) => ({ stem, options: ["Reassure", "Coach the client to stay with uncertainty", "Stop", "Distract"], answer: 1, rationale: "Staying with uncertainty is what lets the client learn." });
const cps = [];
for (let i = 0; i < 10; i++) { const id = C.insertDraft({ type: "checkpoint_q", moduleNumber: N, ord: i, payload: mcq(`Checkpoint ${i}?`) }); C.approve(id, lukas); cps.push(id); }

const explain = (prompt) => ({
  prompt,
  model_answer: "Reassurance works like a ritual: it settles the doubt for the client, so they never find out the feared outcome doesn't follow.",
  key_points: ["Reassurance functions like a ritual for the client", "It blocks the client from testing the feared outcome", "The goal is new learning about the fear"],
  misconceptions: ["Reassurance is fine if it is brief"],
});
const ex1 = C.insertDraft({ type: "explain_why", moduleNumber: N, ord: 1, payload: explain("Why does the clinician decline to reassure during an exposure?") });
const ex2 = C.insertDraft({ type: "explain_why", moduleNumber: N, ord: 2, payload: explain("Why do exposures target the feared outcome?") });
C.approve(ex1, lukas);
C.approve(ex2, lukas);

const steps = [
  { label: "Trigger", text: "Touching a doorknob in a public building sets off the doubt about contamination." },
  { label: "Compulsion", text: "Washing hands for several minutes and avoiding the doorknob next time." },
  { label: "Feared outcome", text: "Getting seriously ill and spreading illness to family members." },
  { label: "Formulation", text: "If I touch the doorknob and do not wash, then I will get sick and make my family sick." },
];
const worked = (fade, blanks, title) => ({ title, skill: "formulation", case: "A synthetic adult client with contamination fears washes after touching public surfaces.", steps, fade, blanks, takeaway: "Every step comes from the client's own feared outcome." });
// Approved out of order on purpose: the flow must still go fade 0, 1, 2.
const w2 = C.insertDraft({ type: "worked_example", moduleNumber: N, ord: 0, payload: worked(2, [1, 2, 3], "Your turn") });
const w0 = C.insertDraft({ type: "worked_example", moduleNumber: N, ord: 5, payload: worked(0, [], "Fully worked") });
const w1 = C.insertDraft({ type: "worked_example", moduleNumber: N, ord: 3, payload: worked(1, [2, 3], "Partly worked") });
for (const id of [w2, w0, w1]) C.approve(id, lukas);

// Open module 3 directly: modules 1 and 2 are covered by learn-test.mjs.
L.overview(ana);
d.prepare("UPDATE module_progress SET state = 'passed' WHERE intern_id = ? AND module_id IN (SELECT id FROM modules WHERE number < ?)").run(ana, N);
L.overview(ana);
for (let i = 0; i < 50; i++) {
  const s = L.nextStep(ana, N);
  if (s.kind !== "chunk") break;
  L.markRead(ana, s.chunk.id);
}

// ---------------------------------------------------------------- explain why

let s = L.nextStep(ana, N);
check("explain why comes after the sections", s.kind === "explain" && s.item.id === ex1 && s.position === 1 && s.total === 2);
check("the page gets the prompt and nothing else", !JSON.stringify(s).match(/model_answer|key_points|Reassurance works like a ritual|misconception/));
check("the checkpoint can't be skipped to", await rejects(() => L.submitCheckpoint(ana, N, {}), 409));
check("answering the second question first is refused", await rejects(() => L.answerExplain(ana, ex2, "Reassurance acts like a ritual and blocks learning."), 409));
check("a one-word answer is refused", await rejects(() => L.answerExplain(ana, ex1, "ritual"), 400));
check("an overlong answer is refused", await rejects(() => L.answerExplain(ana, ex1, "x".repeat(L.ANSWER_MAX + 1)), 400));

const before = attempts();
check("an answer with an identifier is refused as PHI", await rejects(() => L.answerExplain(ana, ex1, "My client John Smith keeps asking me if his hands are clean, call him at 555-867-5309."), 422, true));
check("and nothing is stored", attempts() === before);

let r = await L.answerExplain(ana, ex1, "Reassurance functions like a ritual for the client, because it blocks them from testing the feared outcome.");
check("a real answer is graded", r.graded && r.points.length === 3);
check("verdicts line up with the approved key points", r.points.every((p, i) => p.point === explain("").key_points[i]));
check("the model answer comes back after submitting", r.modelAnswer.startsWith("Reassurance works"));
const att = d.prepare("SELECT * FROM attempts WHERE intern_id = ? AND content_id = ?").get(ana, ex1);
check("the attempt is stored with a score", att && att.score > 0 && att.context === "chunk" && att.response.includes("ritual"));
check("with the grader's verdicts", JSON.parse(att.feedback_json).points.length === 3);
check("the same question can't be answered twice", await rejects(() => L.answerExplain(ana, ex1, "Reassurance acts like a ritual and blocks learning."), 409));

// The grader misbehaves: wrong number of verdicts and framing in its feedback.
testHooks.mockReply = () => JSON.stringify({
  points: [{ verdict: "hit", evidence: "ritual" }],
  misconceptions: [1, 7],
  feedback: "Good. Keep the client in the exposure until the anxiety comes down, which is how ERP works.",
});
r = await L.answerExplain(ana, ex2, "Exposures target the feared outcome so the client can learn it doesn't happen, without rituals.");
check("missing verdicts are filled as missed, never shifted", r.points.length === 3 && r.points[0].verdict === "hit" && r.points[1].verdict === "missed");
check("only real misconception numbers are kept", r.misconceptions.length === 1 && r.misconceptions[0] === "Reassurance is fine if it is brief");
check("feedback teaching habituation never reaches the intern", r.feedback === "" && !JSON.stringify(r).includes("comes down"));
check("the block is audited", d.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'grader_feedback_blocked'").get().n === 1);
check("the stored attempt doesn't keep the blocked feedback", !d.prepare("SELECT feedback_json FROM attempts WHERE intern_id = ? AND content_id = ?").get(ana, ex2).feedback_json.includes("comes down"));

// ---------------------------------------------------------------- worked examples

testHooks.mockReply = null;
s = L.nextStep(ana, N);
check("worked examples come after explain why", s.kind === "worked");
check("the fully worked one comes first", s.item.id === w0 && s.item.fade === 0 && s.position === 1 && s.total === 3);
check("it shows every step", s.item.steps.every((x) => x.text));
check("a fully worked example can't be 'submitted'", await rejects(() => L.submitWorked(ana, w0, ["a".repeat(30)]), 400));
check("the next example can't be read ahead", await rejects(() => Promise.resolve().then(() => L.markWorkedRead(ana, w1)), 409));
L.markWorkedRead(ana, w0);

s = L.nextStep(ana, N);
check("then the partly worked one", s.item.id === w1 && s.item.fade === 1);
check("blank steps arrive without their reference text", s.item.steps[2].blank && !("text" in s.item.steps[2]) && !JSON.stringify(s).includes(steps[2].text) && !JSON.stringify(s).includes(steps[3].text));
check("shown steps keep their text", s.item.steps[0].text === steps[0].text);
check("the takeaway waits until it's submitted", s.item.takeaway === "");
check("a faded example can't be marked read", await rejects(() => Promise.resolve().then(() => L.markWorkedRead(ana, w1)), 400));
check("every blank must be filled", await rejects(() => L.submitWorked(ana, w1, ["Getting very sick and spreading it to the family."]), 400));
check("a blank with an identifier is refused as PHI", await rejects(() => L.submitWorked(ana, w1, ["She fears getting sick, email her at jane.doe@example.com.", "If I touch it and don't wash I'll get sick."]), 422, true));
r = await L.submitWorked(ana, w1, ["Getting seriously ill and spreading illness to the family.", "If I touch the doorknob and do not wash, I will get sick and make my family sick."]);
check("submitted steps get feedback and the reference", r.graded && r.steps.length === 2 && r.steps[0].reference === steps[2].text && r.steps[1].verdict);
check("the takeaway comes back after submitting", r.takeaway.startsWith("Every step"));
check("the worked attempt is stored", JSON.parse(d.prepare("SELECT response FROM attempts WHERE intern_id = ? AND content_id = ?").get(ana, w1).response).length === 2);

// Grader down: the intern still gets the reference and moves on.
testHooks.mockReply = () => "not json";
s = L.nextStep(ana, N);
check("then the independent one", s.item.id === w2 && s.item.fade === 2 && s.item.steps.filter((x) => x.blank).length === 3);
r = await L.submitWorked(ana, w2, ["Washing for minutes after touching public surfaces.", "Fear of serious illness and of making family sick.", "If I touch it and don't wash, I'll get sick and so will my family."]);
check("a grader failure still shows the reference", r.graded === false && r.steps.every((x) => x.reference && x.verdict === null));
check("and records the attempt as ungraded", d.prepare("SELECT score FROM attempts WHERE intern_id = ? AND content_id = ?").get(ana, w2).score === null);
testHooks.mockReply = null;

s = L.nextStep(ana, N);
check("the checkpoint comes last", s.kind === "checkpoint");
check("the module is marked content done", d.prepare("SELECT state FROM module_progress WHERE intern_id = ? AND module_id = (SELECT id FROM modules WHERE number = ?)").get(ana, N).state === "content_done");
L.submitCheckpoint(ana, N, Object.fromEntries(cps.map((id) => [id, 1])));
const ex3 = C.insertDraft({ type: "explain_why", moduleNumber: N, ord: 3, payload: explain("A new question approved later?") });
C.approve(ex3, lukas);
check("a question approved after the checkpoint passes doesn't reopen the module", L.nextStep(ana, N).kind === "awaiting_rehearsal");

done("explain and worked");
