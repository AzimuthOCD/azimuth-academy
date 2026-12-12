// Slide ingestion. Turns the "ERP Clinician Training" deck into the
// curriculum JSON Lukas reviews: modules, one chunk per teaching slide,
// citations, BTTI flags, and the seed role each slide plays for item
// generation.
//
// Input is the deck's plain-text export (Google Slides: File > Download >
// Plain text), saved to academy/source/erp-clinician-training.txt. Plain text
// rather than PDF because Slides exports it with the structure intact (body,
// footer, page number, speaker notes, slide number) and it needs no PDF
// parser. The source/ folder is gitignored: the deck contains IOCDF BTTI
// material that must not be reproduced, so it never enters the repo.
//
// Usage:
//   node scripts/ingest-deck.mjs [path-to-export.txt]
// Writes:
//   content/curriculum/curriculum.json   for import, and for the guard suite
//   content/curriculum/REVIEW.md         the same, readable, for Lukas
//
// Deterministic: no model call, no network. Paraphrasing BTTI slides and
// drafting items is the generation step's job (PR 3), and everything it
// produces lands in the review queue as a draft.
//
// THE BTTI RULE. Slides Lukas tagged as BTTI-derived (decision 2026-12-08)
// are written WITHOUT their body text. The JSON carries the slide's title,
// citation and seed role, and `needs_paraphrase: true`. The generator reads
// the local export for those slides and drafts an original paraphrase with
// the citation kept.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { checkFraming } from "../lib/habituation-guard.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(here, "..");
const SRC = (process.argv[2] && process.argv[2].endsWith(".txt") ? process.argv[2] : null) || path.join(APP, "source", "erp-clinician-training.txt");
const OUT_DIR = path.join(APP, "content", "curriculum");

const DRIVE_FILE_ID = "1lbJorFW2rWPyL7-1D-j3PmgOz6mzwREq9bFM6kMtwdk";
const FOOTER = "Azimuth Behavioral Health · ERP Clinician Training";
const EXPECTED_SLIDES = 50;

// Decision 2026-12-08. Which slides are derived from IOCDF BTTI material, and
// whose. Slides 8, 19 and 45 cite Saxena on the slide itself; 31 quotes
// Pollard; the rest are the Pollard CBT framework.
const BTTI = {
  8: "saxena", 19: "saxena", 45: "saxena",
  20: "pollard", 21: "pollard", 22: "pollard", 23: "pollard",
  28: "pollard", 29: "pollard", 30: "pollard", 31: "pollard",
  36: "pollard", 37: "pollard", 38: "pollard", 39: "pollard",
};
const BTTI_CITATION = {
  pollard: "Adapted from Pollard, C. A. (2024). Cognitive behavioral therapy of OCD. IOCDF Behavior Therapy Training Institute.",
  saxena: "Adapted from Saxena, S. (2024). Pharmacotherapy of obsessive compulsive disorder. IOCDF Behavior Therapy Training Institute.",
};
const DECK_CITATION = (n) => `Azimuth Behavioral Health, ERP Clinician Training, slide ${n}.`;

// The seeds the spec names, by slide. The generator (PR 3) uses these to know
// which slides anchor which exercise types.
const SEEDS = {
  21: ["formulation_template"],
  22: ["core_fear_quality"],
  23: ["core_fear_categories"],
  25: ["hierarchy_example"],
  26: ["hierarchy_vignette_worked_example"],
  29: ["session_flow_rubric"],
  30: ["response_prevention_format", "write_rp_rules_exercise"],
  34: ["fidelity_rubric_items"],
  36: ["worked_case_contamination"],
  37: ["worked_case_harm_checking"],
  38: ["worked_case_scrupulosity"],
  39: ["worked_case_just_right"],
  40: ["faded_vignette_themes"],
  44: ["troubleshooting_scenarios"],
  49: ["cumulative_review_anchors"],
};

// A line on a slide that is a citation, not teaching content.
const CITE_LINE = /(IOCDF BTTI|BTTI 20\d\d|citing |et al\.|\(\d{4}\)\.|^Saxena,|^Pollard,|Pinto et al)/;

