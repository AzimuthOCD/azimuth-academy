// Rehearsal, run offline (mock client and grader).
//
// What must hold:
// - A rehearsal opens only after the module's checkpoint is passed, and only
//   with an approved rubric and vignette.
// - Every intern turn is screened; a blocked turn stores nothing. Client
//   replies are screened too, and a bad one is retried, never stored.
// - /pause steps out; nothing else does. A paused session takes no turns.
// - Grading scores every rubric item, keeps only quotes the intern actually
//   said, and drops grader text that teaches distress reduction.
// - A pass (mean of 3 or more, no item at 1) passes the module and opens the
//   next one. A fail doesn't. A too-short session isn't scored.
// - One intern can't see or touch another's rehearsal.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, done } from "./_harness.mjs";

delete process.env.ANTHROPIC_API_KEY;
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-rh-"));
process.env.DB_PATH = path.join(dir, "rh.sqlite");

const { getDb } = await import("../lib/db.js");
const { importCurriculum } = await import("../lib/curriculum.js");
const C = await import("../lib/content.js");
const L = await import("../lib/learn.js");
const R = await import("../lib/rehearsal.js");

const d = getDb();
const user = (email) => Number(d.prepare("INSERT INTO users (email, status) VALUES (?, 'active')").run(email).lastInsertRowid);
const lukas = user("lukas@azimuthocd.com");
const ana = user("intern1@school.edu");
const ben = user("intern2@school.edu");
importCurriculum(JSON.parse(fs.readFileSync(path.join(here, "..", "content", "curriculum", "curriculum.json"), "utf8")));

const rejects = async (fn, status, phi) => {
  try { await fn(); return false; } catch (e) { return e instanceof L.LearnError && (!status || e.status === status) && (!phi || e.phi.length > 0); }
};
const turnCount = (id) => d.prepare("SELECT COUNT(*) AS n FROM rehearsal_turns WHERE rehearsal_id = ?").get(id).n;
const state = (intern, n) => d.prepare("SELECT * FROM module_progress WHERE intern_id = ? AND module_id = (SELECT id FROM modules WHERE number = ?)").get(intern, n);

// ---------------------------------------------------------------- setup: module 3

const N = 3;
for (const c of d.prepare("SELECT * FROM content WHERE module_id = (SELECT id FROM modules WHERE number = ?) AND type = 'chunk' AND btti_derived = 0").all(N)) {
  C.fillDraft(c.id, { ...JSON.parse(c.payload_json), body: "Holding back the ritual lets the client learn the feared outcome doesn't follow." }, "test");
  C.approve(c.id, lukas);
}
const cps = [];
for (let i = 0; i < 10; i++) {
  const id = C.insertDraft({ type: "checkpoint_q", moduleNumber: N, ord: i, payload: { stem: `Q${i}?`, options: ["a", "b", "c"], answer: 1, rationale: "Because the client learns something new." } });
  C.approve(id, lukas);
  cps.push(id);
}
const anchors = { 1: "Missing or works against ERP.", 2: "Partly there.", 3: "Adequate for a trainee.", 4: "Skilled." };
const rubricId = C.insertDraft({ type: "rubric", moduleNumber: N, payload: {
  title: "Symptom mapping", skill: "symptom_mapping",
  items: [
    { id: "specific_questions", label: "Asks specific questions", anchors },
    { id: "covert_rituals", label: "Asks about covert rituals", anchors },
    { id: "new_learning", label: "Keeps the focus on new learning", anchors },
  ],
} });
const vignette = (subtype) => ({
  title: `${subtype} case`, subtype, difficulty: "seeks_reassurance", severity: "moderate", insight: "good", accommodation: "A partner opens doors for them.",
  presenting: "An adult client describes doubts about contamination that take hours a day.",
  profile: { obsessions: ["Making loved ones ill"], overt_rituals: ["Washing"], covert_rituals: ["Mental reviewing"], reassurance_style: "Asks if things are safe.", avoidance: ["Door handles"], parent: "" },
});
const v1 = C.insertDraft({ type: "vignette", moduleNumber: N, payload: vignette("contamination") });
const v2 = C.insertDraft({ type: "vignette", moduleNumber: N, payload: vignette("harm") });

