// Static checks over the source tree that no unit test can see.
//
// 1. FREE TEXT. Every <textarea> and every text <input> lives in
//    app/components/FreeText.js, which always renders the synthetic-case
//    notice. One anywhere else fails unless it carries data-phi-exempt with a
//    reason (a staff name on the admin page, for example).
// 2. NO EM DASHES. Hard rule 6 covers UI copy; this checks every file under
//    app/, lib/ and content/, comments included, because comments become copy.
// 3. SERVER CODE STAYS ON THE SERVER. No "use client" module may import
//    lib/llm, lib/db, lib/users, lib/session, lib/auth, lib/email or
//    lib/google. That is what keeps the Anthropic key and the database out of
//    the browser bundle.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { check, done } from "./_harness.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name);
  return e.isDirectory() ? walk(p) : /\.(m?js|jsx|css|json|md)$/.test(e.name) ? [p] : [];
});
// content/ is included because curriculum JSON and review files become copy.
const files = ["app", "lib", "content"].flatMap((d) => walk(path.join(root, d))).concat([path.join(root, "proxy.js")]);
const rel = (p) => path.relative(root, p);

const FREE_TEXT_HOME = path.join(root, "app", "components", "FreeText.js");
const NON_TEXT_INPUT = /type=["'](email|hidden|checkbox|radio|submit|button|number|range|date|file|password)["']/;

let fieldCount = 0;
for (const f of files) {
  const src = fs.readFileSync(f, "utf8");
  const lines = src.split("\n");

  // 2. dashes
  lines.forEach((line, i) => {
    check(`no em or en dash in ${rel(f)}:${i + 1}`, !/[—–]/.test(line), line.trim());
  });

  if (!f.endsWith(".js")) continue;

  // 1. free text
  if (f !== FREE_TEXT_HOME) {
    const tags = src.match(/<(textarea|input)\b[^>]*>/g) || [];
    for (const tag of tags) {
      const isTextInput = tag.startsWith("<textarea") || !NON_TEXT_INPUT.test(tag);
      if (!isTextInput) continue;
      fieldCount++;
      check(`free-text field outside FreeText in ${rel(f)} must be exempted with a reason`, /data-phi-exempt=["'][^"']{8,}["']/.test(tag), tag);
    }
  }

  // 3. client imports
  if (/^\s*["']use client["']/.test(src)) {
    const bad = (src.match(/from\s+["'][^"']*lib\/(llm|db|users|session|auth|email|google|phi-screen|models)(\.js)?["']/g) || []);
    check(`client module ${rel(f)} imports no server module`, bad.length === 0, bad.join(", "));
  }
}
check("FreeText.js renders the notice", /<SyntheticNotice\b/.test(fs.readFileSync(FREE_TEXT_HOME, "utf8")));
check("scan saw the exempted admin field", fieldCount >= 1);

done("source scan");
