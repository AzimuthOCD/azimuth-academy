// Learner flow: pretest, chunks, checkpoint, FSRS daily review.
//
// What must hold:
// - Interns only ever see approved content, and never the answer key before
//   they answer.
// - Steps go in order and can't be skipped or answered twice.
// - Modules unlock in order; 85% passes a checkpoint; from module 3 a
//   checkpoint pass alone doesn't pass the module.
// - A failed checkpoint shows no answers and makes the intern wait.
// - Daily review serves only due cards on approved questions, capped, and
//   interleaved across modules.
// - An edited question keeps its review card. One intern's progress never
//   touches another's.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, done } from "./_harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-learn-"));
process.env.DB_PATH = path.join(dir, "l.sqlite");

const { getDb } = await import("../lib/db.js");
const { importCurriculum } = await import("../lib/curriculum.js");
const C = await import("../lib/content.js");
const L = await import("../lib/learn.js");

const d = getDb();
const user = (email) => Number(d.prepare("INSERT INTO users (email, status) VALUES (?, 'active')").run(email).lastInsertRowid);
const lukas = user("lukas@azimuthocd.com");
const ana = user("intern1@school.edu");
const ben = user("intern2@school.edu");
importCurriculum(JSON.parse(fs.readFileSync(path.join(here, "..", "content", "curriculum", "curriculum.json"), "utf8")));

const throwsWith = (fn, status) => { try { fn(); return false; } catch (e) { return e instanceof L.LearnError && (!status || e.status === status); } };

// ---------------------------------------------------------------- setup

const mcq = (stem, answer = 1) => ({
  stem, options: ["Reassure the client", "Coach the client to stay with the uncertainty", "Stop the exposure", "Change the subject"],
  answer, rationale: "Staying with uncertainty is what lets the client learn something new.",
});

function chunksOf(n) {
  return d.prepare("SELECT c.* FROM content c JOIN modules m ON m.id = c.module_id WHERE m.number = ? AND c.type = 'chunk' AND c.status = 'draft' AND c.btti_derived = 0 ORDER BY c.ord")
    .all(n).map((r) => ({ ...r, payload: JSON.parse(r.payload_json) }));
}

/** Approves a module's non-BTTI chunks with a body, a retrieval question on each, and a checkpoint. */
function approveModule(n, { pretest = 0, checkpoint = 10, retrievalOn = Infinity } = {}) {
  const chunks = chunksOf(n);
  const out = { chunks: [], retrieval: [], pretest: [], checkpoint: [] };
  chunks.forEach((c, i) => {
    C.fillDraft(c.id, { ...c.payload, body: `Section ${i + 1} of module ${n}. Holding back the ritual lets the client learn the feared outcome doesn't follow.` }, "test");
    C.approve(c.id, lukas);
    out.chunks.push(c.id);
    if (i < retrievalOn) {
      const q = C.insertDraft({ type: "retrieval_q", moduleNumber: n, chunkId: c.id, ord: c.ord, payload: mcq(`M${n} retrieval ${i + 1}?`) });
      C.approve(q, lukas);
      out.retrieval.push(q);
    }
  });
  for (let i = 0; i < pretest; i++) {
    const q = C.insertDraft({ type: "pretest_q", moduleNumber: n, ord: i, payload: mcq(`M${n} pretest ${i + 1}?`) });
    C.approve(q, lukas);
    out.pretest.push(q);
  }
  for (let i = 0; i < checkpoint; i++) {
    const q = C.insertDraft({ type: "checkpoint_q", moduleNumber: n, chunkId: chunks[i % chunks.length].id, ord: i, payload: mcq(`M${n} checkpoint ${i + 1}?`) });
    C.approve(q, lukas);
    out.checkpoint.push(q);
  }
  return out;
}

/** Walks an intern through every pretest, chunk and retrieval step. */
function study(intern, n, { right = true } = {}) {
  for (let guard = 0; guard < 100; guard++) {
    const s = L.nextStep(intern, n);
    if (s.kind === "chunk") L.markRead(intern, s.chunk.id);
    else if (s.kind === "pretest" || s.kind === "retrieval") L.answerStep(intern, s.item.id, right ? 1 : 0);
    else return s;
  }
  throw new Error("study never finished");
}

