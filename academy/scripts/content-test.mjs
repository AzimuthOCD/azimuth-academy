// Review queue (hard rule 3) and the guards on every content write.
//
// What must hold:
// - Interns read approved rows only. Nothing else leaks through approvedContent.
// - Approval needs a complete payload, a clean framing guard and a clean
//   identifier screen. An unparaphrased BTTI chunk can't be approved.
// - Approved rows are never edited in place; a revision supersedes, and
//   approving it retires the old row.
// - Every decision is audited. Reject and retire need a reason.
// - The proxy keeps everyone but site supervisors off /review.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, done } from "./_harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-content-"));
process.env.DB_PATH = path.join(dir, "c.sqlite");

const C = await import("../lib/content.js");
const { getDb } = await import("../lib/db.js");
const { importCurriculum } = await import("../lib/curriculum.js");

const d = getDb();
const reviewer = Number(d.prepare("INSERT INTO users (email, display_name) VALUES ('lukas@azimuthocd.com', 'Lukas Snear')").run().lastInsertRowid);

const throwsReview = (fn, status) => {
  try {
    fn();
    return false;
  } catch (e) {
    return e instanceof C.ReviewError && (status == null || e.status === status) ? e : false;
  }
};

// ---------------------------------------------------------------- validation

const goodMcq = {
  stem: "What does response prevention block?",
  options: ["The compulsion that would end the exposure early", "The trigger", "Any thought about the fear"],
  answer: 0,
  rationale: "Response prevention stops the ritual so the client can learn the feared outcome doesn't follow.",
};
check("complete mcq validates", C.validatePayload("checkpoint_q", goodMcq).length === 0);
check("mcq answer out of range fails", C.validatePayload("checkpoint_q", { ...goodMcq, answer: 3 }).length > 0);
check("mcq with two options fails", C.validatePayload("checkpoint_q", { ...goodMcq, options: ["a", "b"] }).length > 0);
check("loose mode accepts an incomplete draft", C.validatePayload("checkpoint_q", { stem: "x" }, { strict: false }).length === 0);
check("unknown type is refused", C.validatePayload("essay", {}).length > 0);
check("chunk without body fails strict", C.validatePayload("chunk", { title: "t" }).length > 0);
check("BTTI chunk names the paraphrase in its error", C.validatePayload("chunk", { title: "t", needs_paraphrase: true })[0].includes("paraphrase"));
check("faded worked example needs blanks", C.validatePayload("worked_example", {
  title: "t", skill: "hierarchy", case: "c", fade: 1, steps: [{ label: "a", text: "b" }, { label: "c", text: "d" }],
}).length > 0);
check("rubric item needs all four anchors", C.validatePayload("rubric", {
  title: "t", items: [{ id: "a", label: "b", anchors: { 1: "x", 2: "y", 3: "z" } }],
}).length > 0);

// ---------------------------------------------------------------- guards

const flagged = { ...goodMcq, rationale: "Stay in the exposure until the anxiety comes down by half." };
check("guard catches a habituation rationale", C.guardPayload(flagged).framing.length > 0);
check("insertDraft refuses a draft that trips the framing guard", throwsReview(() => C.insertDraft({ type: "checkpoint_q", moduleNumber: 1, payload: flagged })));
check("identifier in a payload is caught", C.guardPayload({ ...goodMcq, stem: "Call the client at 512-555-0142 before the session." }).phi.length > 0);
check("cited author names in source_citations are not flagged", C.guardPayload({ title: "t", body: "b", source_citations: ["Alec Pollard, Sanjaya Saxena 2024"] }).phi.length === 0);

// ---------------------------------------------------------------- lifecycle

const id = C.insertDraft({ type: "checkpoint_q", moduleNumber: 2, payload: goodMcq, generatedBy: "test" });
check("new rows are drafts", C.getContent(id).status === "draft");
check("drafts are invisible to interns", C.approvedContent().length === 0);

const incomplete = C.insertDraft({ type: "checkpoint_q", moduleNumber: 2, payload: { stem: "Only a stem" } });
check("incomplete draft can't be approved (422)", throwsReview(() => C.approve(incomplete, reviewer), 422));

check("reject needs a reason", throwsReview(() => C.reject(incomplete, reviewer, "  ")));
check("a reject note with an identifier is blocked", throwsReview(() => C.reject(incomplete, reviewer, "Like the one we saw on 03/14/2025"), 422));
C.reject(incomplete, reviewer, "Missing options and a rationale.");
check("rejected row is rejected", C.getContent(incomplete).status === "rejected");
check("rejected rows are invisible to interns", C.approvedContent().length === 0);
C.edit(incomplete, reviewer, goodMcq);
check("editing a rejected row returns it to draft", C.getContent(incomplete).status === "draft");

