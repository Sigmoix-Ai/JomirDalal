# JomirDalal — Project Plan (handover)

_Written 2026-12-21, from the activity-workflow diagram (`jomirdalal-activity-workflow.webp`) and the code on `main` (commit `341d021`)._

---

## 1. What the product is

A marketplace for **document-verified flats in Bangladesh**. The core idea: no listing goes public until its legal papers have been checked. Five actors take part:

| Actor | What they do |
|---|---|
| **Seller / developer** | Registers, uploads deed, khatian, plan and other papers, fixes missing papers, accepts visits |
| **Platform (system)** | Stores papers safely, runs Bangla OCR, builds the checklist, publishes listings, takes payments, masks contacts, matches realtors, logs sales, watches records |
| **Trust team (field + advocate)** | Runs the four office checks in parallel (Sub-Registry, AC Land, RAJUK, Bank/NEC), does site visits, an advocate reviews and signs the report |
| **Buyer** | Searches verified listings, or pays for a **custom check (Tk 8,000)** on a flat not on the platform; pays to unlock the **Dolil Report**, books a visit |
| **Realtor** | Accepts pre-checked leads, negotiates, collects bayna, tracks the deal to registration |

**Revenue points** in the diagram: Dolil Report unlock (bKash / Nagad / card), custom check (Tk 8,000), realtor commission split, and (implied) record-watch alerts after sale.

---

## 2. Where the project stands today

The previous developer built a **working MVP of the main happy path**, with a deliberately reduced scope (README → "Not in this MVP").

### 2.1 Workflow box by box

| # | Workflow step (diagram) | Status | Where in the code / note |
|---|---|---|---|
| 1 | Register (phone OTP) | 🟡 Partial | Email + password only (`server/auth.js`, `routes/auth.js`). No OTP. No password reset. |
| 2 | Upload deed & plan scans | ✅ Done | `routes/properties.js`, `files.js` (magic-byte checks, size limits) |
| 3 | Encrypt & store in document vault | 🟡 Partial | Private Cloudflare R2 bucket, unguessable keys, role-checked streaming. R2's at-rest encryption only — no app-level encryption. |
| 4 | Bangla OCR + pull dag, khatian, deed no. | ✅ Done (basic) | Tesseract `ben+eng`, background job queue in Postgres, label-based field extraction (`server/ocr/*`). No AI extraction; handwriting is weak. |
| 5 | Papers complete & readable? → fix / re-upload | ✅ Done | Admin-configurable checklist (`document_types`), trust team "request correction", seller replaces file with history kept |
| 6 | Buyer: search verified listings | ✅ Done | `GET /api/properties` with filters |
| 7 | Buyer: request custom check (Tk 8,000) for an unlisted flat | ❌ Missing | Second entry point of the workflow — not built at all |
| 8 | Parallel office checks: Sub-Registry deed chain, AC Land mutation, RAJUK plan vs floors, Bank loan/NEC + site visits & photo logs | 🟡 Partial | Only per-document verify/reject + free-text "findings". No field tasks, no assignment, no site-visit / photo log, no per-office status. |
| 9 | Double-sale registry lookup | ❌ Missing | Not even an internal duplicate check (same deed / dag / khatian on two listings) |
| 10 | Advocate reviews & signs report | 🟡 Partial | Trust team approves; there is no advocate role and no sign-off record |
| 11 | Fraud / fatal flag → reject & alert seller / buyer | 🟡 Partial | Reject + "critical finding" block approval. No alerts (no email/SMS at all). |
| 12 | Publish listing + private report + Trust Score | ✅ Done | Trust Score suggested by formula, reviewer can override (`services.js`) |
| 13 | Buyer opens listing, sees Trust Score | ✅ Done | |
| 14 | Pay to unlock (bKash / Nagad / card) | 🟡 Partial | Mock: buyer types a transaction ID, admin confirms by hand. No gateway. |
| 15 | Confirm payment → unlock Dolil Report | 🟡 Partial | Manual admin step |
| 16 | Read report (plain Bangla) | 🟡 Partial | Report exists with preview / full split. UI is English; no PDF export. |
| 17 | Book visit / message owner | 🟡 Partial | Visit request works. No messaging. |
| 18 | Mask numbers, verify buyer ID, schedule visit | 🟡 Partial | Buyer phone hidden from seller. No buyer NID verification, no number masking for calls. |
| 19 | Seller accepts visit, shows flat | ✅ Done | |
| 20 | Match vetted realtor | 🟡 Partial | Admin assigns a realtor by hand. No automatic matching, no "vetted" status. |
| 21 | Realtor accepts lead, negotiates, collects bayna, tracks to registration | ✅ Done (basic) | Lead status machine + `deal_tracking` history. Bayna amount is not recorded. |
| 22 | Log sale in registry, split commission | ❌ Missing | |
| 23 | Watch records, send change alerts | ❌ Missing | |

