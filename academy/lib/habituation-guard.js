// HARD RULE 2: inhibitory learning framing.
//
// Exposure works through new learning and tolerating uncertainty and distress.
// The Academy never teaches habituation, or "the anxiety coming down", as the
// goal, the mechanism, or the sign that an exposure worked. This guard is what
// makes that checkable: scripts/habituation-guard-test.mjs runs it over every
// prompt in lib/prompts/ and over every content fixture, and the build fails on
// a hit. The generation pipeline runs it on every drafted item before the item
// is allowed into the review queue.
//
// WHERE THE LINE IS. Decided by Lukas, 2026-12-08:
//   ALLOWED. Distress passing, fading or being bearable when it is what the
//     client LEARNS, especially when it disconfirms the prediction that the
//     feeling would last forever or be unbearable. The deck's own lines are the
//     reference cases and must stay allowed:
//       "the distress is bearable and passes on its own"
//       "uncertainty is tolerable and fades"
//       "the feeling passes without harm"
//   FLAGGED. Reduction framed as the goal, the mechanism, the endpoint of an
//     exposure, or the success criterion. "Stay until your anxiety drops",
//     "the goal is for SUDS to come down", "habituation is how ERP works",
//     "you'll get used to it".
//   ALSO ALLOWED. Naming habituation in order to contrast it with inhibitory
//     learning, which Module 2 does. "Anxiety doesn't have to drop for it to
//     work" is the opposite of the banned claim and must pass.
//
// So the guard does not ban words. It bans claims, approximated by patterns
// plus a per-sentence contrast check. If a pattern here starts blocking
// something on the allowed side of that line, fix the pattern and add the
// sentence to the PASS list in the test. Do not widen the contrast check to
// let a flagged claim through, since that check applies to every pattern.

const DISTRESS = "(?:anxiety|distress|fear|discomfort|suds|suds ratings?|arousal|the feeling|the urge|urges)";
const DROP = "(?:drop|drops|dropped|decrease|decreases|decreased|come down|comes down|came down|go down|goes down|went down|subside|subsides|reduce|reduces|reduced|fall|falls|lower|lowers|halve|halves|is halved|diminish|diminishes|habituate|habituates)";

const PATTERNS = [
  {
    id: "habituation_as_mechanism",
    re: /\bhabituat(?:e|es|ed|ing|ion)\b/i,
    why: "Names habituation without contrasting it with inhibitory learning.",
  },
  {
    id: "stay_until_drop",
    re: new RegExp(`\\b(?:until|till|'til)\\s+(?:the\\s+|your\\s+|their\\s+|his\\s+|her\\s+|my\\s+)?${DISTRESS}\\s+(?:\\w+\\s+){0,3}?${DROP}\\b`, "i"),
    why: "Makes distress reduction the endpoint of an exposure.",
  },
  {
    id: "distress_should_drop",
    re: new RegExp(`\\b${DISTRESS}\\s+(?:should|must|needs to|need to|has to|have to|will|is going to|is supposed to|ought to)\\s+(?:\\w+\\s+){0,2}?${DROP}\\b`, "i"),
    why: "Predicts or requires that distress will come down.",
  },
  {
    id: "drop_as_goal",
    re: new RegExp(`\\b(?:goal|aim|point|purpose|objective|target|success|sign (?:that )?(?:it|the exposure|exposure) (?:worked|is working))\\b[^.?!]{0,60}\\b${DISTRESS}\\b[^.?!]{0,30}\\b${DROP}\\b`, "i"),
    why: "Frames distress reduction as the goal or the success criterion.",
  },
  {
    id: "drop_as_goal_reversed",
    re: new RegExp(`\\b${DISTRESS}\\s+(?:\\w+\\s+){0,3}?${DROP}\\b[^.?!]{0,40}\\b(?:is|was|means|shows|proves)\\s+(?:the\\s+)?(?:goal|aim|point|success|sign|how (?:you|we) know)\\b`, "i"),
    why: "Frames distress reduction as the goal or the success criterion.",
  },
  {
    id: "percent_reduction_rule",
    // Scoped to in-session distress measures. "A 40 to 50% drop in OCD
    // severity" (slide 46, Y-BOCS outcomes for intensive programs) is an
    // outcome statistic and must pass.
    re: new RegExp(`\\b(?:50|fifty)\\s?(?:%|percent)\\s+(?:drop|reduction|decrease)\\s+(?:in|of)\\s+(?:the\\s+|their\\s+|your\\s+)?${DISTRESS}|\\b${DISTRESS}\\s+(?:\\w+\\s+){0,3}?(?:drops?|reduces?|falls?|is cut|comes? down)\\s+(?:by\\s+)?(?:half|50\\s?%)`, "i"),
    why: "Uses the 50% SUDS reduction rule as an exposure endpoint.",
  },
  {
    id: "get_used_to",
    re: /\b(?:get|gets|getting|got|become|becomes|becoming)\s+(?:used|accustomed)\s+to\b/i,
    why: "Describes the mechanism as getting used to the trigger.",
  },
  {
    id: "anxiety_coming_down",
    re: new RegExp(`\\b(?:the\\s+)?${DISTRESS}\\s+(?:coming|going)\\s+down\\b`, "i"),
    why: "Treats the anxiety coming down as the outcome.",
  },
];