export function parse(text) {
  const blocks = text.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/);
  const slides = blocks.map((b) => {
    const lines = b.split("\n").map((l) => l.trim()).filter(Boolean);
    const number = Number(lines.pop());
    if (!Number.isInteger(number)) throw new Error(`block does not end in a slide number: ${lines[0]}`);
    const fi = lines.indexOf(FOOTER);
    const body = fi >= 0 ? lines.slice(0, fi) : lines;
    // After the footer: the printed page number, then speaker notes.
    const notes = fi >= 0 ? lines.slice(fi + 2) : [];
    return { number, body, notes };
  });
  if (slides.length !== EXPECTED_SLIDES) throw new Error(`expected ${EXPECTED_SLIDES} slides, parsed ${slides.length}`);
  slides.forEach((s, i) => {
    if (s.number !== i + 1) throw new Error(`slide numbering broke at position ${i + 1} (read ${s.number})`);
  });
  return slides;
}

export function classify(slides) {
  const modules = new Map();
  const extras = { title: null, overview: null, takeaways: null, references: null };
  let current = null;

  for (const s of slides) {
    const head = s.body[0] || "";
    let m;
    if ((m = head.match(/^PART (\d) · MODULE (\d+)$/))) {
      current = Number(m[2]);
      modules.set(current, {
        number: current,
        part: Number(m[1]),
        title: s.body[1],
        subtitle: s.body.slice(2).join(" "),
        section_slide: s.number,
        chunks: [],
      });
      continue;
    }
    if (s.number === 1) { extras.title = s; continue; }
    if (head === "OVERVIEW") { extras.overview = s; continue; }
    if (head === "SUMMARY") { extras.takeaways = s; continue; }
    if (head === "SOURCES") { extras.references = s; continue; }

    const mod = (m = head.match(/^MODULE (\d+) · (.+)$/)) ? Number(m[1]) : current;
    if (!modules.has(mod)) throw new Error(`slide ${s.number} belongs to unknown module ${mod}`);
    const label = m ? m[2] : head; // e.g. "THE ANXIETY CYCLE", or "THE CORE IDEA"
    const kind = /INTERACTIVE EXERCISE/.test(label) ? "exercise" : m ? "teaching" : "callout";
    const btti = BTTI[s.number] || null;

    // For a callout slide (no MODULE header) the first line is the label and
    // the second is the content headline.
    const title = s.body[1] || label;
    const content = s.body.slice(2);
    const citeLines = content.filter((l) => CITE_LINE.test(l));
    const teaching = content.filter((l) => !CITE_LINE.test(l));

    const chunk = {
      slide: s.number,
      label: titleCase(label),
      title,
      kind,
      seeds: SEEDS[s.number] || [],
      btti_derived: Boolean(btti),
      citation: btti ? BTTI_CITATION[btti] : DECK_CITATION(s.number),
      source_citations: citeLines,
      needs_paraphrase: Boolean(btti),
      // Body lines are the slide's own text, kept only for slides that are
      // Azimuth's own material. Table cells arrive one per line; the generator
      // reflows them into a chunk an intern reads.
      lines: btti ? null : teaching,
      speaker_notes: btti ? [] : s.notes,
      status: "draft",
    };
    modules.get(mod).chunks.push(chunk);
  }
  return { modules: [...modules.values()].sort((a, b) => a.number - b.number), extras };
}

function titleCase(s) {
  return s.toLowerCase().replace(/(^|\s)(\w)/g, (_, a, b) => a + b.toUpperCase()).replace(/\bErp\b/g, "ERP").replace(/\bOcd\b/g, "OCD").replace(/\bFah\b/g, "FAH").replace(/\bCbt\b/g, "CBT");
}

function takeaways(slide) {
  // Numbered pairs: "1", "Formulate first: ...".
  const out = [];
  const b = slide.body.slice(2);
  for (let i = 0; i < b.length - 1; i++) {
    if (/^\d+$/.test(b[i])) out.push({ n: Number(b[i]), text: b[i + 1], status: "draft" });
  }
  return out;
}