**Rough completion against the full workflow: ~45–50%.** The *foundation* (data model, roles, document vault, OCR pipeline, review flow, report gating) is close to done; the *money*, *field verification depth*, *notifications* and *post-sale* parts are not.

### 2.2 Code quality — is it good enough to build on?

**Yes. Build on it; do not rewrite.** Reasons:

- Clear structure: one route file per actor, shared domain logic in `services.js`, storage and OCR behind small interfaces (easy to swap R2 or the OCR engine).
- A thoughtful schema (19 tables): history is never overwritten (`is_current`, `ocr_corrections`, `document_reviews`, `deal_tracking`), statuses are CHECK-constrained, Row Level Security locks out Supabase's public API.
- Security has been considered: scrypt passwords, hashed session tokens, CSRF header, role guards, buyers never get original files or raw OCR.
- 31 end-to-end checks (`test/e2e.js`) covering the whole flow and the permission rules.
- A very good README.

**Weak spots to fix early:**

| Issue | Why it matters |
|---|---|
| Whole app landed in one commit; no CI, no linter, no unit tests | Hard to review changes safely; regressions will slip in |
| E2E test needs a real Postgres | Needs to run in CI (use a Postgres service container) |
| Demo accounts with known passwords are seeded | Must never reach production |
| No deployment setup (Dockerfile, hosting, staging) | Nothing to show stakeholders yet |
| UI is English only | Target users read Bangla; the report is meant to be "plain Bangla" |
| No notifications of any kind | Several workflow steps depend on alerts |
| No rate limiting on login / register | Easy brute-force target |
| `GET /trust/properties` runs a checklist query per row (N+1) | Fine now, slow later |
| Plain JS SPA without a build step | Fine for now; revisit only if the frontend grows a lot |
| Your machine: `node_modules`, `.env` and poppler are missing | Must be set up before anything else (Phase 0) |

---

## 3. Questions to settle with your lead (before Phase 1)

Ask these in your handover meeting. Many later choices depend on them.

1. **Accounts & access**: Supabase project, Cloudflare R2 bucket, domain, hosting, GitHub repo admin — who owns them, and can you get access?
2. **Launch target**: what is the first milestone — an investor/stakeholder demo, a closed pilot with a few sellers, or a public launch? By when?
3. **Pilot scope**: which areas of Dhaka, how many listings, who is on the trust team (in-house staff or contracted advocates/field agents)?
4. **Prices**: Dolil Report price (code default Tk 1,500), custom check (Tk 8,000 in the diagram), realtor commission %, and the platform's share.
5. **Payment provider**: bKash merchant, Nagad, SSLCommerz / aamarPay (covers cards + MFS)? Is a merchant account already in progress? (This takes weeks — start early.)
6. **SMS provider** for OTP and alerts (SSL Wireless, BulkSMSBD, Alpha SMS…).
7. **Legal**: who signs the report as advocate, what liability wording is approved, data-retention rules for NID and deeds.
8. **Is the diagram the final scope**, or are there features the lead discussed that aren't in it?

---

## 4. Feature list (target product)

Grouped by actor. ✅ = exists, 🟡 = partly, ❌ = to build.

**Seller / developer**
- ✅ Create listing, photos, upload documents per checklist
- ✅ See OCR status and verification status per document; re-upload on request
- ❌ Phone OTP sign-up / login, password reset
- ❌ Notifications (SMS / email) when status changes
- ❌ Developer accounts with many units (bulk listing for one project)

**Trust team (field + advocate)**
- ✅ Review queue, per-document verify/reject, OCR text correction, findings, Trust Score
- ❌ **Verification case** with four parallel office-check tasks (Sub-Registry, AC Land, RAJUK, Bank/NEC), each with assignee, due date, status, notes
- ❌ Field visit log with photos and GPS/time stamp
- ❌ **Advocate role** and digital sign-off on the report (name, bar number, timestamp, signed hash of report)
- ❌ Double-sale / duplicate detection (same deed no., dag, khatian across listings; later, external registry)
- ❌ SLA dashboard (how long each case has been waiting)