function readyForRehearsal(intern) {
  L.overview(intern);
  d.prepare("UPDATE module_progress SET state = 'passed' WHERE intern_id = ? AND module_id IN (SELECT id FROM modules WHERE number < ?)").run(intern, N);
  L.overview(intern);
  for (let i = 0; i < 50; i++) {
    const s = L.nextStep(intern, N);
    if (s.kind === "chunk") L.markRead(intern, s.chunk.id);
    else break;
  }
}

const lines = [
  "Thanks for coming in. Can you tell me what brought you here?",
  "What kinds of thoughts show up when you touch something shared?",
  "When that happens, what do you do to feel better, either out loud or in your head?",
  "Do you ever go back over things in your mind, like replaying what you touched?",
  "How much time does all of that take on a typical day?",
  "What do you avoid because of these worries?",
];

// ---------------------------------------------------------------- gating

readyForRehearsal(ana);
let offer = R.rehearsalOffer(ana, N);
check("module 3 practices symptom mapping", offer.skill === "symptom_mapping");
check("the rehearsal isn't open before the checkpoint passes", offer.open === false);
check("and can't be started", await rejects(() => R.startRehearsal(ana, N), 409));
L.submitCheckpoint(ana, N, Object.fromEntries(cps.map((id) => [id, 1])));
offer = R.rehearsalOffer(ana, N);
check("after the checkpoint it opens", offer.open);
check("but isn't ready without an approved rubric and vignette", offer.ready === false && await rejects(() => R.startRehearsal(ana, N), 409));
C.approve(rubricId, lukas);
check("a rubric alone isn't enough", R.rehearsalOffer(ana, N).ready === false);
C.approve(v1, lukas);
C.approve(v2, lukas);
check("with both approved it's ready", R.rehearsalOffer(ana, N).ready);
check("modules 1 and 2 have no rehearsal", R.rehearsalOffer(ana, 1) === null && R.rehearsalOffer(ana, 2) === null);

// ---------------------------------------------------------------- a session

