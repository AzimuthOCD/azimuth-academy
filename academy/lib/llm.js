// Claude adapter. The single seam between the Academy and the model, same as
// Compass's lib/llm.js. Server only: nothing under app/ that runs in the
// browser may import this file, and scripts/client-import-test.mjs fails the
// build if a "use client" module does.
//
// No ANTHROPIC_API_KEY means a deterministic mock, so every flow runs offline
// and the pre-push gate never spends money.
//
// THE KEY IS THE ACADEMY'S OWN. It belongs to a separate Anthropic workspace
// from Compass so spend is tracked apart. Never reuse Compass's key here.

import { humanize, noDashes } from "./clean.js";
import { JOBS } from "./models.js";
import { screenText } from "./phi-screen.js";

export class PhiBlockedError extends Error {
  constructor(hits) {
    super(`PHI screen blocked a model call (rules: ${hits.map((h) => h.id).join(", ")})`);
    this.hits = hits;
  }
}

export class RefusalError extends Error {}

let announced = false;
function announce() {
  if (announced) return;
  announced = true;
  const live = Boolean(process.env.ANTHROPIC_API_KEY);
  const summary = Object.entries(JOBS).map(([k, j]) => `${k}=${j.model}/${j.effort}`).join(" ");
  console.log(`[llm] ${live ? "LIVE" : "MOCK (no ANTHROPIC_API_KEY)"} ${summary}`);
}

// Stable content goes first and carries cache_control: the curriculum and the
// vignette profile are identical across every turn of a rehearsal and every
// item graded against the same rubric, so they are worth caching. Anything that
// varies per request (the intern's answer, the transcript so far) comes after
// the last breakpoint, in messages. Changing a cached block by one byte
// invalidates it, so callers must build these strings deterministically: no
// timestamps, no unsorted object keys.
function systemBlocks(system) {
  if (!system) return undefined;
  if (typeof system === "string") return [{ type: "text", text: system }];
  return system.map((b) =>
    b.cache
      ? { type: "text", text: b.text, cache_control: { type: "ephemeral" } }
      : { type: "text", text: b.text }
  );
}

/**
 * @param {object} opts
 * @param {"roleplay"|"grade"|"short_grade"|"draft"} opts.job
 * @param {string|{text:string, cache?:boolean}[]} opts.system
 * @param {{role:"user"|"assistant", content:string}[]} [opts.messages]
 * @param {string} [opts.user] Shorthand for a single user turn.
 * @param {"text"|"json"} [opts.output] json skips markdown stripping.
 * @param {object} [opts.schema] JSON schema for structured output. Implies
 *   output "json". Every object in it needs additionalProperties: false and
 *   all its properties listed in required, or the API rejects it.
 * @param {(system:string, lastUser:string) => string} [opts.mock] Offline reply.
 */
export async function llm({ job, system, messages, user, output = "text", schema, mock }) {
  if (schema) output = "json";
  const cfg = JOBS[job];
  if (!cfg) throw new Error(`unknown llm job "${job}"`);
  announce();

  const turns = messages?.length ? messages : [{ role: "user", content: user ?? "" }];

  // DEFENSE IN DEPTH. Routes screen intern text before they store it, and a
  // blocked submission never reaches this function. This second check exists
  // because a route that forgets to screen should fail closed here rather than
  // send an identifier to a vendor with no BAA. Only user turns are screened:
  // assistant turns are the model's own synthetic client and system text is
  // ours.
  for (const t of turns) {
    if (t.role !== "user") continue;
    const r = screenText(typeof t.content === "string" ? t.content : "");
    if (!r.ok) throw new PhiBlockedError(r.hits);
  }

  let out;
  let model = cfg.model;
  let usage = null;
  if (process.env.ANTHROPIC_API_KEY) {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic();
    const isSonnet55 = cfg.model === "claude-sonnet-5-5";
    const params = {
      model: cfg.model,
      max_tokens: cfg.maxTokens,
      system: systemBlocks(system),
      messages: turns,
      // Adaptive thinking, depth set by effort. NOT {type:"disabled"}, which
      // Sonnet 5.5 rejects with a 400. See the comment block in lib/models.js
      // for why this differs from Compass.
      thinking: { type: "adaptive" },
      output_config: {
        effort: cfg.effort,
        // Structured output: the reply is constrained to the schema, so a
        // generator gets parseable items instead of prose to scrape. Callers
        // still validate (lib/content.js) because a schema can't express
        // everything, such as "answer points at one of the options".
        ...(schema ? { format: { type: "json_schema", schema } } : {}),
      },
    };
    let msg;
    if (isSonnet55) {
      // Roleplay covers harm, sexual and religious intrusive thoughts, which is
      // exactly the content a safety classifier can misread. Server-side
      // fallback re-runs a declined request on a suitable model inside the same
      // call, so an intern's rehearsal does not just stop. "default" routes by
      // refusal category, so there is no model list here to maintain.
      msg = await client.beta.messages.create({
        ...params,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
    } else {
      msg = await client.messages.create(params);
    }
    model = msg.model || cfg.model;
    usage = msg.usage || null;

    if (msg.stop_reason === "refusal") {
      // The whole fallback chain declined. Name the category and nothing else:
      // these errors are logged, and no content belongs in a log line.
      const cat = msg.stop_details?.category ?? "unspecified";
      throw new RefusalError(`model declined (${cat})`);
    }

    // Select text blocks by TYPE and join them. Compass shipped a bug that read
    // content[0].text, which broke the day the first block became a thinking
    // block. A reply with no text block throws rather than returning "", so a
    // caller can never store or show a blank grade.
    const textBlocks = (msg.content || []).filter((b) => b?.type === "text");
    if (!textBlocks.length) {
      const shape = (msg.content || []).map((b) => b?.type ?? "unknown").join(", ");
      throw new Error(`model returned no text block (stop: ${msg.stop_reason}; blocks: ${shape || "none"})`);
    }
    out = textBlocks.map((b) => b.text).join("").trim();
  } else {
    const flat = typeof system === "string" ? system : (system || []).map((b) => b.text).join("\n");
    out = mock ? mock(flat, turns[turns.length - 1]?.content ?? "") : defaultMock(job);
    model = "mock";
  }

  return { text: output === "json" ? noDashes(out) : humanize(out), model, usage };
}

function defaultMock(job) {
  switch (job) {
    case "roleplay":
      return "I know you said not to, but can you just tell me it's fine? I keep thinking I missed something.";
    case "grade":
    case "short_grade":
      return JSON.stringify({ score: 3, feedback: "Mock grade. No model was called." });
    default:
      return "Mock draft. No model was called.";
  }
}