**Buyer**
- ✅ Browse / filter verified listings, report preview, report unlock, visit request
- ❌ **Custom check order (Tk 8,000)** for a flat not on the platform — feeds into the same verification pipeline
- ❌ Real payment (gateway) with automatic unlock + receipt
- ❌ Dolil Report in plain Bangla, downloadable PDF
- ❌ In-app messaging with the owner (numbers masked)
- ❌ Buyer ID (NID) verification before visits
- ❌ Saved searches / favourites, watch-list alerts

**Realtor**
- ✅ Lead inbox, accept/reject, deal status history
- ❌ Vetted realtor profile (area, licence, rating), automatic matching by area
- ❌ Record bayna amount and date, registration date
- ❌ Commission statement

**Admin / platform**
- ✅ Users, document-type configuration, publish, OCR job monitor, payment confirmation, settings, stats
- ❌ Sale log + commission split ledger and payouts
- ❌ Post-sale record watch and change alerts (subscription)
- ❌ Audit log viewer, reports / analytics
- ❌ Production ops: deployment, backups, monitoring, error tracking

---

## 5. Phased roadmap

Durations assume **one developer**; adjust once you know the team size and launch date.

### Phase 0 — Take ownership & get it running  (≈ 1 week)  ← **START HERE**

Goal: you can run, test and demo the existing app, and you have a safe way to change it.

1. **Run it locally on Windows**
   - `npm install`
   - Install poppler (for PDFs): `choco install poppler` (Chocolatey is already on this machine)
   - Database: either the team's Supabase project (ask lead) **or** a local Postgres in Docker:
     `docker run -d --name jd-pg -e POSTGRES_PASSWORD=dev -p 5432:5432 postgres:16`
   - `.env`: `DATABASE_URL=postgresql://postgres:dev@localhost:5432/postgres`, `DATABASE_SSL=disable`, `STORAGE_DRIVER=local`
   - `npm run dev` → http://localhost:3000
2. **Run the test suite**: `TEST_DATABASE_URL=... npm run test:e2e` — all 31 checks should pass. Note anything that fails on Windows.
3. **Walk the whole flow by hand** with each demo login (seller → trust → admin → buyer → realtor). Write down bugs and confusing UI in a list.
4. **Handover meeting** with the lead — section 3 questions. Get access to all accounts.
5. **Engineering basics**
   - Protect `main`; work in branches + pull requests
   - GitHub Actions: install, lint (ESLint + Prettier), run e2e against a Postgres service container
   - Issue tracker / project board (GitHub Projects is enough) with the phases below as milestones
   - Seed demo users **only** when `SEED_DEMO=1`

**Done when:** app runs locally, CI is green on a PR, you have a bug list and answers to section 3.

### Phase 1 — Pilot-ready MVP  (≈ 3–4 weeks)

Goal: a real (small) group of sellers, trust staff and buyers can use it safely.

1. **Deploy** — Dockerfile (with poppler + tesseract), a staging and a production environment (Render / Railway / Fly.io / a VPS), HTTPS, `COOKIE_SECURE=1`, Supabase backups on.
2. **Auth hardening** — phone OTP via SMS provider (sign-up and login), password reset, rate limiting on auth routes, account lockout.
3. **Notifications service** — one `notify(user, event, data)` module, SMS + email, with a `notifications` table so users also see them in the app. Hook it to: correction requested, listing approved/rejected, payment confirmed, visit approved/declined, new lead.
4. **Bangla UI** — i18n layer (simple key → `{en, bn}` dictionary), language toggle, Bangla default for buyer and seller screens; Dolil Report in plain Bangla.
5. **Dolil Report PDF** download for buyers who unlocked it.
6. **Fix the bug list** from Phase 0 and the N+1 query in the trust queue.
7. **Monitoring** — error tracking (Sentry), uptime check, structured logs.

**Done when:** staging is live, a stakeholder can complete the full flow on a phone in Bangla, and alerts arrive by SMS.

### Phase 2 — The trust engine (core differentiator)  (≈ 4–5 weeks)

Goal: match the middle of the diagram — the four parallel office checks, advocate sign-off and fraud handling.