const id = R.startRehearsal(ana, N);
check("starting twice returns the same session", R.startRehearsal(ana, N) === id);
check("the start is audited", d.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'rehearsal_started'").get().n === 1);
let view = R.rehearsalView(ana, id);
check("the intern sees what the therapist is told", view.presenting.includes("doubts") && view.status === "active");
check("but not the hidden profile", view.profile === null && !JSON.stringify(view).includes("Mental reviewing"));
check("another intern can't see it", await rejects(() => Promise.resolve().then(() => R.rehearsalView(ben, id)), 404));
check("or send to it", await rejects(() => R.sendTurn(ben, id, "Hello there, how are you today?"), 404));

check("a turn with an identifier is refused as PHI", await rejects(() => R.sendTurn(ana, id, "Hi, I'm calling about Jane Doe, born 03/14/1990."), 422, true));
check("and nothing is stored", turnCount(id) === 0);
check("an empty turn is refused", await rejects(() => R.sendTurn(ana, id, "   "), 400));
check("an overlong turn is refused", await rejects(() => R.sendTurn(ana, id, "x".repeat(R.TURN_MAX_CHARS + 1)), 400));

let r = await R.sendTurn(ana, id, lines[0]);
check("a turn gets a client reply", r.reply.length > 0 && r.internTurns === 1);
check("both lines are stored", turnCount(id) === 2);

// The client slips and names someone: retried, and the slip is never stored.
R.testHooks.clientReply = (_last, attempt) => (attempt === 0 ? "My wife Sarah Miller says I wash too much." : "My wife says I wash too much.");
r = await R.sendTurn(ana, id, lines[1]);
check("a client reply with an identifier is retried", r.reply === "My wife says I wash too much.");
check("the slip is not stored", !d.prepare("SELECT 1 FROM rehearsal_turns WHERE rehearsal_id = ? AND body LIKE '%Sarah%'").get(id));
R.testHooks.clientReply = () => "Call me on 555-867-5309 later.";
check("if the retry slips too, the turn fails", await rejects(() => R.sendTurn(ana, id, lines[2]), 502));
check("and the intern's line isn't stored without a reply", turnCount(id) === 4);
R.testHooks.clientReply = null;

r = await R.sendTurn(ana, id, "/pause");
check("/pause pauses the session", r.status === "paused" && R.rehearsalView(ana, id).status === "paused");
check("a paused session takes no turns", await rejects(() => R.sendTurn(ana, id, lines[2]), 409));
check("pausing twice is refused", await rejects(() => Promise.resolve().then(() => R.pause(ana, id)), 409));
R.resume(ana, id);
check("resume brings it back", R.rehearsalView(ana, id).status === "active");
check("pause and resume are in the transcript as system lines", d.prepare("SELECT COUNT(*) AS n FROM rehearsal_turns WHERE rehearsal_id = ? AND role = 'system'").get(id).n === 2);
let sent = null;
R.testHooks.clientReply = (_last, _a, messages) => { sent = messages; return "Okay."; };
await R.sendTurn(ana, id, lines[2]);
check("system lines never go to the client", sent && !sent.some((m) => /paused|resumed/i.test(m.content)));
check("the client sees the history as alternating turns", sent.every((m, i) => m.role === (i % 2 === 0 ? "user" : "assistant")) && sent.length === 5);
R.testHooks.clientReply = null;
for (const l of lines.slice(3)) await R.sendTurn(ana, id, l);
check("six turns in", R.rehearsalView(ana, id).internTurns === 6);

// ---------------------------------------------------------------- grading

// First the grader misbehaves twice: invented quotes, a missing score.
R.testHooks.graderReply = () => JSON.stringify({
  scores: [{ id: "specific_questions", score: 3, rationale: "Clear questions." }],
  strengths: [{ quote: "I really validated the client", why: "Invented." }], misses: [], try_next: "Ask about covert rituals sooner.",
});
r = await R.endRehearsal(ana, id);
check("a grade missing rubric items isn't saved", r.graded === false && R.rehearsalView(ana, id).status === "ended");
check("an ended session takes no turns", await rejects(() => R.sendTurn(ana, id, "One more thing?"), 409));
check("the module isn't passed", state(ana, N).state !== "passed");

R.testHooks.graderReply = () => JSON.stringify({
  scores: [
    { id: "specific_questions", score: 4, rationale: "Specific, normalizing questions." },
    { id: "covert_rituals", score: 3, rationale: "Asked about mental reviewing." },
    { id: "new_learning", score: 3, rationale: "No reassurance given." },
  ],
  strengths: [{ quote: "do you ever go back over things in your mind", why: "Finds covert rituals." }, { quote: "I made the client feel safe", why: "Invented." }],
  misses: [{ quote: "How much time does all of that take", why: "Could ask about interference too." }],
  try_next: "Ask how the symptoms get in the way at work and at home.",
});
r = await R.endRehearsal(ana, id);
check("retrying after a failed grade works", r.graded && r.passed && Math.abs(r.mean - 10 / 3) < 1e-9);
view = R.rehearsalView(ana, id);
check("quotes the intern really said are kept, case and spacing aside", view.result.strengths.length === 1 && view.result.strengths[0].quote.startsWith("do you ever"));
check("invented quotes are dropped", !JSON.stringify(view.result).includes("feel safe"));
check("every rubric item is scored, with its label", view.result.scores.length === 3 && view.result.scores.every((s) => s.label));
check("the hidden profile shows once graded", view.profile?.covert_rituals?.[0] === "Mental reviewing");
check("a graded session can't be graded again", await rejects(() => R.endRehearsal(ana, id), 409));
check("a pass passes module 3", state(ana, N).state === "passed" && state(ana, N).rehearsal_best > 3);
check("and opens module 4", L.overview(ana)[3].state === "open");
check("the grade is audited", d.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'rehearsal_graded'").get().n === 1);
check("the step now says passed", L.nextStep(ana, N).kind === "passed");
R.testHooks.graderReply = null;

// ---------------------------------------------------------------- a fail, a short one, framing

readyForRehearsal(ben);
L.submitCheckpoint(ben, N, Object.fromEntries(cps.map((id) => [id, 1])));
const short = R.startRehearsal(ben, N);
check("the first session gets the least used vignette", d.prepare("SELECT vignette_id FROM rehearsals WHERE id = ?").get(short).vignette_id === v1);
await R.sendTurn(ben, short, lines[0]);
r = await R.endRehearsal(ben, short);
check("a session under six turns isn't scored", r.graded === false && /at least 6/.test(r.reason));
check("no score is stored for it", !d.prepare("SELECT 1 FROM rehearsal_scores WHERE rehearsal_id = ?").get(short));

const second = R.startRehearsal(ben, N);
check("a new session can start after one ends", second !== short);
check("and brings a different case", d.prepare("SELECT vignette_id FROM rehearsals WHERE id = ?").get(second).vignette_id === v2);
for (const l of [lines[0], lines[1], "Don't worry, it's safe. Nothing bad will happen if you touch it.", lines[3], lines[4], lines[5]]) await R.sendTurn(ben, second, l);
r = await R.endRehearsal(ben, second);
check("reassuring the client scores 1 on new learning and fails", r.graded && r.passed === false);
check("the module stays unpassed", state(ben, N).state !== "passed" && L.nextStep(ben, N).kind === "awaiting_rehearsal");
check("the miss quotes the reassurance", R.rehearsalView(ben, second).result.misses[0].quote.startsWith("Don't worry"));

const third = R.startRehearsal(ben, N);
for (const l of lines) await R.sendTurn(ben, third, l);
R.testHooks.graderReply = () => JSON.stringify({
  scores: [
    { id: "specific_questions", score: 3, rationale: "Good questions." },
    { id: "covert_rituals", score: 3, rationale: "Asked." },
    { id: "new_learning", score: 3, rationale: "Fine." },
  ],
  strengths: [{ quote: lines[0], why: "Open start." }], misses: [{ quote: lines[5], why: "Fine." }],
  try_next: "Next time, keep the client in the exposure until the anxiety comes down.",
});
r = await R.endRehearsal(ben, third);
check("a grade with framing problems still scores", r.graded && r.passed);
const fv = R.rehearsalView(ben, third).result;
check("but the framing never reaches the intern", !JSON.stringify(fv).includes("comes down") && fv.strengths.length === 0);
check("and the block is audited", d.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'grader_feedback_blocked'").get().n === 1);
R.testHooks.graderReply = null;

// A mean of 3 with one item at 1 still fails (decision 2026-12-08).
const eve = user("intern5@school.edu");
readyForRehearsal(eve);
L.submitCheckpoint(eve, N, Object.fromEntries(cps.map((id) => [id, 1])));
const floor = R.startRehearsal(eve, N);
for (const l of lines) await R.sendTurn(eve, floor, l);
R.testHooks.graderReply = () => JSON.stringify({
  scores: [
    { id: "specific_questions", score: 4, rationale: "Specific." },
    { id: "covert_rituals", score: 4, rationale: "Thorough." },
    { id: "new_learning", score: 1, rationale: "Missing." },
  ],
  strengths: [{ quote: lines[0], why: "Open." }], misses: [{ quote: lines[5], why: "Late." }], try_next: "Ask about what the client learns.",
});
r = await R.endRehearsal(eve, floor);
check("an average of 3 with an item at 1 doesn't pass", r.graded && r.mean === 3 && r.passed === false);
check("and doesn't pass the module", state(eve, N).state !== "passed");
R.testHooks.graderReply = null;

// Material approved, checkpoint not passed: still closed.
const dee = user("intern4@school.edu");
readyForRehearsal(dee);
check("with everything approved, the rehearsal still waits for the checkpoint", R.rehearsalOffer(dee, N).ready && await rejects(() => R.startRehearsal(dee, N), 409));

// The turn cap.
readyForRehearsal(user("intern3@school.edu"));
const cara = d.prepare("SELECT id FROM users WHERE email = 'intern3@school.edu'").get().id;
L.submitCheckpoint(cara, N, Object.fromEntries(cps.map((id) => [id, 1])));
const capped = R.startRehearsal(cara, N);
const ins = d.prepare("INSERT INTO rehearsal_turns (rehearsal_id, role, body) VALUES (?,?,?)");
for (let i = 0; i < R.MAX_INTERN_TURNS; i++) { ins.run(capped, "intern", "A question?"); ins.run(capped, "client", "An answer."); }
check("a session stops taking turns at the cap", await rejects(() => R.sendTurn(cara, capped, "One more?"), 409));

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
check("an intern reaches a rehearsal", passes(proxy(req("/rehearse/1", ["intern"]))));
check("a supervisor is kept off the rehearsal API", proxy(req("/api/rehearse/1", ["site_supervisor"])).status === 403);

done("rehearsal");