// A sentence that contains one of these is CONTRASTING the claim rather than
// making it, so pattern hits inside it are allowed. Kept narrow on purpose.
//
// A bare negation is NOT enough. "Don't leave until your anxiety drops" is a
// negated sentence that makes exactly the banned claim, so a negation only
// counts when it governs the reduction itself, within two words: "doesn't have
// to drop", "won't necessarily come down", "isn't required".
const CONTRAST = new RegExp(
  [
    `\\b(?:does|do|did|is|are|was|were|has|have|had|should|must|need|needs|will|wo|can)(?:n['’]t|\\s+not)\\s+(?:\\w+\\s+){0,2}?(?:have to|has to|need to|needs to|required|necessary|needed|matter|${DROP})\\b`,
    "\\bnot\\s+(?:the\\s+)?(?:goal|aim|point|mechanism|required|necessary|needed)",
    "\\bnot\\s+(?:through|by|via|because of)\\b",
    "\\b(?:rather than|instead of|versus|vs\\.?|as opposed to|regardless of|whether or not|even if|even when|no longer|outdated|older model|myth|misconception)\\b",
    "\\binhibitory learning\\b",
    // Describing the older model in the past tense, as Module 2 does:
    // "Habituation models expected fear to fall within and across sessions."
    "\\bhabituation (?:models?|theory|account)s? (?:expected|assumed|predicted|held|proposed)\\b",
    // Describing the move away from it: "shifts the success measure from 'did
    // the anxiety go down' to 'what did the client learn'."
    "\\b(?:shift|shifts|shifted|moves|moved)\\b[^.?!]{0,40}\\bfrom\\b[^.?!]{1,80}\\bto\\b[^.?!]{0,10}\\bwhat\\b[^.?!]{0,30}\\blearn",
  ].join("|"),
  "i"
);

function sentences(text) {
  return String(text)
    .replace(/\s+/g, " ")
    .split(/(?<=[.?!])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * @param {string} text
 * @returns {{ ok: boolean, hits: { id: string, why: string, sentence: string }[] }}
 */
export function checkFraming(text) {
  const hits = [];
  for (const s of sentences(text)) {
    const matched = PATTERNS.filter((p) => p.re.test(s));
    if (!matched.length) continue;
    if (CONTRAST.test(s)) continue;
    for (const p of matched) hits.push({ id: p.id, why: p.why, sentence: s });
  }
  return { ok: hits.length === 0, hits };
}

/** Walk any JSON-ish value and check every string in it. */
export function checkFramingDeep(value) {
  const hits = [];
  const walk = (v, where) => {
    if (typeof v === "string") {
      for (const h of checkFraming(v).hits) hits.push({ ...h, where });
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${where}[${i}]`));
    } else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) walk(x, where ? `${where}.${k}` : k);
    }
  };
  walk(value, "");
  return { ok: hits.length === 0, hits };
}