1. **Verification case model** — new tables `verification_cases` and `verification_tasks` (one task per office: Sub-Registry deed chain, AC Land mutation, RAJUK plan vs floors, Bank loan / NEC). Each task: assignee, status, due date, result, notes. The case can only move to advocate review when all four tasks are done (the "join" bar in the diagram).
2. **Field visit log** — field agents upload photos (with time and location) and notes against a task; mobile-friendly screen.
3. **Double-sale check** — on submit, automatically search existing listings and past sales for the same deed no., dag, khatian, mouza; raise a warning finding with links. (External registry lookup later, when an API or data source exists.)
4. **Advocate role** — new `advocate` role; review screen; sign-off stores advocate, timestamp and a hash of the report content. Publishing requires sign-off.
5. **Fraud / fatal flag path** — a "fatal" finding rejects the listing, freezes it, and alerts the seller and any buyer who paid for its report or requested a visit.
6. **Trust-team dashboard** — open cases, overdue tasks, per-agent workload.

**Done when:** a listing can only be published after four completed office checks + advocate sign-off, and fraud cases alert the people involved.

### Phase 3 — Buyer revenue & safety  (≈ 3–4 weeks)

Goal: money flows automatically, and the second entry point exists.

1. **Payment gateway** — SSLCommerz / bKash tokenized checkout: create payment → redirect → verify callback server-side (IPN) → mark paid → unlock report automatically → receipt. Keep manual confirmation as an admin fallback. Idempotent callbacks, all attempts logged.
2. **Custom check (Tk 8,000)** — buyer submits an unlisted flat (address, seller contact, whatever papers they have), pays, and the request enters the *same* Phase 2 verification pipeline (the "merge" in the diagram). Buyer gets a private report.
3. **Masked messaging** — in-app chat between buyer and owner; no phone numbers shown until both agree; admin can review on report of abuse.
4. **Buyer ID verification** — NID upload + selfie (manual review first; a KYC provider later) required before a visit is confirmed.
5. **Buyer comforts** — favourites, saved searches with alerts.

**Done when:** a buyer can pay by bKash/card and read the report without any admin action, and can order a custom check.

### Phase 4 — Deal closing & after-sale  (≈ 3 weeks)

Goal: the bottom of the diagram.

1. **Realtor vetting & matching** — realtor profile (areas, licence, verified flag, rating); auto-suggest or auto-assign the best realtor by area and workload; admin can override.
2. **Deal details** — record bayna amount/date, agreed price, registration date and deed no. of the new sale.
3. **Sale log & commission split** — `sales` and `commission_ledger` tables; split between platform and realtor using configured %; payout status; statement for realtors.
4. **Watch records & change alerts** — for sold (and optionally listed) properties, schedule periodic re-checks (manual task for the trust team at first); alert the owner if anything changes. Can be a paid subscription.
5. **Admin analytics** — listings by status, time-to-verify, conversion (view → report → visit → sale), revenue.

**Done when:** a deal can be closed in the system, commission is calculated, and the owner keeps receiving record alerts.

### Phase 5 — Scale & automation  (ongoing)

- Better OCR / AI extraction for Bangla (Google Cloud Vision or an LLM for field extraction), especially handwriting.
- Government integrations when available (land.gov.bd e-mutation / e-porcha, RAJUK) to automate parts of the office checks.
- App-level encryption of stored documents (per-file keys) if legal/compliance requires.
- PWA or mobile app for field agents and buyers.
- Developer (builder) bulk listings for whole projects.

---

## 6. What to do this week (concrete)

| Day | Task |
|---|---|
| 1 | `npm install`, install poppler, start Docker Postgres, create `.env`, run the app |
| 2 | Run e2e tests; walk every role through the full flow; start the bug list |
| 3 | Handover meeting with the lead (section 3); request account access |
| 4 | Add ESLint/Prettier, GitHub Actions CI with Postgres; protect `main` |
| 5 | `SEED_DEMO` flag; create the project board with Phases 1–4 as milestones and the items above as issues |

---

## 7. Risks to watch

| Risk | Mitigation |
|---|---|
| Payment merchant approval takes weeks | Apply in Phase 0/1, keep the manual flow until approved |
| OCR quality on real (old, handwritten) deeds is poor | OCR is only a reading aid — humans verify. Collect real samples early to measure. |
| Trust team capacity limits growth | Phase 2 dashboards + SLAs; measure time per case from day one |
| Legal liability of the report | Lawyer-approved disclaimer (one exists in `routes/buyer.js`); advocate sign-off in Phase 2 |
| Sensitive data (deeds, NID) leakage | Private bucket already; add access logs, retention policy, and avoid logging personal data |
| Single developer / knowledge loss | Small PRs, CI, keep README and this plan updated |
