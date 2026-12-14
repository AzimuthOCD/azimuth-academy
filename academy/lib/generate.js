// Content generation into the review queue (PR 4b).
//
// A site supervisor asks for drafts for one module ("chunk text, retrieval
// questions, checkpoint..."). That creates a generation_jobs row and returns
// at once; the work runs in this server process, one job at a time, and the
// review page polls the row. Everything a job makes is a DRAFT (hard rule 3).
//
// Each item is checked before it is stored, and dropped if it fails:
// - complete for its type (lib/content.js validatePayload, strict)
// - framing guard (hard rule 2) and identifier screen (hard rule 1)
// - BTTI paraphrases only: no run of 8+ words shared with the slide
//   (lib/overlap.js), because BTTI slides are never reproduced verbatim
// Failed items get one retry with the reasons; what still fails is dropped
// and the job log records how many and which rule ids, never the text.
//
// Cost control: one job runs at a time across the whole app, each task is one
// model call (plus at most one retry), and tasks skip work that already
// exists, so pressing the button twice doesn't double the queue or the bill.

import crypto from "node:crypto";
import { getDb, audit } from "./db.js";
import { llm } from "./llm.js";
import { INHIBITORY_FRAME } from "./prompts/framing.js";
import { DRAFTER_ROLE, BTTI_RULE, TASKS, WORKED_SKILL_GUIDE } from "./prompts/generate.js";
import { insertDraft, fillDraft, validatePayload, guardPayload, WORKED_SKILLS, VIGNETTE_SUBTYPES, DIFFICULTIES, SEVERITIES, INSIGHT } from "./content.js";
import { REHEARSAL_SKILLS, SKILL_BY_MODULE, SKILL_LABELS, SKILL_GUIDE } from "./skills.js";
import { copiesSource, RUN_LIMIT } from "./overlap.js";

export const TASK_LABELS = {
  chunk_text: "Chunk text",
  retrieval: "Retrieval questions (one per chunk)",
  pretest: "Pretest (5)",
  checkpoint: "Checkpoint (10)",
  explain_why: "Explain why (3)",
  scenario: "Troubleshooting scenarios (4)",
  worked_example: "Worked and faded examples",
  rubric: "Rehearsal rubric",
  vignette: "Rehearsal vignettes (3)",
};
export const TASK_ORDER = Object.keys(TASK_LABELS);

// Which skills get worked examples in which module. A clinical mapping from
// the spec's list ("building a hierarchy, functional analysis of a ritual,
// spotting covert rituals and reassurance seeking, designing exposures...,
// writing response prevention plans") onto the deck's modules. Lukas can move
// these; nothing else depends on the mapping.
export const WORKED_BY_MODULE = {
  3: ["formulation", "functional_analysis"],
  4: ["hierarchy"],
  5: ["exposure_design", "rp_plan"],
  6: ["covert_rituals"],
};
// Troubleshooting scenarios come from the Module 9 troubleshooting table.
export const SCENARIO_MODULES = [9];

export function tasksFor(moduleNumber) {
  return TASK_ORDER.filter((t) =>
    (t !== "worked_example" || WORKED_BY_MODULE[moduleNumber]) &&
    (t !== "scenario" || SCENARIO_MODULES.includes(moduleNumber)) &&
    ((t !== "rubric" && t !== "vignette") || SKILL_BY_MODULE[moduleNumber]));
}

// ---------------------------------------------------------------- schemas
// Structured output schemas. Every object closes with additionalProperties
// false and lists every property as required, as the API requires. Range
// rules (answer within options, 3 to 5 options) are checked in content.js.

const str = { type: "string" };
const strs = { type: "array", items: str };
const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const MCQ = obj({ stem: str, options: strs, answer: { type: "integer" }, rationale: str });
const items = (item) => obj({ items: { type: "array", items: item } });

const SCHEMAS = {
  chunk_text: obj({ title: str, body: str }),
  retrieval: items(MCQ),
  pretest: items(MCQ),
  checkpoint: items(MCQ),
  explain_why: items(obj({ prompt: str, model_answer: str, key_points: strs, misconceptions: strs })),
  scenario: items(obj({ scenario: str, question: str, model_answer: str, key_points: strs })),
  worked_example: items(obj({
    title: str, skill: { type: "string", enum: WORKED_SKILLS }, case: str,
    steps: { type: "array", items: obj({ label: str, text: str }) },
    fade: { type: "integer" }, blanks: { type: "array", items: { type: "integer" } }, takeaway: str,
  })),
};