const answersFor = (ids, wrong = 0) => Object.fromEntries(ids.map((id, i) => [id, i < wrong ? 0 : 1]));
const ageCheckpoint = (intern, hours) => d.prepare(`UPDATE attempts SET created_at = datetime(created_at, ?)
  WHERE intern_id = ? AND context = 'checkpoint'`).run(`-${hours} hours`, intern);

// ---------------------------------------------------------------- nothing approved

let ov = L.overview(ana);
check("module 1 opens on first visit", ov[0].state === "open");
check("module 2 stays locked", ov[1].state === "locked");
check("a module with nothing approved isn't ready", ov[0].ready === false);
check("and can't be entered", throwsWith(() => L.nextStep(ana, 1), 409));
check("a locked module can't be entered", throwsWith(() => L.nextStep(ana, 2), 403));

// A draft question can't be answered even by id.
const draftQ = C.insertDraft({ type: "retrieval_q", moduleNumber: 1, payload: mcq("Draft only?") });
check("a draft question can't be answered", throwsWith(() => L.answerStep(ana, draftQ, 1), 404));

const m1 = approveModule(1, { pretest: 2, retrievalOn: 3 });
check("module 1 is ready once chunks and a checkpoint are approved", L.overview(ana)[0].ready);

// ---------------------------------------------------------------- steps

let s = L.nextStep(ana, 1);
check("the pretest comes first", s.kind === "pretest" && s.position === 1 && s.total === 2);
check("the page gets no answer key", !("answer" in s.item) && !JSON.stringify(s).includes("rationale"));
check("options keep their original index", s.item.options.map((o) => o.i).sort().join() === "0,1,2,3");
check("answering a later question out of order is refused", throwsWith(() => L.answerStep(ana, m1.pretest[1], 1), 409));
check("a bad option index is refused", throwsWith(() => L.answerStep(ana, s.item.id, 9), 400));
const pre = L.answerStep(ana, s.item.id, 0);
check("a wrong pretest answer gets the answer and why", pre.correct === false && pre.answer === 1 && pre.rationale);
check("the same pretest question can't be answered twice", throwsWith(() => L.answerStep(ana, s.item.id, 1), 409));
L.answerStep(ana, L.nextStep(ana, 1).item.id, 1);

s = L.nextStep(ana, 1);
check("after the pretest comes the first section", s.kind === "chunk" && s.position === 1 && s.chunk.body);
check("the module is marked past the pretest", d.prepare("SELECT state FROM module_progress WHERE intern_id = ? AND module_id = 1").get(ana).state === "pretest_done");
check("pretest answers make no review cards", d.prepare("SELECT COUNT(*) AS n FROM fsrs_cards WHERE intern_id = ?").get(ana).n === 0);
check("marking a later section read is refused", throwsWith(() => L.markRead(ana, m1.chunks[1]), 409));
s = L.markRead(ana, s.chunk.id);
check("a section with a question is followed by it", s.kind === "retrieval" && s.item.id === m1.retrieval[0]);
L.answerStep(ana, s.item.id, 1);
const card = d.prepare("SELECT * FROM fsrs_cards WHERE intern_id = ? AND content_id = ?").get(ana, m1.retrieval[0]);
check("a retrieval answer makes a review card", Boolean(card));
check("and logs its first review", d.prepare("SELECT COUNT(*) AS n FROM review_logs WHERE intern_id = ? AND content_id = ?").get(ana, m1.retrieval[0]).n === 1);
check("the checkpoint can't be submitted before the sections are done", throwsWith(() => L.submitCheckpoint(ana, 1, answersFor(m1.checkpoint)), 409));

s = study(ana, 1);
check("sections without a question just move on", s.kind === "checkpoint");
check("every section was read", d.prepare("SELECT COUNT(*) AS n FROM attempts WHERE intern_id = ? AND context = 'chunk' AND response = 'read'").get(ana).n === m1.chunks.length);
check("the checkpoint has every approved question, no answers", s.items.length === 10 && s.items.every((i) => !("answer" in i)));

// ---------------------------------------------------------------- checkpoint

