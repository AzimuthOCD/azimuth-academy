// Which model runs which job.
//
// Roleplay, rehearsal grading and content drafting run on Sonnet 5.5, as
// specified. Short-answer grading is meant to move to Haiku 5.5 "if quality
// holds in evals", so it STARTS on Sonnet and moves only when the eval suite
// (scripts/eval-grader.mjs, PR 5) shows Haiku lands within one point of
// Lukas's scores on at least 80% of cases. Defaulting to Haiku before that run
// would be shipping an unmeasured grader to interns.
//
// Model ids are written exactly as the API publishes them. No date suffixes.
// Each can be overridden by env for an A/B, never silently: the resolved value
// is logged once at boot by lib/llm.js.

export const ROLEPLAY_MODEL = process.env.ROLEPLAY_MODEL || "claude-sonnet-5-5";
export const GRADER_MODEL = process.env.GRADER_MODEL || "claude-sonnet-5-5";
export const DRAFT_MODEL = process.env.DRAFT_MODEL || "claude-sonnet-5-5";
export const SHORT_ANSWER_MODEL = process.env.SHORT_ANSWER_MODEL || "claude-sonnet-5-5";

// Thinking and length per job. Compass learned the hard way (models.js and
// llm.js there, 2026-08-17) that max_tokens caps thinking and text TOGETHER,
// so a small budget on a thinking model can come back with no text at all.
// Compass fixed that with thinking {type:"disabled"}. THAT FIX DOES NOT CARRY
// OVER: Sonnet 5.5 rejects {type:"disabled"} with a 400. Here thinking stays
// adaptive and depth is controlled with effort, and every budget is large
// enough that thinking cannot starve the reply. lib/llm.js still throws on a
// reply with no text block, so if that assumption ever fails it fails loudly.
export const JOBS = {
  // The simulated client. Fast, in character, short turns.
  roleplay: { model: ROLEPLAY_MODEL, effort: "low", maxTokens: 4000 },
  // Fidelity rubric scoring of a whole transcript. Judgment matters most here.
  grade: { model: GRADER_MODEL, effort: "medium", maxTokens: 12000 },
  // "Explain why" answers against a rubric.
  short_grade: { model: SHORT_ANSWER_MODEL, effort: "low", maxTokens: 6000 },
  // Item, worked example and vignette drafting for the review queue.
  draft: { model: DRAFT_MODEL, effort: "medium", maxTokens: 16000 },
};