const ANCHORS = obj({ 1: str, 2: str, 3: str, 4: str });
SCHEMAS.rubric = items(obj({
  title: str, skill: { type: "string", enum: REHEARSAL_SKILLS },
  items: { type: "array", items: obj({ id: str, label: str, anchors: ANCHORS }) },
}));
SCHEMAS.vignette = items(obj({
  title: str, subtype: { type: "string", enum: VIGNETTE_SUBTYPES }, presenting: str,
  profile: obj({ obsessions: strs, overt_rituals: strs, covert_rituals: strs, reassurance_style: str, avoidance: strs, parent: str }),
  difficulty: { type: "string", enum: DIFFICULTIES }, severity: { type: "string", enum: SEVERITIES },
  insight: { type: "string", enum: INSIGHT }, accommodation: str,
}));

export const CONTENT_TYPE = {
  retrieval: "retrieval_q", pretest: "pretest_q", checkpoint: "checkpoint_q",
  explain_why: "explain_why", scenario: "scenario_q", worked_example: "worked_example",
  rubric: "rubric", vignette: "vignette",
};

const promptHash = (task) => crypto.createHash("sha256").update(DRAFTER_ROLE + BTTI_RULE + TASKS[task]).digest("hex").slice(0, 10);

// ---------------------------------------------------------------- context

function moduleRow(number) {
  return getDb().prepare("SELECT * FROM modules WHERE number = ?").get(number);
}

/**
 * The module's current chunks: the newest live row per slide (an approved
 * row, or a draft that isn't a pending revision of an approved one).
 */
export function chunksFor(moduleId) {
  const rows = getDb().prepare(`SELECT * FROM content WHERE type = 'chunk' AND module_id = ?
    AND status IN ('draft','approved') ORDER BY ord, id`).all(moduleId);
  const pendingOf = new Set(rows.filter((r) => r.status === "draft" && r.supersedes_id).map((r) => r.supersedes_id));
  return rows
    .filter((r) => !(r.status === "draft" && r.supersedes_id))
    .map((r) => ({ ...r, payload: JSON.parse(r.payload_json), hasRevision: pendingOf.has(r.id) }));
}

export function sourceSlide(slide) {
  return getDb().prepare("SELECT text FROM source_slides WHERE slide = ?").get(Number(slide))?.text || null;
}

// Deterministic text: same module state, same bytes, so the cached block hits.
function moduleContext(mod, chunks) {
  const objectives = JSON.parse(mod.objectives_json || "[]").filter((o) => o.status === "approved").map((o) => o.text);
  const parts = [`MODULE ${mod.number}: ${mod.title}`, "", "Learning objectives:", ...objectives.map((o, i) => `${i + 1}. ${o}`), "", "Curriculum sections:"];
  for (const c of chunks) {
    const p = c.payload;
    parts.push("", `## Section ${c.id} (slide ${c.slide_refs}): ${p.title}${c.btti_derived ? " [adapted from IOCDF BTTI material]" : ""}`);
    if (p.body) parts.push(p.body);
    else if (c.btti_derived) parts.push("(Not yet written in program words. Do not write questions from this section.)");
    else parts.push(...(p.lines || []), ...(p.speaker_notes?.length ? ["Speaker notes:", ...p.speaker_notes] : []));
  }
  return parts.join("\n");
}

function systemFor(mod, chunks, extra) {
  const blocks = [
    { text: `${INHIBITORY_FRAME}\n\n${DRAFTER_ROLE}\n\n${BTTI_RULE}`, cache: true },
    { text: moduleContext(mod, chunks), cache: true },
  ];
  if (extra) blocks.push({ text: extra });
  return blocks;
}

// ---------------------------------------------------------------- checks

export function checkItem(type, payload, source) {
  const reasons = validatePayload(type, payload, { strict: true });
  const g = guardPayload(payload);
  for (const h of g.framing) reasons.push(`framing:${h.id}`);
  for (const h of g.phi) reasons.push(`identifier:${h.id}`);
  if (source) {
    const run = copiesSource(payload, source);
    if (run >= RUN_LIMIT) reasons.push(`verbatim:${run}_words`);
  }
  return reasons;
}

// ---------------------------------------------------------------- runner

