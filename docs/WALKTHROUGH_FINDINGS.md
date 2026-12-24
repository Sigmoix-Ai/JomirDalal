# Walk-through findings — 22 Dec 2026

Full manual run of the workflow in the browser (narrow ~510 px window, i.e. phone-like), against the Supabase dev project (`eu-west-1`) and local file storage.

**Flow tested:** seller creates listing → uploads 7 required papers + photo → submits → trust team starts review → reads OCR → verifies documents → adds finding → approves & publishes → buyer browses → requests report → submits (mock) bKash payment → admin confirms → buyer reads Dolil Report → requests visit → seller accepts → admin assigns realtor → realtor accepts lead → moves deal to bayna → closed.

**Result: the whole flow works end to end. Nothing crashed, no console errors.** The OCR read the Bangla sample deed correctly (deed no., khatian, dag, mouza, names, dates with Bangla digits converted).

Severity: 🔴 fix before any pilot · 🟠 should fix soon · 🟡 polish

---

## 1. Bugs

| # | Sev | What happens | Where | Fix idea |
|---|---|---|---|---|
| B1 | 🔴 | **Listing stays live on the marketplace after its deal is closed.** Buyers can keep paying for a report on a sold flat. | No "sold / under offer" state on `properties` | Add `sale_status` (available / under_offer / sold); set it from realtor lead status; hide or badge sold listings; block new report purchases & visits |
| B2 | 🟠 | **Accepted visit shows as "Verified"** to seller, buyer and admin. Realtor page shows raw `(approved)`. | `public/js/ui.js:111` — one `STATUS` label map shared by properties, documents, visits, leads; `approved` → "Verified" | Give `pill()` a domain: `pill(status, 'visit')` with separate maps |
| B3 | 🟠 | **Trust Score can never reach 100 for a flat that was never mortgaged.** The optional Mortgage Clearance counts as 0/1 when not uploaded, so the max is 85. | `server/services.js:75-78` — `ratio(optional)` | Count only *uploaded* optional docs (no uploads → full 15), or add an explicit "not applicable" decision |
| B4 | 🟠 | **Same bKash transaction ID can be submitted for several purchases.** Admin has no warning. | `report_purchases.transaction_ref` not unique; `server/routes/buyer.js:93` | Unique index on `(payment_method, transaction_ref)`; show duplicates to admin |
| B5 | 🟡 | Address printed twice: "House 12, Road 5, Mirpur DOHS, Dhaka, **Mirpur DOHS, Dhaka**" | `property.js:16`, `trustProperty.js:20`, `realtor.js:15` join address + area + city, but the form asks for the *full* address | Rename field to "House / road" or stop appending area & city |
| B6 | 🟡 | Visit date "today or later" check uses UTC; between 00:00–06:00 Bangladesh time a buyer can book yesterday | `server/routes/buyer.js:108` | Compare in `Asia/Dhaka` |
| B7 | 🟡 | Payment method shown as "Bkash" (admin) and "bkash" (buyer) | `admin.js:251`, `buyer.js:11` | Display map: bKash, Nagad, Card, Bank transfer |
| B8 | 🟡 | Admin "Realtor" column says "Assigned" without the realtor's name | `admin.js:269` | Show name |
| B9 | 🟡 | After submitting, seller page heading still says "Upload your property papers" | `sellerEdit.js:113` | Change copy by status |
| B10 | 🟡 | Form labels aren't linked to their inputs (`<label>` without `for`), e.g. trust decision select — bad for screen readers and makes automated UI tests harder | `trustDocument.js:81-82` and other views | Wrap input in label or add `for`/`id` |

## 2. Missing pieces noticed in the flow (not bugs — product gaps)

