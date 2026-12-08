# Azimuth ERP Academy

ERP clinician training for Azimuth Behavioral Health interns and practicum
students. Synthetic cases only.

## Run it

Node 22.13 or newer.

```
cd academy
npm install
npm run dev        # http://localhost:3000
npm test           # deterministic suites, no network, no model calls
```

Without `ANTHROPIC_API_KEY` every model call is mocked. Without
`RESEND_API_KEY`, development prints magic links to the server console.

First sign-in locally: set `BOOTSTRAP_ADMIN_EMAIL` and invite yourself, or sign
in with Google once `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. See
`academy/.env.example`.

## Curriculum ingestion

1. In Google Slides, open "ERP Clinician Training" and use File > Download >
   Plain text (.txt). Save it as `academy/source/erp-clinician-training.txt`.
   That folder is gitignored: the deck contains IOCDF BTTI material that is
   never committed.
2. `node scripts/ingest-deck.mjs` (from `academy/`) writes
   `content/curriculum/curriculum.json` and `REVIEW.md`. BTTI slides are
   written without their body text and marked for paraphrase.
3. `node scripts/import-curriculum.mjs` loads it into the database as drafts.
   Re-importing the same export is a no-op.

## Deploy

Railway project `azimuth-academy`, root directory `academy`, a volume mounted
at `/data` with `DB_PATH=/data/academy.sqlite`. Railway deploys `main`, so
changes go through pull requests.

Read `CLAUDE.md` before changing anything.