check("a partly answered checkpoint is refused", throwsWith(() => L.submitCheckpoint(ana, 1, { [m1.checkpoint[0]]: 1 }), 400));
let r = L.submitCheckpoint(ana, 1, answersFor(m1.checkpoint, 2));
check("8 of 10 doesn't pass at 85%", r.passed === false && r.score === 0.8);
check("a failed checkpoint shows no answers", !("items" in r) && !JSON.stringify(r).includes("rationale"));
check("it names sections to reread", r.revisit.length > 0);
check("the intern has to wait to retake it", L.nextStep(ana, 1).kind === "checkpoint_wait");
check("and a retake now is refused", throwsWith(() => L.submitCheckpoint(ana, 1, answersFor(m1.checkpoint)), 409));
check("module 2 is still locked", L.overview(ana)[1].state === "locked");
check("a failed checkpoint adds no review cards", d.prepare("SELECT COUNT(*) AS n FROM fsrs_cards f JOIN content c ON c.id = f.content_id WHERE f.intern_id = ? AND c.type = 'checkpoint_q'").get(ana).n === 0);

ageCheckpoint(ana, L.CHECKPOINT_RETRY_HOURS + 1);
check("after the wait the checkpoint is back", L.nextStep(ana, 1).kind === "checkpoint");
r = L.submitCheckpoint(ana, 1, answersFor(m1.checkpoint, 1));
check("9 of 10 passes", r.passed && r.score === 0.9);
check("a pass shows the answers and why", r.items.length === 10 && r.items.every((i) => i.rationale));
ov = L.overview(ana);
check("module 1 is passed", ov[0].state === "passed" && ov[0].checkpointBest === 0.9);
check("module 2 opens", ov[1].state === "open");
const cpCards = d.prepare("SELECT * FROM fsrs_cards f JOIN content c ON c.id = f.content_id WHERE f.intern_id = ? AND c.type = 'checkpoint_q'").all(ana);
check("checkpoint questions join the review", cpCards.length === 10);
check("due tomorrow, not now", cpCards.every((c) => new Date(c.due) > new Date(Date.now() + 20 * 3600e3)));
check("a passed module shows as passed", L.nextStep(ana, 1).kind === "passed");
check("the checkpoint is audited", d.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'checkpoint_submitted'").get().n === 2);

// ---------------------------------------------------------------- other interns

check("another intern starts at the beginning", L.nextStep(ben, 1).kind === "pretest");
check("and has no cards", d.prepare("SELECT COUNT(*) AS n FROM fsrs_cards WHERE intern_id = ?").get(ben).n === 0);
check("and module 2 locked", L.overview(ben)[1].state === "locked");

// ---------------------------------------------------------------- modules 2 and 3

const m2 = approveModule(2);
study(ana, 2);
L.submitCheckpoint(ana, 2, answersFor(m2.checkpoint));
check("module 2 passes on the checkpoint alone", L.overview(ana)[1].state === "passed");
const m3 = approveModule(3, { retrievalOn: 2 });
study(ana, 3);
r = L.submitCheckpoint(ana, 3, answersFor(m3.checkpoint));
ov = L.overview(ana);
check("module 3 checkpoint passes", r.passed && ov[2].checkpointPassed);
check("but module 3 isn't passed without a rehearsal", ov[2].state !== "passed" && ov[2].awaitingRehearsal);
check("so module 4 stays locked", ov[3].state === "locked");
check("the step says a rehearsal is next", L.nextStep(ana, 3).kind === "awaiting_rehearsal");

// ---------------------------------------------------------------- daily review

const later = new Date(Date.now() + 3 * 86400e3);
let q = L.dailyQueue(ana, later);
check("cards come due", q.total > 0);
const mods = q.cards.map((c) => c.module_number);
check("the queue mixes modules", new Set(mods).size >= 2);
const repeats = mods.slice(1).filter((m, i) => m === mods[i]).length;
const counts = Object.values(mods.reduce((a, m) => ((a[m] = (a[m] || 0) + 1), a), {}));
// The fewest back-to-back repeats possible given how many each module has.
check("and interleaves them as far as the mix allows", repeats <= Math.max(0, 2 * Math.max(...counts) - mods.length - 1));
check("the day is capped", q.cards.length <= L.DAILY_LIMIT);
check("interleave never drops or duplicates a card", L.interleave([{ module_number: 1, content_id: 1 }, { module_number: 1, content_id: 2 }, { module_number: 2, content_id: 3 }]).map((c) => c.content_id).sort().join() === "1,2,3");
check("interleave alternates when it can", L.interleave([{ module_number: 1 }, { module_number: 1 }, { module_number: 2 }]).map((c) => c.module_number).join() === "1,2,1");

const nr = L.nextReview(ana, later);
check("a review question has no answer key", nr.item && !("answer" in nr.item));
check("a question not yet due is refused", throwsWith(() => L.answerReview(ana, m1.checkpoint[0], 1, new Date()), 409));
const before = d.prepare("SELECT * FROM fsrs_cards WHERE intern_id = ? AND content_id = ?").get(ana, nr.item.id);
const good = L.answerReview(ana, nr.item.id, 1, later);
const after = d.prepare("SELECT * FROM fsrs_cards WHERE intern_id = ? AND content_id = ?").get(ana, nr.item.id);
check("a right answer pushes the card out", good.correct && new Date(after.due) > later && after.reps === before.reps + 1);
check("the review is logged as Good", d.prepare("SELECT rating FROM review_logs WHERE intern_id = ? AND content_id = ? ORDER BY id DESC").get(ana, nr.item.id).rating === 3);
check("it's no longer due today", throwsWith(() => L.answerReview(ana, nr.item.id, 1, later), 409));

const nr2 = L.nextReview(ana, later);
L.answerReview(ana, nr2.item.id, 0, later);
check("a wrong answer is logged as Again", d.prepare("SELECT rating FROM review_logs WHERE intern_id = ? AND content_id = ? ORDER BY id DESC").get(ana, nr2.item.id).rating === 1);
check("and comes back soon", new Date(d.prepare("SELECT due FROM fsrs_cards WHERE intern_id = ? AND content_id = ?").get(ana, nr2.item.id).due) < new Date(later.getTime() + 86400e3));
check("review attempts are recorded", d.prepare("SELECT COUNT(*) AS n FROM attempts WHERE intern_id = ? AND context = 'review'").get(ana).n === 2);

// Edits keep the card; retiring drops the question from review.
const target = m1.retrieval[1];
const v2 = C.edit(target, lukas, { ...mcq("M1 retrieval 2, reworded?") });
C.approve(v2, lukas);
check("an edited question keeps its review card", Boolean(d.prepare("SELECT 1 FROM fsrs_cards WHERE intern_id = ? AND content_id = ?").get(ana, v2)));
check("on the new version only", !d.prepare("SELECT 1 FROM fsrs_cards WHERE intern_id = ? AND content_id = ?").get(ana, target));
C.retire(m1.retrieval[2], lukas, "Testing retirement.");
check("a retired question leaves the review", !L.dailyQueue(ana, new Date(Date.now() + 120 * 86400e3)).cards.some((c) => c.content_id === m1.retrieval[2]));

// An edited chunk keeps its place and its question.
const c1v2 = C.edit(m1.chunks[0], lukas, { ...JSON.parse(d.prepare("SELECT payload_json FROM content WHERE id = ?").get(m1.chunks[0]).payload_json), body: "Reworded section." });
C.approve(c1v2, lukas);
const mc = L.moduleContent(1);
check("an edited chunk still has its question", mc.retrieval.get(c1v2)?.id === m1.retrieval[0]);
check("and an intern who read it isn't sent back", L.nextStep(ana, 1).kind === "passed");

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
check("an intern reaches /learn", passes(proxy(req("/learn/1", ["intern"]))));
check("an intern reaches the learn API", passes(proxy(req("/api/learn/step", ["intern"]))));
check("a site supervisor is kept off /learn", !passes(proxy(req("/learn", ["site_supervisor", "admin"]))));
check("a program supervisor is kept off /daily", !passes(proxy(req("/daily", ["program_supervisor"]))));
check("a non-intern gets 403 from the learn API", proxy(req("/api/learn/review", ["site_supervisor"])).status === 403);
check("/learning is not caught by the /learn prefix", passes(proxy(req("/learning", ["site_supervisor"]))));

done("learn");
