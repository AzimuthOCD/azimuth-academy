// Migrations run on every boot, so a second boot must be a no-op, and the
// CHECK constraints that encode approved decisions must hold.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "../lib/db.js";
import { check, done } from "./_harness.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-schema-"));
const d = new DatabaseSync(path.join(dir, "s.sqlite"));
d.exec("PRAGMA foreign_keys = ON;");
migrate(d);
let second = true;
try { migrate(d); } catch { second = false; }
check("second boot is a no-op", second);
check("ten modules seeded once", d.prepare("SELECT COUNT(*) n FROM modules").get().n === 10);

const throws = (sql, ...args) => { try { d.prepare(sql).run(...args); return false; } catch { return true; } };
check("content status is constrained", throws("INSERT INTO content (type, payload_json, status) VALUES ('chunk','{}','live')"));
check("content type is constrained", throws("INSERT INTO content (type, payload_json) VALUES ('essay','{}')"));
check("new content defaults to draft", (() => {
  const id = d.prepare("INSERT INTO content (type, payload_json) VALUES ('retrieval_q','{}')").run().lastInsertRowid;
  return d.prepare("SELECT status FROM content WHERE id = ?").get(id).status === "draft";
})());
check("role is constrained", throws("INSERT INTO user_roles (user_id, role) VALUES (1,'superuser')"));
check("signoff kind is constrained", throws("INSERT INTO signoffs (intern_id, kind, signer_id, signer_role) VALUES (1,'whatever',1,'admin')"));

const tables = d.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => t.name);
for (const t of ["users","user_roles","invites","login_tokens","interns","intern_site_supervisors","curriculum_sources","modules","content","module_progress","attempts","fsrs_cards","review_logs","rehearsals","rehearsal_turns","rehearsal_scores","beliefs_responses","signoffs","phi_blocks","audit_log"]) {
  check(`table ${t} exists`, tables.includes(t));
}
// phi_blocks must never grow a column that could hold the blocked text.
const cols = d.prepare("PRAGMA table_info(phi_blocks)").all().map((c) => c.name);
check("phi_blocks has no text column", !cols.some((c) => /text|body|content|response|input/.test(c)), cols.join(","));

d.close();
fs.rmSync(dir, { recursive: true, force: true });
done("schema");