// The worker's promise while it runs, so a caller (a test, or a second kick)
// can wait on the same run instead of starting another.
let worker = null;

export function createJob({ moduleNumber, tasks, userId }) {
  const mod = moduleRow(Number(moduleNumber));
  if (!mod) throw new Error(`no module ${moduleNumber}`);
  const allowed = tasksFor(mod.number);
  const picked = TASK_ORDER.filter((t) => tasks.includes(t) && allowed.includes(t));
  if (!picked.length) throw new Error("Pick at least one thing to draft.");
  const id = Number(getDb().prepare("INSERT INTO generation_jobs (module_id, tasks_json, created_by) VALUES (?,?,?)")
    .run(mod.id, JSON.stringify(picked), userId ?? null).lastInsertRowid);
  audit(userId ? `user:${userId}` : "system", "generation_requested", { job: id, module: mod.number, tasks: picked });
  kick();
  return id;
}

export function jobsFor(moduleNumber, limit = 10) {
  return getDb().prepare(`SELECT j.*, m.number AS module_number FROM generation_jobs j JOIN modules m ON m.id = j.module_id
    WHERE (? IS NULL OR m.number = ?) ORDER BY j.id DESC LIMIT ?`).all(moduleNumber ?? null, moduleNumber ?? null, limit)
    .map((j) => ({ ...j, tasks: JSON.parse(j.tasks_json), log: JSON.parse(j.log_json) }));
}

/** At boot: a job the last process was running can't still be running. */
export function markInterrupted() {
  return getDb().prepare("UPDATE generation_jobs SET status = 'interrupted', finished_at = datetime('now'), error = 'server restarted' WHERE status = 'running'").run().changes;
}

/** Starts the worker if it isn't already going. Returns its promise. */
export function kick() {
  if (worker) return worker;
  worker = (async () => {
    try {
      for (;;) {
        const job = getDb().prepare("SELECT * FROM generation_jobs WHERE status = 'queued' ORDER BY id LIMIT 1").get();
        if (!job) break;
        await runJob(job);
      }
    } finally {
      worker = null;
    }
  })();
  return worker;
}

async function runJob(job) {
  const d = getDb();
  d.prepare("UPDATE generation_jobs SET status = 'running', started_at = datetime('now') WHERE id = ?").run(job.id);
  const mod = d.prepare("SELECT * FROM modules WHERE id = ?").get(job.module_id);
  const tokens = { input: 0, output: 0 };
  const log = [];
  const save = () => d.prepare("UPDATE generation_jobs SET log_json = ?, input_tokens = ?, output_tokens = ? WHERE id = ?")
    .run(JSON.stringify(log), tokens.input, tokens.output, job.id);
  try {
    for (const task of JSON.parse(job.tasks_json)) {
      const entry = { task, made: 0, dropped: 0, skipped: [], reasons: {} };
      log.push(entry);
      save();
      await RUNNERS[task]({ mod, entry, tokens });
      save();
    }
    d.prepare("UPDATE generation_jobs SET status = 'done', finished_at = datetime('now') WHERE id = ?").run(job.id);
  } catch (e) {
    save();
    // The message is ours or the SDK's (a status, a refusal category), never
    // model output or curriculum text.
    d.prepare("UPDATE generation_jobs SET status = 'failed', finished_at = datetime('now'), error = ? WHERE id = ?").run(String(e.message).slice(0, 300), job.id);
    console.error(`[generate] job ${job.id} failed: ${e.message}`);
  }
  audit("system", "generation_finished", { job: job.id, module: mod.number, log: log.map(({ task, made, dropped }) => ({ task, made, dropped })) });
}

function tally(entry, reasons) {
  entry.dropped++;
  for (const r of reasons) {
    const key = r.split(":")[0].split(" ")[0];
    entry.reasons[key] = (entry.reasons[key] || 0) + 1;
  }
}

async function call({ task, mod, chunks, extra, user, tokens, mock }) {
  const r = await llm({ job: "draft", system: systemFor(mod, chunks, extra), user, schema: SCHEMAS[task], mock });
  if (r.usage) {
    tokens.input += (r.usage.input_tokens || 0) + (r.usage.cache_read_input_tokens || 0) + (r.usage.cache_creation_input_tokens || 0);
    tokens.output += r.usage.output_tokens || 0;
  }
  let parsed;
  try {
    parsed = JSON.parse(r.text);
  } catch {
    throw new Error(`${task}: model reply was not valid JSON`);
  }
  return { parsed, generatedBy: `${r.model}:${task}:${promptHash(task)}` };
}