C.approve(id, reviewer, "Good.");
let row = C.getContent(id);
check("approve sets approved, reviewer and time", row.status === "approved" && row.reviewed_by === reviewer && Boolean(row.reviewed_at));
check("approved row is visible to interns", C.approvedContent({ type: "checkpoint_q", moduleNumber: 2 }).map((r) => r.id).includes(id));
check("approved rows can't be approved twice (409)", throwsReview(() => C.approve(id, reviewer), 409));

// Revision path.
const revised = { ...goodMcq, stem: "What does response prevention stop the client from doing?" };
const v2 = C.edit(id, reviewer, revised);
check("editing an approved row makes a new row", v2 !== id);
check("the approved original is untouched", C.getContent(id).payload.stem === goodMcq.stem && C.getContent(id).status === "approved");
check("the revision is a v2 draft that supersedes it", C.getContent(v2).status === "draft" && C.getContent(v2).supersedes_id === id && C.getContent(v2).version === 2);
check("interns still see v1 until v2 is approved", C.approvedContent({ type: "checkpoint_q" }).every((r) => r.id !== v2));
check("a second revision of the same row is refused (409)", throwsReview(() => C.edit(id, reviewer, revised), 409));
C.approve(v2, reviewer);
check("approving v2 retires v1", C.getContent(id).status === "retired");
check("interns now see v2 and not v1", (() => { const ids = C.approvedContent({ type: "checkpoint_q" }).map((r) => r.id); return ids.includes(v2) && !ids.includes(id); })());
check("retired rows can't be edited", throwsReview(() => C.edit(id, reviewer, goodMcq), 409));
check("history links v1 and v2", C.history(v2).earlier.some((r) => r.id === id) && C.history(id).later.some((r) => r.id === v2));

check("edit with an identifier is blocked and not stored", (() => {
  const e = throwsReview(() => C.edit(incomplete, reviewer, { ...goodMcq, stem: "Email me at someone@example.com" }), 422);
  return e && e.phi.length > 0 && !C.getContent(incomplete).payload.stem.includes("@");
})());
check("edit that trips the framing guard is blocked", throwsReview(() => C.edit(incomplete, reviewer, flagged), 422));

check("retire needs a reason", throwsReview(() => C.retire(v2, reviewer, "")));
C.retire(v2, reviewer, "Superseded by the module 2 rewrite.");
check("retired content leaves the intern view", C.approvedContent({ type: "checkpoint_q" }).every((r) => r.id !== v2));

const actions = d.prepare("SELECT action FROM audit_log WHERE action LIKE 'content_%'").all().map((r) => r.action);
for (const a of ["content_approved", "content_rejected", "content_edited", "content_revised", "content_retired"]) {
  check(`audit records ${a}`, actions.includes(a));
}

// ---------------------------------------------------------------- curriculum

const cur = JSON.parse(fs.readFileSync(path.join(here, "..", "content", "curriculum", "curriculum.json"), "utf8"));
const imp = importCurriculum(cur);
check("curriculum imports as drafts", imp.imported && imp.chunks > 0);
check("no imported chunk is visible to interns", C.approvedContent({ type: "chunk" }).length === 0);
const btti = d.prepare("SELECT * FROM content WHERE type = 'chunk' AND btti_derived = 1 LIMIT 1").get();
check("a BTTI chunk is blocked from approval until paraphrased", throwsReview(() => C.approve(btti.id, reviewer), 422));
check("BTTI chunks keep their citation", d.prepare("SELECT COUNT(*) n FROM content WHERE btti_derived = 1 AND citation = ''").get().n === 0);
const plain = d.prepare("SELECT * FROM content WHERE type = 'chunk' AND btti_derived = 0 LIMIT 1").get();
check("a non-BTTI chunk also needs intern-facing body text", C.approvalBlockers(plain).some((r) => r.includes("body")));
const withBody = C.edit(plain.id, reviewer, { ...JSON.parse(plain.payload_json), body: "Build the hierarchy with the client, from the formulation. It guides order but isn't a rigid ladder." });
C.approve(withBody, reviewer);
check("a chunk with body text can be approved", C.getContent(withBody).status === "approved");
check("importing the same export twice is a no-op", importCurriculum(cur).imported === false);

// ---------------------------------------------------------------- proxy

process.env.SESSION_SECRET = "x".repeat(40);
// Next's bundler resolves "next/server" without an extension; plain node ESM
// doesn't. This hook maps it for the test only, so proxy.js runs unchanged.
const { register } = await import("node:module");
register("data:text/javascript," + encodeURIComponent(
  "export async function resolve(s, c, n) { return n(s === 'next/server' ? 'next/server.js' : s, c); }"
), import.meta.url);
const { proxy } = await import("../proxy.js");
const { issueSession, SESSION_COOKIE } = await import("../lib/session.js");
const { NextRequest } = await import("next/server");
// ---------------------------------------------------------------- next item

