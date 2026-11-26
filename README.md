# VendorGate

Vendor onboarding where AI reads, rules decide, and humans own exceptions. Built to the PRD v1.2 (Zamp AI Solutions Analyst case study, Problem Statement 2).

A vendor submits a form and three documents. An eight-stage pipeline extracts, validates and cross-checks them, then returns Approved, Pending or Rejected with every step visible. Fixable mistakes are emailed within seconds with a link that opens only what failed. Suspicious submissions that pass every rule are held for a human, and the vendor never learns why.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3100. The database creates and seeds itself on first request, so the dashboard is never empty. The admin passcode is `gate-2026`, shown on the sign-in page until you set your own.

```bash
npm test            # 78 tests: validators, rules, decision logic, and every run in PRD section 15
npm run typecheck
npm run reset       # delete the local database (stop the server first); the next request reseeds it
```

## Demo script

In the admin console, press **Run scenario** (or Ctrl K). Each one submits a synthetic pack through the real pipeline and opens the live run view.

| Run | Vendor | Result |
|---|---|---|
| Happy path | Shree Ganesh Packaging | Approved, approval notice sent |
| E1a | Sri Lakshmi Traders | Approved with a note on the name normalisation |
| E1b | Sri Lakshmi Traders | Pending (internal), three names side by side, holding message only |
| E2 | Kaveri Roadlines | Pending (both), one fix email, two findings to the admin |
| E3 | Balaji Cold Storage | Pending (internal), high risk, send suppressed and logged |
| E4 | Sri Venkateswara Constructions | Pending (vendor), then Approved through the correction link |
| E5 | Agarwal Trading Company | All rules pass, flag at 0.78, dismiss re-decides to Approved |
| Bonus | Thomas Agro | Blurry PAN photo, re-upload requested |

To walk the vendor side by hand: go to `/onboard`, enter any email, open the link from the Demo inbox, and pick a test pack on step 1. On the E4 correction page, **Use the corrected sample** supplies the fixed bank letter.

## Going live

Everything below is optional locally. Copy `.env.example` to `.env.local`.

| Setting | With it | Without it |
|---|---|---|
| `GEMINI_API_KEY` or `ANTHROPIC_API_KEY` | Gemini (preferred when set) or Claude reads documents (stage 2) and does the risk read (stage 6) | Text-layer reader and a heuristic, both labelled Simulated |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Real email from a Gmail address, through a Google App Password. Used ahead of Resend | In-app Demo inbox at `/inbox` |
| `RESEND_API_KEY`, `EMAIL_FROM` | Real email. `onboarding@resend.dev` works for a demo but only delivers to your Resend account's address; use a verified domain with SPF and DKIM otherwise | In-app Demo inbox at `/inbox` |
| `EMAIL_REDIRECT_TO` | Every message goes to this one inbox | Mail goes to the address entered. Fictional `.example` vendors stay in the Demo inbox |
| `DEMO_TOOLS` | Test-pack picker stays on while real email is on | Picker hidden once real email is on |
| `DATABASE_URL`, `DATABASE_AUTH_TOKEN` | Turso | Local SQLite at `data/vendorgate.db` |
| `ADMIN_PASSCODE`, `APP_SECRET` | Your own secrets. **Required on any shared deployment** | Demo values |
| `data/sdn.csv` | Screens against the public OFAC SDN file | Small fictional watchlist |

After adding keys, `npm run check:live` runs the model over the E5 pack. Add `-- --send-email you@example.com` to send one test email as well.

Gemini free-tier keys have small daily limits per model, and one submission costs 4 calls. Seed data never uses the model and never sends email. When the quota runs out, extraction falls back to the local reader and the risk read to the local heuristic, both labelled in the run view.

The simulated reader only understands text PDFs in the sample layouts. Without a key, a real scan or photo routes to a re-upload rather than a guess.

## Deploy

Hosted on Vercel in Mumbai (`bom1`, set in `vercel.json`, next to the Turso database). Before real vendors use it, remove `DEMO_TOOLS` and rotate the keys.

1. Put `DATABASE_URL` and `DATABASE_AUTH_TOKEN` in `.env.production.local`, then run `npm run db:seed` once.
2. Set the same two plus `ADMIN_PASSCODE`, `APP_SECRET`, `PUBLIC_BASE_URL` and the Gemini and Gmail values in Vercel.

The app refuses to run on Vercel with the demo passcode or secret. Uploads are capped at 4 MB, Vercel's request limit. Magic links are capped at 100 per day in total.

Stalled vendors get one automatic reminder per stall, 30 minutes after they go quiet: a reply in the original email thread if they never opened their link, or a "finish your form" email if they stopped partway. Reminders go out whenever the dashboard or the onboarding page is used, with a daily Vercel Cron run (`CRON_SECRET`) as the backstop, capped at 100 a day.

## How it fits together

```
src/lib/engine/    Pure, no I/O: validators, name matching, rules R01-R20, decide()
src/lib/server/    Pipeline, providers, tokens, comms, projections
src/lib/packs/     Synthetic test documents and scenarios
src/components/    shadcn-style UI kit on Tailwind tokens, admin and vendor surfaces
tests/             Engine tests and end-to-end scenario runs
```

- **The LLM can only escalate.** `riskFinding()` turns an assessment into at most one REVIEW input. `decide()` never sees the model output itself.
- **One event log.** The run view, status page, audit trail and dashboard all read `run_events`. The live view is a fold over the same rows that are stored.
- **Vendor view is an allow-list.** Everything a vendor sees goes through `vendorStatus()` and the payload-free stream, so REVIEW findings and risk data cannot reach them by accident.
- **Suppression is a row.** E3's silence is a `communications` row with a reason, not an absence.

## Decisions on points the PRD left open

The stack uses libSQL (SQLite locally, Turso in production) instead of Supabase, as section 21 allows. Document bytes live in the database for the same reason. A few places in the PRD conflict, and these are the calls made:

- **E4's pack.** Section 15 runs E4 from "the E2 email", but E2 carries two REVIEW findings a bank letter cannot clear, so it could never reach Approved. E4 has its own pack: a clean vendor whose cheque is in a personal name.
- **Sri Lakshmi Trading Co.** The sample email in 12.4.1 treats it as a FIX, while E1b requires a grey-zone REVIEW. E1b wins, so that name gets the holding message.
- **R10 and R12.** A bank-holder mismatch below 0.75 is raised by R12 alone, so it is not reported twice. R10 owns the grey zone.
- **Form against tax document.** The rule table has no explicit check for a PAN on the tax document differing from the form. R07 covers it.
- **Rate limit.** The one-per-10-minutes limit counts decision messages only. Magic links and vendor-requested fresh links are excluded.
- **Risk read on resubmission.** It always re-runs, since it reads the whole submission and can only add caution.
- **UK.** The PRD names UK as P2 but specifies no rules, so company number, VAT mod-97 and sort code checks sit under R15.

## Not built

The optional LLM tone polish on the fix email (12.4.1) is left out: the fixed template is the source of truth. Slack or email admin alerts (P1 note in section 16) are the in-app queue only. Live registry checks and a real penny-drop are out of scope per sections 3 and 16.
