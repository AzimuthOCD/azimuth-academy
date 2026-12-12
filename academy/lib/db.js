import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import fs from "node:fs";

// Same storage shape as Compass and for the same reasons: node:sqlite needs no
// native build, and a single file on a Railway volume is enough for a training
// cohort. DB_PATH points at the volume in production (/data/academy.sqlite).
//
// THIS IS NOT COMPASS'S DATABASE AND MUST NEVER BE POINTED AT IT. The Academy
// holds synthetic training data only. Sharing a file would put intern practice
// text next to patient-facing records and break the separation the practice
// asked for.
//
// Migrations are additive statements that run on every boot. There is no down
// migration. A new column is an ALTER TABLE wrapped in addColumn() so a second
// boot does not fail. Nothing here hard-deletes: approved content is retired or
// superseded, signoffs are revoked, users are disabled.
let db;

export function getDb() {
  if (db) return db;
  const dbPath = process.env.DB_PATH || path.join(process.cwd(), "academy-dev.sqlite");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  migrate(db);
  return db;
}

// Exported so the schema test can run the migration against a throwaway file
// twice and prove a second boot is a no-op.
export function migrate(d) {
  d.exec(`
    -- People and access ---------------------------------------------------

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,          -- stored lowercased
      display_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'invited'
        CHECK (status IN ('invited','active','disabled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_login_at TEXT
    );

    -- A join table rather than a column because one person can hold several
    -- roles: the practice owner is admin and site supervisor at once.
    CREATE TABLE IF NOT EXISTS user_roles (
      user_id INTEGER NOT NULL REFERENCES users(id),
      role TEXT NOT NULL
        CHECK (role IN ('intern','program_supervisor','site_supervisor','admin')),
      granted_by INTEGER REFERENCES users(id),
      granted_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, role)
    );

    -- Outside accounts (program supervisors, external interns) can only sign
    -- in through an invite. The token is stored hashed, never in the clear.
    CREATE TABLE IF NOT EXISTS invites (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL,
      role TEXT NOT NULL
        CHECK (role IN ('intern','program_supervisor','site_supervisor','admin')),
      user_id INTEGER NOT NULL REFERENCES users(id),
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      revoked_at TEXT
    );

    -- Magic links. Single use, short lived, hashed at rest.
    CREATE TABLE IF NOT EXISTS login_tokens (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS interns (
      user_id INTEGER PRIMARY KEY REFERENCES users(id),
      program_name TEXT NOT NULL DEFAULT '',
      start_date TEXT,                     -- YYYY-MM-DD, drives the week count
      program_supervisor_id INTEGER REFERENCES users(id),
      require_azimuth_cosign INTEGER NOT NULL DEFAULT 1,
      schedule_json TEXT NOT NULL DEFAULT '{}',  -- overrides of the default plan
      status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active','paused','completed','withdrawn'))
    );

    -- Either assigned site supervisor may co-sign.
    CREATE TABLE IF NOT EXISTS intern_site_supervisors (
      intern_id INTEGER NOT NULL REFERENCES users(id),
      supervisor_id INTEGER NOT NULL REFERENCES users(id),
      assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (intern_id, supervisor_id)
    );

    -- Curriculum and content ----------------------------------------------

    CREATE TABLE IF NOT EXISTS curriculum_sources (
      id INTEGER PRIMARY KEY,
      drive_file_id TEXT NOT NULL,
      drive_revision TEXT,
      ingested_at TEXT NOT NULL DEFAULT (datetime('now')),
      raw_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS modules (
      id INTEGER PRIMARY KEY,
      number INTEGER NOT NULL UNIQUE CHECK (number BETWEEN 1 AND 10),
      part INTEGER NOT NULL CHECK (part BETWEEN 1 AND 3),
      title TEXT NOT NULL,
      objectives_json TEXT NOT NULL DEFAULT '[]'
    );

    -- ONE TABLE FOR EVERYTHING THAT NEEDS APPROVAL. Chunks, questions, worked
    -- examples, vignettes, rubrics and attitudes items all wait in the same
    -- review queue and go through the same approve/reject/audit path, so that
    -- path is written once. Type-specific fields live in payload_json and are
    -- validated in lib/content.js, not by the database.
    --
    -- Approved rows are never edited in place. An edit inserts a new row with
    -- supersedes_id pointing at the old one, so every attempt and transcript
    -- still references exactly what the intern saw.
    CREATE TABLE IF NOT EXISTS content (
      id INTEGER PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN (
        'chunk','retrieval_q','pretest_q','checkpoint_q','explain_why',
        'scenario_q','worked_example','vignette','rubric','attitudes_item'
      )),
      module_id INTEGER REFERENCES modules(id),
      chunk_id INTEGER REFERENCES content(id),
      ord INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft','approved','rejected','retired')),
      version INTEGER NOT NULL DEFAULT 1,
      supersedes_id INTEGER REFERENCES content(id),
      slide_refs TEXT NOT NULL DEFAULT '',
      citation TEXT NOT NULL DEFAULT '',
      btti_derived INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL,
      generated_by TEXT NOT NULL DEFAULT '',   -- model id + prompt hash, or 'human'
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at TEXT,
      review_note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS content_queue ON content(status, type, module_id);

    -- Learning ------------------------------------------------------------

    CREATE TABLE IF NOT EXISTS module_progress (
      intern_id INTEGER NOT NULL REFERENCES users(id),
      module_id INTEGER NOT NULL REFERENCES modules(id),
      state TEXT NOT NULL DEFAULT 'locked'
        CHECK (state IN ('locked','open','pretest_done','content_done','passed')),
      checkpoint_best REAL,
      rehearsal_best REAL,
      unlocked_at TEXT,
      passed_at TEXT,
      PRIMARY KEY (intern_id, module_id)
    );

    CREATE TABLE IF NOT EXISTS attempts (
      id INTEGER PRIMARY KEY,
      intern_id INTEGER NOT NULL REFERENCES users(id),
      content_id INTEGER NOT NULL REFERENCES content(id),
      context TEXT NOT NULL
        CHECK (context IN ('pretest','chunk','checkpoint','review','capstone','worked_example')),
      response TEXT NOT NULL,              -- already through the PHI screen
      correct INTEGER,
      score REAL,
      feedback_json TEXT NOT NULL DEFAULT '{}',
      grader_model TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS attempts_by_intern ON attempts(intern_id, created_at);

    -- ts-fsrs Card shape, one row per intern per reviewable item.
    CREATE TABLE IF NOT EXISTS fsrs_cards (
      intern_id INTEGER NOT NULL REFERENCES users(id),
      content_id INTEGER NOT NULL REFERENCES content(id),
      due TEXT NOT NULL,
      stability REAL NOT NULL,
      difficulty REAL NOT NULL,
      elapsed_days REAL NOT NULL,
      scheduled_days REAL NOT NULL,
      learning_steps INTEGER NOT NULL DEFAULT 0,
      reps INTEGER NOT NULL,
      lapses INTEGER NOT NULL,
      state INTEGER NOT NULL,
      last_review TEXT,
      PRIMARY KEY (intern_id, content_id)
    );
    CREATE INDEX IF NOT EXISTS fsrs_due ON fsrs_cards(intern_id, due);

    -- ts-fsrs ReviewLog shape. Kept so retention can be measured and the
    -- scheduler parameters re-fit later.
    CREATE TABLE IF NOT EXISTS review_logs (
      id INTEGER PRIMARY KEY,
      intern_id INTEGER NOT NULL REFERENCES users(id),
      content_id INTEGER NOT NULL REFERENCES content(id),
      rating INTEGER NOT NULL,
      state INTEGER NOT NULL,
      due TEXT NOT NULL,
      stability REAL NOT NULL,
      difficulty REAL NOT NULL,
      elapsed_days REAL NOT NULL,
      last_elapsed_days REAL NOT NULL,
      scheduled_days REAL NOT NULL,
      learning_steps INTEGER NOT NULL DEFAULT 0,
      reviewed_at TEXT NOT NULL
    );

    -- Rehearsal -----------------------------------------------------------

    CREATE TABLE IF NOT EXISTS rehearsals (
      id INTEGER PRIMARY KEY,
      intern_id INTEGER NOT NULL REFERENCES users(id),
      vignette_id INTEGER NOT NULL REFERENCES content(id),
      skill TEXT NOT NULL,
      week INTEGER,
      status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active','paused','ended','graded')),
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at TEXT
    );

    -- Week 11 capstone: one synthetic client carried from assessment to
    -- relapse prevention. Its sessions are ordinary rehearsals with
    -- capstone_id set; the written formulation lives here. formulation_json
    -- keeps every version the intern submitted, newest last.
    CREATE TABLE IF NOT EXISTS capstones (
      id INTEGER PRIMARY KEY,
      intern_id INTEGER NOT NULL REFERENCES users(id),
      vignette_id INTEGER NOT NULL REFERENCES content(id),
      status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active','passed','abandoned')),
      formulation_json TEXT,
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      passed_at TEXT
    );

    -- Maintenance after final signoff: the review sets at about 1, 2 and 3
    -- months. Items are fixed when the set is opened, so a reload shows the
    -- same questions. Tied to the signoff that started the clock; a revoked
    -- and re-given signoff starts a new cycle and keeps the old rows.
    CREATE TABLE IF NOT EXISTS maintenance_reviews (
      id INTEGER PRIMARY KEY,
      intern_id INTEGER NOT NULL REFERENCES users(id),
      signoff_id INTEGER NOT NULL REFERENCES signoffs(id),
      set_number INTEGER NOT NULL,
      items_json TEXT NOT NULL,
      answers_json TEXT,
      score REAL,
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT,
      UNIQUE (signoff_id, set_number)
    );

    CREATE TABLE IF NOT EXISTS rehearsal_turns (
      id INTEGER PRIMARY KEY,
      rehearsal_id INTEGER NOT NULL REFERENCES rehearsals(id),
      role TEXT NOT NULL CHECK (role IN ('intern','client','system')),
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS rehearsal_scores (
      id INTEGER PRIMARY KEY,
      rehearsal_id INTEGER NOT NULL REFERENCES rehearsals(id),
      rubric_id INTEGER NOT NULL REFERENCES content(id),
      scores_json TEXT NOT NULL,
      strengths_json TEXT NOT NULL,        -- two quoted strengths
      misses_json TEXT NOT NULL,           -- two quoted misses
      try_next TEXT NOT NULL,
      passed INTEGER NOT NULL,
      grader_model TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Supervision and audit -----------------------------------------------

    CREATE TABLE IF NOT EXISTS beliefs_responses (
      id INTEGER PRIMARY KEY,
      intern_id INTEGER NOT NULL REFERENCES users(id),
      instrument TEXT NOT NULL CHECK (instrument IN ('tbes','azimuth_attitudes')),
      timepoint TEXT NOT NULL CHECK (timepoint IN ('baseline','week4','completion')),
      answers_json TEXT NOT NULL,
      total REAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS signoffs (
      id INTEGER PRIMARY KEY,
      intern_id INTEGER NOT NULL REFERENCES users(id),
      kind TEXT NOT NULL
        CHECK (kind IN ('colead_clearance','final_competency','azimuth_cosign')),
      signer_id INTEGER NOT NULL REFERENCES users(id),
      signer_role TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      revoked_at TEXT,
      revoked_by INTEGER REFERENCES users(id),
      revoke_reason TEXT
    );

    -- A blocked submission is never stored. This table records only which
    -- rules fired, so the screen can be tuned without keeping the text that
    -- tripped it.
    CREATE TABLE IF NOT EXISTS phi_blocks (
      id INTEGER PRIMARY KEY,
      user_id INTEGER REFERENCES users(id),
      surface TEXT NOT NULL,
      rules_hit_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY,
      actor TEXT NOT NULL,                 -- 'user:<id>' or 'system'
      action TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  d.exec(`
    -- Generation runs (PR 4b). One row per "draft content for module N"
    -- request. The run happens in the server process after the request
    -- returns; this row is how the review page shows progress. A run that was
    -- still going when the server stopped is marked interrupted at the next
    -- boot (lib/generate.js), never left looking alive.
    CREATE TABLE IF NOT EXISTS generation_jobs (
      id INTEGER PRIMARY KEY,
      module_id INTEGER NOT NULL REFERENCES modules(id),
      tasks_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued','running','done','failed','interrupted')),
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      started_at TEXT,
      finished_at TEXT,
      log_json TEXT NOT NULL DEFAULT '[]',     -- per task: made, dropped, why (rule ids)
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      error TEXT NOT NULL DEFAULT ''
    );

    -- BTTI slide text, kept server side ONLY so the generator can write an
    -- original paraphrase of it. Never rendered anywhere in the app, never
    -- sent to a browser, never copied into content. Uploaded by a site
    -- supervisor from the deck's Drive text export. Only the 15 BTTI slides
    -- are kept; everything else is already in the committed curriculum.
    CREATE TABLE IF NOT EXISTS source_slides (
      slide INTEGER PRIMARY KEY,
      text TEXT NOT NULL,
      export_sha256 TEXT NOT NULL,
      uploaded_by INTEGER REFERENCES users(id),
      uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  addColumn(d, "curriculum_sources", "export_sha256", "TEXT");
  addColumn(d, "rehearsals", "capstone_id", "INTEGER REFERENCES capstones(id)");
  seedModules(d);
}

// Additive, idempotent column add. SQLite has no ADD COLUMN IF NOT EXISTS, so
// check first; a second boot is then a no-op rather than an error.
function addColumn(d, table, column, type) {
  const cols = d.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) d.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

// Structure only: numbers, parts and titles straight from the deck's overview
// slide. Objectives arrive with the ingestion script and go through review.
const MODULES = [
  [1, 1, "Introduction to ERP"],
  [2, 1, "The psychology of anxiety and OCD"],
  [3, 1, "Assessment and case conceptualization"],
  [4, 2, "The fear and avoidance hierarchy"],
  [5, 2, "Conducting an ERP session"],
  [6, 2, "The clinician's role during ERP"],
  [7, 3, "Specialized OCD presentations"],
  [8, 3, "ERP beyond OCD"],
  [9, 3, "Troubleshooting and medication"],
  [10, 3, "Progress and relapse prevention"],
];

function seedModules(d) {
  const ins = d.prepare("INSERT OR IGNORE INTO modules (number, part, title) VALUES (?,?,?)");
  for (const [n, p, t] of MODULES) ins.run(n, p, t);
}

export function audit(actor, action, detail) {
  getDb()
    .prepare("INSERT INTO audit_log (actor, action, detail) VALUES (?,?,?)")
    .run(actor, action, JSON.stringify(detail ?? {}));
}

// A blocked submission (hard rule 1). Records who, where and which rule ids
// fired. The text itself is never passed in, so it can't end up stored.
export function recordPhiBlock(userId, surface, ruleIds) {
  getDb()
    .prepare("INSERT INTO phi_blocks (user_id, surface, rules_hit_json) VALUES (?,?,?)")
    .run(userId ?? null, surface, JSON.stringify([...new Set(ruleIds)]));
}