/**
 * Asks for a batch of items, checks each, retries the failures once with the
 * reasons, and stores what passes. `place` returns insertDraft options.
 */
async function batch({ task, mod, chunks, extra, user, tokens, entry, want, place, source, mock }) {
  const type = CONTENT_TYPE[task];
  let { parsed, generatedBy } = await call({ task, mod, chunks, extra, user, tokens, mock });
  let candidates = (parsed.items || []).slice(0, want);
  for (let attempt = 0; attempt < 2; attempt++) {
    const failed = [];
    for (const item of candidates) {
      const reasons = checkItem(type, item, source);
      if (reasons.length) {
        failed.push({ item, reasons });
        continue;
      }
      try {
        insertDraft({ type, ...place(item), payload: item, generatedBy });
        entry.made++;
      } catch (e) {
        failed.push({ item, reasons: e.reasons?.length ? e.reasons.map((x) => `framing:${x}`) : [`store:${e.message}`] });
      }
    }
    if (!failed.length || attempt === 1) {
      for (const f of failed) tally(entry, f.reasons);
      return;
    }
    // One retry: same context, the problems named, replacements requested.
    const fix = `${user}\n\nSome items you wrote could not be used. Write ${failed.length} replacement item${failed.length === 1 ? "" : "s"} that avoid these problems:\n${failed.map((f, i) => `${i + 1}. ${f.reasons.join("; ")}`).join("\n")}`;
    ({ parsed, generatedBy } = await call({ task, mod, chunks, extra, user: fix, tokens, mock }));
    candidates = (parsed.items || []).slice(0, failed.length);
  }
}

function existing(type, moduleId, chunkId) {
  return getDb().prepare(`SELECT COUNT(*) AS n FROM content WHERE type = ? AND module_id = ? AND status IN ('draft','approved')
    ${chunkId ? "AND chunk_id = ?" : ""}`).get(...[type, moduleId, chunkId].filter((x) => x != null)).n;
}

export const withBody = (chunks) => chunks.filter((c) => c.payload.body);

