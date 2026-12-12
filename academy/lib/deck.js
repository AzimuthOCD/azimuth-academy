// The ERP Clinician Training deck's plain-text export: how to read it, and
// which slides are IOCDF BTTI material. Shared by scripts/ingest-deck.mjs
// (which builds the committed curriculum) and the server (which keeps BTTI
// slide text privately so the generator can paraphrase it). Pure: no
// filesystem, no database.

export const FOOTER = "Azimuth Behavioral Health · ERP Clinician Training";
export const EXPECTED_SLIDES = 50;

// Decision 2026-12-08. Which slides are derived from IOCDF BTTI material, and
// whose. Slides 8, 19 and 45 cite Saxena on the slide itself; 31 quotes
// Pollard; the rest are the Pollard CBT framework.
export const BTTI = {
  8: "saxena", 19: "saxena", 45: "saxena",
  20: "pollard", 21: "pollard", 22: "pollard", 23: "pollard",
  28: "pollard", 29: "pollard", 30: "pollard", 31: "pollard",
  36: "pollard", 37: "pollard", 38: "pollard", 39: "pollard",
};
export const BTTI_CITATION = {
  pollard: "Adapted from Pollard, C. A. (2024). Cognitive behavioral therapy of OCD. IOCDF Behavior Therapy Training Institute.",
  saxena: "Adapted from Saxena, S. (2024). Pharmacotherapy of obsessive compulsive disorder. IOCDF Behavior Therapy Training Institute.",
};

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
