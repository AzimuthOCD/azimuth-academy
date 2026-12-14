# Azimuth ERP Academy

Training app that takes interns and practicum students through Azimuth
Behavioral Health's ERP curriculum to competency before they carry ERP cases.
Practice: Azimuth Behavioral Health, Lukas Snear Counseling, PLLC.

This is a SEPARATE app from Azimuth Compass, with its own repo, Railway
service, database and Anthropic workspace. Do not add training features to
Compass, do not read or write Compass's database, and do not reuse Compass's
API key.

## Layout

Next.js 16 App Router, plain JavaScript, same conventions as Compass. The app
lives in `academy/`, not at the repo root.

```
academy/
  proxy.js               Request gate (Next 16's renamed middleware, Node
                         runtime). Uses lib/session.js directly.
  lib/
    db.js                SQLite schema, additive migrations, audit(),
                         recordPhiBlock()
    content.js           Review queue: payload shapes per type, approve,
                         reject, edit, retire. Interns read approvedContent()
                         and nothing else.
    curriculum.js        Loads content/curriculum/curriculum.json as drafts.
                         Runs at boot from instrumentation.js, as does the
                         attitudes item import.
    generate.js          Drafting jobs: chunk text, questions, worked
                         examples, scenarios. One job at a time, in process.
                         Everything it writes is a draft.
    drafts.js            Loads content/drafts/module-NN.json at boot: review
                         queue content written in the repo, through the same
                         checks as a drafting job. Drafts only, idempotent,
                         and a rejected draft stays rejected.
    deck.js              Deck export parser and the BTTI slide map, shared
                         by scripts/ingest-deck.mjs and sources.js
    sources.js           Stores the BTTI slides' text from an uploaded export,
                         server side only, so paraphrases can be checked
    overlap.js           Copy check: 8+ shared words with a BTTI slide drops
                         the item
    learn.js             Learner flow: module gating, pretest, chunks,
                         checkpoint, FSRS daily review. Teaching numbers
                         (pass mark, retake wait, daily cap) live at its top.
    grade.js             Claude feedback on explain why answers and faded
                         worked example steps. Live, so it can't be
                         pre-approved: feedback that trips the framing guard
                         is dropped and audited.
    skills.js            Rehearsal skills and which module practices which
    rehearsal.js         Simulated client sessions, /pause, grading against
                         the approved rubric, pass rule, module pass
    eval.js              Grader eval: loads eval/, agreement rule and target
    supervision.js       Supervisor dashboard, who sees whom, signoffs and
                         revocations, intern assignment. Read only on
                         learner state. Gating numbers live at its top.
    when.js              Dates for supervisors, pinned to Central
    capstone.js          Week 11 capstone: one case through five stages,
                         stage order, the formulation, when it's passed.
                         Its sessions are rehearsals with capstone_id set.
    maintenance.js       After final signoff: review sets at 30, 60 and 90
                         days, a monthly rehearsal (week 12) rotating skills
                         on the least rehearsed subtype. Flags, never gates.
    attitudes.js         The original attitudes check standing in for the
                         TBES: loads content/attitudes/ as drafts, timing,
                         scoring, what it holds back
    session.js           Signed cookie. The ONLY verifier; proxy.js imports it.
    users.js             Sign-in rules, invites, magic links. No next/* imports.
    auth.js              currentUser(), requireRole() for routes and pages
    phi-screen.js        Server-side identifier screen (hard rule 1)
    habituation-guard.js Inhibitory learning framing check (hard rule 2)
    llm.js               Claude adapter. Mock without ANTHROPIC_API_KEY.
    models.js            Model and effort per job, with the reasoning
    prompts/             Model prompts. Every export is checked by the guard.
    copy.js              Interface copy shared by server and client
    clean.js             No markdown, no em dashes in model output
    email.js, google.js  Resend and Google OAuth
  app/
    components/FreeText.js   The only place a free-text field is rendered
    review/              Review queue (site supervisors only); review/eval
                         is blind scoring of the grader eval transcripts
    supervise/           Supervisor dashboard (program and site supervisors,
                         admin); a program supervisor sees only their interns
    learn/, daily/,      Intern pages. Answer keys and hidden vignette
    rehearse/            profiles never reach the browser early.
    login, admin, api/auth/*, api/admin/*, api/review/*, api/learn/*, api/rehearse/*,
                         api/supervise/*,
                         api/health
  eval/                  Grader eval set: rubrics, 20 transcripts, scores.
                         Outside content/ because some intern lines are bad
                         practice on purpose.
  scripts/               Plain node suites, no test runner. `npm test` runs all.
                         eval-grader.mjs is the paid grader eval, run by hand.
```

Database: SQLite (`node:sqlite`) on the service's own Railway volume.
Migrations in `lib/db.js` run on every boot and are additive only. Nothing is
hard-deleted: content is retired or superseded, signoffs are revoked, users are
disabled.

## Hard rules

These come from the spec. Breaking one is a clinical, legal or trust problem,
so if a change seems to need it, stop and ask Lukas.