const RUNNERS = {
  async chunk_text({ mod, entry, tokens }) {
    const chunks = chunksFor(mod.id);
    for (const c of chunks) {
      if (c.status !== "draft" || c.payload.body) continue;
      const source = c.btti_derived ? sourceSlide(c.slide_refs) : null;
      if (c.btti_derived && !source) {
        entry.skipped.push(`slide ${c.slide_refs}: upload the deck export so this BTTI slide can be paraphrased`);
        continue;
      }
      const extra = c.btti_derived
        ? `ORIGINAL SLIDE TEXT, slide ${c.slide_refs}. IOCDF BTTI material: for understanding only. Do not copy its wording or structure.\n\n${source}`
        : null;
      const user = `${TASKS.chunk_text}\n\nWrite section ${c.id} (slide ${c.slide_refs}, "${c.payload.title}").`;
      let ok = false;
      for (let attempt = 0; attempt < 2 && !ok; attempt++) {
        const ask = attempt === 0 ? user : `${user}\n\nYour last version could not be used. Keep to the length and write every sentence in your own words.`;
        const { parsed, generatedBy } = await call({ task: "chunk_text", mod, chunks, extra, user: ask, tokens, mock: mockChunk });
        const payload = { ...c.payload, title: parsed.title || c.payload.title, body: parsed.body };
        const reasons = checkItem("chunk", { title: payload.title, body: payload.body }, source);
        if (reasons.length) {
          if (attempt === 1) tally(entry, reasons);
          continue;
        }
        fillDraft(c.id, payload, generatedBy);
        entry.made++;
        ok = true;
      }
    }
  },

  async retrieval({ mod, entry, tokens }) {
    const chunks = chunksFor(mod.id);
    const ready = withBody(chunks);
    if (!ready.length) return void entry.skipped.push("no chunk has text yet; draft chunk text first");
    for (const c of ready) {
      if (existing("retrieval_q", mod.id, c.id)) continue;
      await batch({
        task: "retrieval", mod, chunks, tokens, entry, want: 1,
        user: `${TASKS.retrieval}\n\nSection ${c.id} (slide ${c.slide_refs}, "${c.payload.title}").`,
        place: () => ({ moduleNumber: mod.number, chunkId: c.id, ord: c.ord, slideRefs: c.slide_refs, citation: c.citation, bttiDerived: Boolean(c.btti_derived) }),
        mock: mockMcq(1),
      });
    }
  },

  pretest: moduleMcq("pretest", "pretest_q", 5),
  checkpoint: moduleMcq("checkpoint", "checkpoint_q", 10),

  async explain_why({ mod, entry, tokens }) {
    await moduleBatch({ task: "explain_why", type: "explain_why", want: 3, mod, entry, tokens, mock: mockExplain });
  },

  async scenario({ mod, entry, tokens }) {
    await moduleBatch({ task: "scenario", type: "scenario_q", want: 4, mod, entry, tokens, mock: mockScenario });
  },

  async worked_example({ mod, entry, tokens }) {
    const chunks = chunksFor(mod.id);
    if (!withBody(chunks).length) return void entry.skipped.push("no chunk has text yet; draft chunk text first");
    for (const skill of WORKED_BY_MODULE[mod.number] || []) {
      const have = getDb().prepare(`SELECT COUNT(*) AS n FROM content WHERE type = 'worked_example' AND module_id = ?
        AND status IN ('draft','approved') AND json_extract(payload_json, '$.skill') = ?`).get(mod.id, skill).n;
      if (have) continue;
      await batch({
        task: "worked_example", mod, chunks, tokens, entry, want: 3,
        user: `${TASKS.worked_example}\n\nSkill: ${skill}. ${WORKED_SKILL_GUIDE[skill]}`,
        place: (item) => ({ moduleNumber: mod.number, ord: item.fade, ...provenance(chunks) }),
        mock: mockWorked(skill),
      });
    }
  },

  // Rehearsal material for the module's skill (lib/skills.js).
  async rubric({ mod, entry, tokens }) {
    const skill = SKILL_BY_MODULE[mod.number];
    await moduleBatch({
      task: "rubric", type: "rubric", want: 1, mod, entry, tokens, mock: mockRubric(skill),
      user: `${TASKS.rubric}\n\nSkill: ${skill} (${SKILL_LABELS[skill]}). ${SKILL_GUIDE[skill]}`,
    });
  },

  async vignette({ mod, entry, tokens }) {
    const skill = SKILL_BY_MODULE[mod.number];
    await moduleBatch({
      task: "vignette", type: "vignette", want: 3, mod, entry, tokens, mock: mockVignettes,
      user: `${TASKS.vignette}\n\nSkill: ${skill} (${SKILL_LABELS[skill]}). ${SKILL_GUIDE[skill]}`,
    });
  },
};

// Module-level items cite every slide the module drew on, and carry the BTTI
// flag and citations if any section they could draw from is BTTI-derived.
export function provenance(chunks) {
  const used = withBody(chunks);
  const btti = used.filter((c) => c.btti_derived);
  return {
    slideRefs: used.map((c) => c.slide_refs).join(", "),
    citation: [...new Set(btti.map((c) => c.citation))].join(" "),
    bttiDerived: btti.length > 0,
  };
}

function moduleMcq(task, type, want) {
  return ({ mod, entry, tokens }) => moduleBatch({ task, type, want, mod, entry, tokens, mock: mockMcq(want) });
}

async function moduleBatch({ task, type, want, mod, entry, tokens, mock, user = TASKS[task] }) {
  const chunks = chunksFor(mod.id);
  if (!withBody(chunks).length) return void entry.skipped.push("no chunk has text yet; draft chunk text first");
  const have = existing(type, mod.id);
  if (have) return void entry.skipped.push(`module already has ${have}; reject or retire them to draft a new set`);
  await batch({
    task, mod, chunks, tokens, entry, want, user, mock,
    place: () => ({ moduleNumber: mod.number, ...provenance(chunks) }),
  });
}

// ---------------------------------------------------------------- offline
// Used when there is no ANTHROPIC_API_KEY (tests, the pre-push gate). Shaped
// exactly like real output so the whole pipeline runs, and written to pass
// the guards.

