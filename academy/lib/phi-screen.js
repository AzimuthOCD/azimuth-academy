import { FIRST_NAMES } from "./data/first-names.js";

// Server-side identifier screen. HARD RULE 1: no PHI, ever.
//
// There is no Anthropic BAA for the Academy, so anything an intern types may
// reach the model. Every free-text field in the app tells the intern to use
// synthetic cases only. This is the backstop for when they forget: a
// submission that looks like it carries an identifier is refused, the intern
// is asked to rephrase, and the text is never stored or sent anywhere.
// phi_blocks records which rule fired and nothing else.
//
// It is a heuristic and will miss things. It is tuned to over-block, because a
// false positive costs the intern ten seconds of rewording and a false negative
// sends a client identifier to a vendor without a BAA. When a rule here and
// convenience disagree, the rule wins.
//
// screenText() is pure and has no imports beyond the name list, so
// scripts/phi-screen-test.mjs can drive it with no database or network.

// Full names that can legitimately appear in training answers: the deck's
// cited authors and the practice's own supervisors. Matched case-insensitively
// as whole phrases and removed before the name rule runs.
const ALLOWED_FULL_NAMES = [
  "victor meyer", "edna foa", "michelle craske", "alec pollard",
  "c. alec pollard", "sanjaya saxena", "brett deacon", "jonathan grayson",
  "david clark", "joseph wolpe", "pierre janet", "william goodman",
  "lukas snear", "ann varghese",
];

// Words that can follow a first name and are NOT a surname. Mostly clinical
// acronyms and instrument names an intern writes in capitals.
const NOT_SURNAMES = new Set([
  "i", "ocd", "erp", "cbt", "act", "ybocs", "y-bocs", "cy-bocs", "oci-r",
  "docs", "suds", "phq-9", "gad-7", "sri", "ssri", "bdd", "adhd", "ptsd",
  "fah", "rp", "iop", "php", "god", "the", "and", "or", "but", "if", "when",
  "then", "so", "is", "was", "has", "had", "said", "says",
]);

const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

const US_STATES = "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC";

const STREET_SUFFIX = "st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|ct|court|cir|circle|pkwy|parkway|hwy|highway|pl|place|ter|terrace|trl|trail";
const cap = (s) => s[0].toUpperCase() + s.slice(1);