1. **No PHI, ever.** There is no Anthropic BAA. Every case is synthetic. Every
   free-text field renders through `FreeText`, which shows the notice from
   `lib/copy.js`. Every route that accepts intern text calls `screenText()` /
   `screenFields()` before storing or sending it, and refuses with
   `rephraseMessage()`. `lib/llm.js` screens again and throws, so a route that
   forgets fails closed. A blocked submission is never stored; `phi_blocks`
   records the rule ids only.
2. **Inhibitory learning framing.** Never teach habituation or the anxiety
   coming down as the goal or mechanism. `scripts/habituation-guard-test.mjs`
   checks every prompt in `lib/prompts/` and every JSON file under `content/`.
   The line Lukas drew (2026-12-08) is documented at the top of
   `lib/habituation-guard.js`. Generated items must pass the guard before they
   enter the review queue.
3. **Lukas approves all content.** Everything generated lands in `content` as
   `draft`. Interns only ever see `approved` rows. Approved rows are never
   edited in place; an edit is a new row with `supersedes_id`, and approving
   it retires the old one. Only site supervisors review (`/review`, gated in
   proxy.js and again by requireRole). Approval needs a complete payload and a
   clean guard and identifier screen; see `lib/content.js`.
4. **The app supports supervision; it isn't supervision.** Final competency
   signoff is the program supervisor's action. Azimuth co-sign is required per
   intern by default.
5. **Brand.** Navy #092039, deep navy #04132A, teal #567E81 (hover #3F6669),
   slate #859AA2, light gray #D6DCDF, section #F1F2F4. Sora headings, Inter
   body, self-hosted by next/font. Mobile first. Readable secondary text uses
   #5B7180 because brand slate fails WCAG AA as text.
6. **No em dashes** anywhere in app/ or lib/. The source scan enforces it.

## Decisions on record (Lukas, 2026-12-08)

- Auth: Arctic for Google OAuth plus our own magic links and signed cookie.
  Workspace accounts (verified `hd` claim) sign in with no role until assigned.
  Outside accounts need an admin invite.
- Database: SQLite on its own volume. Email: Resend. Hosting: its own Railway
  project, `azimuth-academy`.
- Schema: one `content` table for everything that needs approval.
- Gating: modules 1 and 2 gate on the 85% checkpoint only; 3 onward also need
  a rehearsal pass (mean at least 3 of 4, no item at 1).
- Co-lead clearance after module 6 is a site supervisor action.
- Signoffs can be revoked with a reason, audited.
- Rehearsal transcripts are kept indefinitely.
- Any site supervisor can review and approve content, not only Lukas
  (2026-12-12: "Ann can approve too").
- TBES: not reproduced without author permission. An original attitudes check
  stands in and is labeled as a substitute.
- Capstone (2026-12-12): its own `capstones` table plus `rehearsals.capstone_id`.
  Four sessions and a written formulation on one client, each session on its
  skill's rubric with the usual pass rule; a failed stage is redone alone.
  Final signoff needs a passed capstone and a ticked live roleplay box.
- Maintenance (2026-12-12): clock starts at final signoff and stops if it's
  revoked. Three 20-question sets (`maintenance_reviews`) at about 1, 2 and 3
  months; one rehearsal a month, all eight skills in turn, on a new subtype.
  Overdue or low results are flagged for supervisors only, while the intern
  is active.
- Drafts in the repo (2026-12-14): the first full set of review queue
  content is written as `content/drafts/module-NN.json` and loaded at boot,
  instead of clicking through in-app drafting module by module. BTTI
  paraphrases are committed with their citations; `scripts/drafts-test.mjs`
  checks them against the local deck export (never committed).
- BTTI-derived slides (Pollard, Saxena 2024): 8, 19, 20 to 23, 28 to 31, 36 to
  39, 45. Paraphrase and cite; never reproduce verbatim.

## Claude API

- `claude-sonnet-5-5` for roleplay, grading, drafting. Short-answer grading
  stays on Sonnet until the eval suite shows Haiku 5.5 lands within one point
  of Lukas's scores on 80% of cases.
- Sonnet 5.5 rejects `thinking: {type: "disabled"}`, which Compass uses.
  Here thinking is adaptive and effort sets depth. See `lib/models.js`.
- Server-side refusal fallback (`fallbacks: "default"`) is on for Sonnet 5.5
  calls, because roleplay covers harm, sexual and religious intrusive thoughts.
- Stable context (curriculum, vignette) is sent as cached system blocks.

## Working style

- No em dashes. No "not x, that's y" constructions.
- Comments explain why. The rationale comments on guards are load-bearing.
- Work in small PRs on branches. Never push straight to `main`; Railway
  deploys it.
- Ask Lukas before anything hard to reverse (schema shape, hosting, auth).
- Clinical questions (what an intern is taught, how a rubric scores, where a
  pass mark sits) belong to Lukas. Never decide them in code.

## Before you push

`.claude/hooks/pre-push-gate.mjs` runs lint, `npm test` and the build on every
`git push` and blocks the push on failure. It strips `ANTHROPIC_API_KEY`, so it
never spends money. Do not bypass it.

## Shell commands

Same as Compass: no `cd <dir> && git ...`; use `npm --prefix academy ...`;
commit with repeated `-m` flags, not heredocs.