| # | Sev | Gap |
|---|---|---|
| G1 | 🔴 | **No cross-check between documents and the listing.** The Dolil Report showed Khatian **456** (deed) vs **1024** (khatian record), and address **Road 3** (papers) vs **Road 5** (listing) — nothing flagged it. This is the core value of the product. Add a "consistency" panel for the trust team: same field across documents + listing, highlight disagreements, normalise Bangla/English names and digits. |
| G2 | 🔴 | Payment dialog says "Pay with bKash…" but **never shows where to pay** (merchant number / account). Real buyers can't complete it. Add the number from Settings until the gateway exists. |
| G3 | 🟠 | **Realtor gets the buyer's phone but not the seller's**, so they can't actually arrange the visit. Reveal seller contact on acceptance too. |
| G4 | 🟠 | Seller can only Accept/Decline a visit — **no "suggest another time"** (the buyer asked for evening; slot was 11:00). |
| G5 | 🟠 | **Photos are published as-is.** A seller can upload a document scan (or anything) as a "photo" and it goes public on approval. Trust team should approve photos explicitly. |
| G6 | 🟠 | **No notifications.** Seller isn't told about approval, buyer isn't told the report unlocked or the visit was accepted — every party must keep checking dashboards. (Phase 1 in the plan.) |
| G7 | 🟡 | Bayna amount / registration date are only free text in the deal note — not stored as fields. (Phase 4.) |
| G8 | 🟡 | Logged-in buyer lands on the marketplace, not "My reports & visits"; fine, but no badge/count of pending items anywhere. |
| G9 | 🟡 | Report field order is inconsistent (J.L. no. first, deed no. last); owner name appears in Bangla on one paper and English on another. |

## 3. Performance

| # | Sev | Finding |
|---|---|---|
| P1 | 🟠 | Slow pages: Dolil Report API **2.9 s**, listing page **1.7 s**, trust approve **> 3 s**, realtor assign ~3 s. Cause: many queries run one after another (e.g. `effectiveFields` per document in `routes/buyer.js`, `checklist()` per row in `routes/trust.js`) × ~180 ms per round trip to the **Ireland** database. Fix both: batch queries (one query per page, not per row) and use a Mumbai/Singapore project for production. |
| P2 | 🟡 | No loading indicator on several buttons (realtor assign, approve) — with 3 s waits users will double-click. Disable button + spinner while a request is running. |

## 4. Layout (phone width)

| # | Sev | Finding |
|---|---|---|
| L1 | 🟠 | Trust listing page and admin tables **scroll sideways** on a phone-width screen; columns get squeezed (e.g. buyer / property / amount). Field agents will use phones — switch tables to stacked cards below ~640 px. |
| L2 | 🟡 | Admin sub-navigation tabs overflow horizontally with a scrollbar. |

## 5. Before any real users (security / production)

| # | Sev | Finding |
|---|---|---|
| S1 | 🔴 | Login page lists the **demo accounts**, and demo users with known passwords are seeded on every empty database. Gate behind `SEED_DEMO=1` and hide the list in production. |
| S2 | 🔴 | **No rate limiting** on login / register — open to password guessing. |
| S3 | 🟠 | Any transaction ID is accepted (MVP test mode) — fine for a demo, but the admin needs a way to cross-check with the bKash merchant statement before go-live. |

---

## What works well (keep it)

- The seller checklist with Bangla names, per-document instructions and live OCR status.
- Trust document review: original PDF beside the OCR result, original OCR kept and corrections stored separately, clear "OCR does not verify" messaging.
- Report preview vs full report gating, and buyers never get original files.
- Buyer phone hidden from seller; realtor sees contact only after accepting.
- Every decision is logged with who/when (history panels, deal history).
- "Tk 1.25 crore" style price formatting.

## Suggested order to fix

1. **Quick fixes (1–2 days):** B2, B3, B4, B5, B7, B8, B9, G2, G3, S1 — small, visible, low risk.
   ✅ **Done on branch `fix/walkthrough-quick-fixes`** (22 Dec 2026). Notes:
   - B3: optional papers count only if uploaded (no uploads → full 15 points).
   - B4: buyers can't reuse a transaction ID that's pending/paid elsewhere (case-insensitive); admin payments list flags any reuse.
   - G2: new admin setting **Settings → Payment instructions for buyers**, shown in the payment box. Set it before a pilot.
   - S1: demo users only with `SEED_DEMO=1`; production creates the first admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
2. **With Phase 1:** S2, P1, P2, L1, G6, G4, B6, B10.
3. **Bigger features:** B1 (sale status) and G1 (cross-document consistency check) — G1 belongs at the start of Phase 2 because it is the heart of the trust engine; G5 with Phase 2.

_Test data from this run is still in the dev database (listing #1 with its visit, purchase and lead) and in `data/uploads`. That's fine for development; reset by deleting the rows or creating a fresh Supabase project._