// Each rule: an id for phi_blocks, a test, and the sentence the intern sees.
// The intern-facing text names the KIND of identifier and never echoes the
// matched text back, so the screen cannot become a way to display it.
const RULES = [
  {
    id: "email",
    test: (t) => /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(t),
    message: "It looks like an email address.",
  },
  {
    id: "phone",
    // 10 digit US numbers in the usual separators, with or without +1.
    test: (t) => /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/.test(t),
    message: "It looks like a phone number.",
  },
  {
    id: "ssn",
    test: (t) => /\b\d{3}-\d{2}-\d{4}\b/.test(t),
    message: "It looks like a Social Security number.",
  },
  {
    id: "dob_keyword",
    test: (t) => /\b(d\.?o\.?b\.?|date of birth|birth ?date|born (on|in))\b/i.test(t),
    message: "It mentions a date of birth.",
  },
  {
    id: "full_date",
    // Any day-level date. HIPAA treats every date more specific than a year as
    // an identifier, not just birthdays, so this covers session dates too.
    test: (t) =>
      /\b\d{1,2}[/.-]\d{1,2}[/.-](\d{2}|\d{4})\b/.test(t) ||
      /\b\d{4}-\d{1,2}-\d{1,2}\b/.test(t) ||
      new RegExp(`\\b(${MONTHS})\\.?\\s+\\d{1,2}(st|nd|rd|th)?,?\\s+\\d{2,4}\\b`, "i").test(t) ||
      new RegExp(`\\b\\d{1,2}(st|nd|rd|th)?\\s+(of\\s+)?(${MONTHS})\\.?,?\\s+\\d{2,4}\\b`, "i").test(t),
    message: "It contains a specific date.",
  },
  {
    id: "street_address",
    // Two shapes. A capitalized street name ("412 Oak Hollow Dr") with any
    // suffix, or an all-lowercase one with an abbreviated suffix only
    // ("412 oak st"). Spelled-out suffixes in lowercase are left alone because
    // "15 minutes on the road" and "3 times before the drive" are ordinary
    // exposure-plan sentences.
    test: (t) =>
      new RegExp(`\\b\\d{1,6}\\s+(?:[A-Z][A-Za-z0-9.'-]*\\s+){1,4}(?:${STREET_SUFFIX.split("|").map(cap).join("|")})\\b`).test(t) ||
      /\b\d{1,6}\s+(?:[a-z0-9.'-]+\s+){1,3}(?:st|ave|blvd|rd|ln|ct|pkwy|hwy|cir|trl)\b\.?(?=\s*(,|$|\n|apt|suite|unit))/i.test(t) ||
      /\b(p\.?\s?o\.?\s?box|apt\.?\s*#?\s*\d|suite\s+\d|unit\s+#?\d)/i.test(t),
    message: "It looks like a street address.",
  },
  {
    id: "zip_state",
    test: (t) => new RegExp(`\\b(${US_STATES})\\s+\\d{5}(-\\d{4})?\\b`).test(t),
    message: "It looks like a state and ZIP code.",
  },
  {
    id: "record_number",
    test: (t) =>
      /\b(mrn|medical record|record (no|number|#)|patient id|chart (no|number|#)|account (no|number|#)|member id|policy (no|number|#))\b/i.test(t) ||
      // A long bare digit run. Six or more digits has no place in a training
      // answer: SUDS is 0 to 10, Y-BOCS tops out at 40, percentages are short.
      /\b\d{6,}\b/.test(t),
    message: "It looks like a record or ID number.",
  },
  {
    id: "person_name",
    test: (t) => hasPersonName(t),
    message: "It looks like a person's name.",
  },
];

function stripAllowedNames(text) {
  let t = text;
  for (const n of ALLOWED_FULL_NAMES) {
    t = t.replace(new RegExp(`\\b${n.replace(/\./g, "\\.")}\\b`, "gi"), " ");
  }
  return t;
}

function hasPersonName(text) {
  const t = stripAllowedNames(text);

  // "a client named Sarah", "her name is Maria", "goes by Alex". A single
  // first name is enough here because the sentence is explicitly naming a
  // person. Any capitalized word counts, not just the list, since the intern
  // has told us it is a name.
  if (/\b(named|called|name is|name's|goes by)\s+[A-Z][a-z]+/.test(t)) return true;

  // First name from the list followed by a capitalized surname-shaped word.
  const tokens = t.split(/[^A-Za-z'-]+/).filter(Boolean);
  for (let i = 0; i < tokens.length - 1; i++) {
    const first = tokens[i];
    const next = tokens[i + 1];
    if (!FIRST_NAMES.has(first.toLowerCase())) continue;
    if (!/^[A-Z][a-z'-]+$/.test(next)) continue;
    if (NOT_SURNAMES.has(next.toLowerCase())) continue;
    return true;
  }
  return false;
}

/**
 * @param {string} text
 * @returns {{ ok: boolean, hits: { id: string, message: string }[] }}
 */
export function screenText(text) {
  if (typeof text !== "string" || !text.trim()) return { ok: true, hits: [] };
  const hits = RULES.filter((r) => r.test(text)).map(({ id, message }) => ({ id, message }));
  return { ok: hits.length === 0, hits };
}

/** Screen several fields at once; returns combined hits with no duplicates. */
export function screenFields(fields) {
  const seen = new Map();
  for (const v of Object.values(fields || {})) {
    for (const h of screenText(typeof v === "string" ? v : "").hits) seen.set(h.id, h);
  }
  const hits = [...seen.values()];
  return { ok: hits.length === 0, hits };
}

export { PHI_NOTICE } from "./copy.js";

export function rephraseMessage(hits) {
  return (
    "This wasn't saved. " +
    hits.map((h) => h.message).join(" ") +
    " Please rephrase using a synthetic case with no names, dates, places, or numbers that could identify anyone."
  );
}
