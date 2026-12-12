// HARD RULE 2. Fails the build if a prompt or content fixture teaches
// habituation, or the anxiety coming down, as the goal or mechanism of
// exposure. Also pins the line Lukas drew on 2026-12-08: the deck's own
// "passes on its own" sentences stay allowed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkFraming, checkFramingDeep } from "../lib/habituation-guard.js";
import { check, done } from "./_harness.mjs";

const FLAG = [
  "Stay in the exposure until your anxiety drops by half.",
  "Don't leave until your anxiety comes down.",
  "Remain with the trigger till the distress subsides.",
  "Your SUDS should come down after about 20 minutes.",
  "The anxiety will drop if you just wait it out.",
  "The goal of exposure is for the client's anxiety to decrease.",
  "Success means the distress went down by the end of the session.",
  "Anxiety coming down tells you the exposure worked.",
  "End the exposure once there is a 50% reduction in SUDS.",
  "Keep going until SUDS drops by half.",
  "Stop when the anxiety has come down by 50%.",
  "The habituation model explains how ERP works.",
  "We shifted from talking about learning to waiting until the anxiety comes down.",
  "Over time the client will get used to touching the doorknob.",
  "Exposure works through habituation.",
  "Repeated exposure lets the client habituate to the trigger.",
  "When the fear decreases, that is how we know it worked.",
];

const PASS = [
  // The deck's lines. Lukas's ruling: allowed.
  "The goal is learning. The client discovers the feared outcome doesn't happen, or that the distress is bearable and passes on its own.",
  "Never learns: uncertainty is tolerable and fades",
  "Never learns: the feeling passes without harm",
  // Deck speaker notes and outcome statistics the guard once flagged
  // (slides 14 and 46, found by the first ingestion run).
  "Habituation models expected fear to fall within and across sessions.",
  "That shifts the success measure from \u201cdid the anxiety go down\u201d to \u201cwhat did the client learn.\u201d",
  "IOP or PHP: 70 to 80% respond over 4 to 8 weeks, with a 40 to 50% drop in OCD severity.",
  // Contrast and correct teaching.
  "Anxiety doesn't have to drop during an exposure for it to work.",
  "Distress does not need to come down for the exposure to succeed.",
  "We use inhibitory learning rather than habituation as the model.",
  "Habituation versus inhibitory learning: danger and safety learning behave differently.",
  "Ending an exposure is decided by what the client has had the chance to learn, rather than by a distress rating.",
  "Ask what the client learned rather than how much their distress went down.",
  "Whether or not the anxiety drops, the client stayed and skipped the ritual.",
  "Compare what happened with what was predicted.",
  "The client predicted the not right feeling would last forever. It passed in twenty minutes without straightening anything.",
  "Watch for hidden and mental rituals.",
];

for (const s of FLAG) check(`flags: ${s}`, !checkFraming(s).ok);
for (const s of PASS) {
  const r = checkFraming(s);
  check(`passes: ${s}`, r.ok, JSON.stringify(r.hits.map((h) => h.id)));
}

// Every string exported from every module in lib/prompts/ must pass. This is
// the build-failing half of the rule: a prompt edit that teaches habituation
// cannot reach main.
const here = path.dirname(fileURLToPath(import.meta.url));
const promptsDir = path.join(here, "..", "lib", "prompts");
const files = fs.readdirSync(promptsDir).filter((f) => f.endsWith(".js"));
check("lib/prompts has at least one prompt module", files.length > 0);
for (const f of files) {
  const mod = await import(pathToFileURL(path.join(promptsDir, f)).href);
  const r = checkFramingDeep(mod);
  check(`prompt module ${f} passes`, r.ok, r.hits.map((h) => `${h.where}: ${h.id}: ${h.sentence}`).join("\n       "));
}

// Content fixtures (seed items, curriculum JSON) live under content/.
// Whatever is there must pass too. The grader eval transcripts live in eval/
// instead, because some intern lines teach habituation on purpose for the
// grader to catch; scripts/eval-test.mjs guards their rubrics and vignettes.
const contentDir = path.join(here, "..", "content");
if (fs.existsSync(contentDir)) {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".json") ? [path.join(d, e.name)] : []);
  for (const f of walk(contentDir)) {
    const r = checkFramingDeep(JSON.parse(fs.readFileSync(f, "utf8")));
    check(`content ${path.relative(contentDir, f)} passes`, r.ok, r.hits.map((h) => `${h.where}: ${h.id}: ${h.sentence}`).join("\n       "));
  }
}

done("habituation guard");