function main() {
  if (!fs.existsSync(SRC)) {
    console.error(`No deck export at ${SRC}.\nIn Google Slides: File > Download > Plain text (.txt), and save it there.`);
    process.exit(1);
  }
  const raw = fs.readFileSync(SRC, "utf8");
  const slides = parse(raw);
  const { modules, extras } = classify(slides);

  // Objectives are drafted separately (content/curriculum/objectives.json) so
  // re-running ingestion after a deck edit does not overwrite review work.
  const objectivesPath = path.join(OUT_DIR, "objectives.json");
  const objectives = fs.existsSync(objectivesPath) ? JSON.parse(fs.readFileSync(objectivesPath, "utf8")) : { modules: {} };
  for (const m of modules) m.objectives = objectives.modules[String(m.number)] || [];

  // Framing check over the WHOLE deck, BTTI slides included, so Lukas hears
  // about any slide that would trip the guard before an item is built on it.
  // Reported as slide numbers and rule ids only.
  const framing = [];
  for (const s of slides) {
    const r = checkFraming([...s.body, ...s.notes].join("\n"));
    if (!r.ok) framing.push({ slide: s.number, rules: [...new Set(r.hits.map((h) => h.id))] });
  }

  const curriculum = {
    source: {
      drive_file_id: DRIVE_FILE_ID,
      title: "ERP Clinician Training",
      slide_count: slides.length,
      export_sha256: crypto.createHash("sha256").update(raw).digest("hex"),
    },
    modules,
    takeaways: extras.takeaways ? takeaways(extras.takeaways) : [],
    references: extras.references ? extras.references.body.slice(2) : [],
    framing_flags: framing,
  };

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, "curriculum.json"), JSON.stringify(curriculum, null, 2) + "\n");
  fs.writeFileSync(path.join(OUT_DIR, "REVIEW.md"), renderReview(curriculum));

  const chunkCount = modules.reduce((n, m) => n + m.chunks.length, 0);
  const btti = modules.flatMap((m) => m.chunks).filter((c) => c.btti_derived).length;
  console.log(`ingested ${slides.length} slides: ${modules.length} modules, ${chunkCount} chunks (${btti} BTTI, body withheld), ${curriculum.takeaways.length} takeaways`);
  console.log(framing.length ? `framing guard flagged slides: ${framing.map((f) => `${f.slide} (${f.rules.join(", ")})`).join("; ")}` : "framing guard: no slide flagged");
}

function renderReview(c) {
  const out = [];
  out.push("# Curriculum review: ERP Clinician Training");
  out.push("");
  out.push("Generated by `scripts/ingest-deck.mjs` from the deck's plain-text export. Everything here is a **draft** until approved in the app's review queue.");
  out.push("");
  out.push("What to check:");
  out.push("");
  out.push("- Each module's objectives (drafted, not from the deck).");
  out.push("- That each slide is in the right module and has the right seed role.");
  out.push("- BTTI slides show no body text on purpose. Their paraphrases are drafted in the next step, with the citation kept.");
  out.push("");
  if (c.framing_flags.length) {
    out.push(`**Framing guard flags:** ${c.framing_flags.map((f) => `slide ${f.slide} (${f.rules.join(", ")})`).join("; ")}`);
  } else {
    out.push("**Framing guard:** no slide in the deck trips the inhibitory learning guard.");
  }
  out.push("");
  for (const m of c.modules) {
    out.push(`## Module ${m.number}: ${m.title}`);
    out.push("");
    out.push(`Part ${m.part}. ${m.subtitle}`);
    out.push("");
    out.push(m.objectives.length && m.objectives.every((o) => o.status === "approved") ? "**Objectives (approved by Lukas)**" : "**Objectives (draft)**");
    out.push("");
    if (m.objectives.length) m.objectives.forEach((o, i) => out.push(`${i + 1}. ${o.text}`));
    else out.push("_None drafted yet._");
    out.push("");
    out.push("| Slide | Chunk | Kind | Seeds | Source |");
    out.push("|---|---|---|---|---|");
    for (const ch of m.chunks) {
      const src = ch.btti_derived ? "BTTI, paraphrase pending" : "Azimuth deck";
      out.push(`| ${ch.slide} | ${ch.title.replace(/\|/g, "/")} | ${ch.kind} | ${ch.seeds.join(", ") || " "} | ${src} |`);
    }
    out.push("");
  }
  out.push("## Cumulative review anchors (key takeaways, slide 49)");
  out.push("");
  c.takeaways.forEach((t) => out.push(`${t.n}. ${t.text}`));
  out.push("");
  return out.join("\n");
}

// Run only when invoked directly, so scripts/ingest-test.mjs can import the
// parser without writing files.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