// Next walks a module's waiting items in queue order, wraps at the end, and
// skips anything already decided.
{
  const m = 8;
  C.insertDraft({ type: "checkpoint_q", moduleNumber: m, ord: 1, payload: goodMcq, generatedBy: "test" });
  C.insertDraft({ type: "checkpoint_q", moduleNumber: m, ord: 2, payload: { ...goodMcq, stem: "Second?" }, generatedBy: "test" });
  C.insertDraft({ type: "pretest_q", moduleNumber: m, ord: 0, payload: { ...goodMcq, stem: "Third?" }, generatedBy: "test" });
  const order = C.listQueue({ status: "draft", moduleNumber: m }).map((r) => r.id);
  const walk = order.map((rid) => C.nextDraft(C.getContent(rid))?.id);
  check("next follows queue order", walk.slice(0, -1).every((n, i) => n === order[i + 1]), JSON.stringify({ order, walk }));
  check("next wraps to the first waiting item", walk.at(-1) === order[0]);
  const back = order.map((rid) => C.prevDraft(C.getContent(rid))?.id);
  check("previous follows queue order backwards", back.slice(1).every((n, i) => n === order[i]));
  check("previous wraps to the last waiting item", back[0] === order.at(-1));
  check("next counts the others waiting", C.nextDraft(C.getContent(order[0])).left === order.length - 1);
  C.reject(order[1], reviewer, "test");
  check("next skips a decided item", C.nextDraft(C.getContent(order[0]))?.id === order[2]);
  check("previous skips a decided item", C.prevDraft(C.getContent(order[2]))?.id === order[0]);
  check("previous works from a decided item", C.prevDraft(C.getContent(order[1]))?.id === order[0]);
  check("next works from a decided item", C.nextDraft(C.getContent(order[1]))?.id === order[2]);
  check("next stays in the module", C.listQueue({ status: "draft", moduleNumber: m }).every((r) => C.nextDraft(C.getContent(r.id)) == null || C.getContent(C.nextDraft(C.getContent(r.id)).id).module_number === m));
}
{
  // With the queue filtered to one type, next stays in that type.
  const m = 8;
  for (const ord of [3, 4]) C.insertDraft({ type: "checkpoint_q", moduleNumber: m, ord, payload: { ...goodMcq, stem: `More ${ord}?` }, generatedBy: "test" });
  const order = C.listQueue({ status: "draft", moduleNumber: m, type: "checkpoint_q" }).map((r) => r.id);
  const walk = order.map((rid) => C.nextDraft(C.getContent(rid), { type: "checkpoint_q" })?.id);
  check("next with a type stays in that type", walk.every((n) => n == null || C.getContent(n).type === "checkpoint_q"));
  check("next with a type wraps within it", order.length > 2 && walk.at(-1) === order[0]);
  const pre = C.listQueue({ status: "draft", moduleNumber: m, type: "pretest_q" })[0].id;
  check("next with a type from another type lands in the filtered type", C.getContent(C.nextDraft(C.getContent(pre), { type: "checkpoint_q" }).id).type === "checkpoint_q");
  const typedBack = order.map((rid) => C.prevDraft(C.getContent(rid), { type: "checkpoint_q" })?.id);
  check("previous with a type stays in it and wraps", typedBack[0] === order.at(-1) && typedBack.slice(1).every((n, i) => n === order[i]));
  check("next with a type counts only that type", C.nextDraft(C.getContent(order[0]), { type: "checkpoint_q" }).left === order.length - 1);
  const only = C.listQueue({ status: "draft", moduleNumber: m, type: "pretest_q" });
  check("nothing next when it's the only one of its type", only.length !== 1 || C.nextDraft(C.getContent(only[0].id), { type: "pretest_q" }) === null);
}
{
  const m = 10;
  const ids = C.listQueue({ status: "draft", moduleNumber: m }).map((r) => r.id);
  for (const rid of ids.slice(1)) C.reject(rid, reviewer, "test");
  check("nothing next when it's the only one waiting", C.nextDraft(C.getContent(ids[0])) === null);
  check("nothing previous either", C.prevDraft(C.getContent(ids[0])) === null);
}

const req = (p, roles) => {
  const headers = roles ? { cookie: `${SESSION_COOKIE}=${issueSession(1, roles)}` } : {};
  return new NextRequest(new URL(p, "http://localhost:3000"), { headers });
};
const passes = (r) => r.status === 200 && r.headers.get("x-middleware-next") === "1";
check("anonymous /review redirects to login", proxy(req("/review")).headers.get("location")?.endsWith("/login"));
check("intern is kept off /review", !passes(proxy(req("/review", ["intern"]))));
check("admin without site supervisor is kept off /review", !passes(proxy(req("/review/3", ["admin"]))));
check("intern gets 403 from the review API", proxy(req("/api/review/1", ["intern"])).status === 403);
check("program supervisor gets 403 from the review API", proxy(req("/api/review/1", ["program_supervisor"])).status === 403);
check("site supervisor reaches /review", passes(proxy(req("/review", ["site_supervisor"]))));
check("site supervisor reaches the review API", passes(proxy(req("/api/review/1", ["site_supervisor"]))));
check("/reviewer is not caught by the /review prefix", passes(proxy(req("/reviewer", ["intern"]))));

done("content");