const MOCK_NOTE = "Mock draft. No model was called.";
function mockChunk() {
  return JSON.stringify({ title: "", body: `${MOCK_NOTE} Exposure gives the client a chance to learn that the feared outcome does not follow when the ritual is held back.\n\nThe clinician coaches without reassurance and asks what the client learned.` });
}
function mockMcq(n) {
  return () => JSON.stringify({ items: Array.from({ length: n }, (_, i) => ({
    stem: `${MOCK_NOTE} Question ${i + 1}: a client asks if their hands are clean enough. What should the clinician do?`,
    options: ["Decline to reassure and coach the client to stay with the uncertainty", "Tell the client their hands look clean", "Suggest one more wash to be safe", "Change the subject to something calming"],
    answer: 0,
    rationale: "Reassurance works like a ritual and blocks the learning the exposure is for.",
  })) });
}
function mockExplain() {
  return JSON.stringify({ items: Array.from({ length: 3 }, (_, i) => ({
    prompt: `${MOCK_NOTE} Prompt ${i + 1}: why does the clinician avoid reassuring the client during an exposure?`,
    model_answer: "Reassurance does the ritual's job for the client, so the client never tests the feared outcome. Without it, the client can learn the outcome does not follow.",
    key_points: ["Reassurance functions like a ritual", "It blocks the test of the feared outcome", "The goal is new learning"],
    misconceptions: ["Reassurance is fine if it is brief"],
  })) });
}
function mockScenario() {
  return JSON.stringify({ items: Array.from({ length: 4 }, (_, i) => ({
    scenario: `${MOCK_NOTE} Scenario ${i + 1}: a client completes exposures but reports no change in avoidance at home.`,
    question: "What would you check first, and why?",
    model_answer: "Check for covert rituals or reassurance seeking during or after exposures, which would block the learning.",
    key_points: ["Covert or mental rituals", "Reassurance seeking", "Whether exposures test the feared outcome"],
  })) });
}
function mockWorked(skill) {
  return () => JSON.stringify({ items: [0, 1, 2].map((fade) => ({
    title: `${MOCK_NOTE} ${skill} example ${fade + 1}`,
    skill,
    case: "A woman in her twenties avoids public restrooms and washes for long periods after using one.",
    steps: [
      { label: "Name the trigger", text: "Public restroom surfaces." },
      { label: "Name the compulsion", text: "Long washing and avoiding restrooms." },
      { label: "Name the feared outcome", text: "Getting seriously ill and being responsible for making family ill." },
      { label: "Plan the test", text: "Use a public restroom and wash once, normally, then go on with the day." },
    ],
    fade,
    blanks: fade === 0 ? [] : fade === 1 ? [1, 3] : [1, 2, 3],
    takeaway: "Every step comes from the formulation.",
  })) });
}

function mockRubric(skill) {
  const anchors = (what) => ({
    1: `Doesn't ${what}, or works against it.`, 2: `Partly ${what}s.`, 3: `Adequately ${what}s for a trainee.`, 4: `Skillfully ${what}s.`,
  });
  return () => JSON.stringify({ items: [{
    title: `${MOCK_NOTE} ${SKILL_LABELS[skill]}`, skill,
    items: [
      { id: "rationale", label: "Gives a clear rationale", anchors: anchors("explain the rationale") },
      { id: "specific_questions", label: "Asks specific questions", anchors: anchors("ask specific question") },
      { id: "new_learning", label: "Keeps the focus on new learning", anchors: anchors("keep the focus on new learning without reassurance") },
      { id: "collaboration", label: "Works collaboratively", anchors: anchors("collaborate with the client") },
    ],
  }] });
}

function mockVignettes() {
  const v = (subtype, difficulty, severity, insight) => ({
    title: `${MOCK_NOTE} ${subtype} client`, subtype, difficulty, severity, insight,
    presenting: "An adult client describes doubts that take up hours a day and get in the way at work and at home.",
    profile: {
      obsessions: ["Worry that touching shared surfaces will make loved ones seriously ill"],
      overt_rituals: ["Washing hands for several minutes", "Wiping down the phone"],
      covert_rituals: ["Mentally reviewing what was touched"],
      reassurance_style: "Asks the therapist whether something is really safe, then asks again in a different way.",
      avoidance: ["Shared kitchens", "Door handles"],
      parent: "",
    },
    accommodation: "A partner does the grocery shopping and opens doors for them.",
  });
  return JSON.stringify({ items: [v("contamination", "seeks_reassurance", "moderate", "good"), v("harm", "resists", "severe", "fair"), v("just_right", "negotiates", "mild", "good")] });
}
