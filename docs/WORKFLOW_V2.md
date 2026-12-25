# JomirDalal — Workflow v2 (from the whiteboard sketch)

_Written 2026-12-25 from the team's whiteboard diagram. It replaces the "trust team" design of v1 (see `PROJECT_PLAN.md`)._

## 1. The flow in the drawing

```
                                   ┌───────────────┐
                    ┌─────────────▶│   Advocate    │
                    │              └───────────────┘
┌──────────────────────┐   ┌─────────────────────┐        ┌──────────────┐      ┌─────────────────────┐      ┌──────────────────┐
│ Flat details         │   │ User document       │ ─────▶ │ R2           │ ───▶ │ Transcription team  │ ───▶ │ PDF dolil │ OCR  │
│  square feet, price, │   │ upload (seller)     │        │ (verify      │      │ PDF page + OCR      │      └────────┬─────────┘
│  carpet area, actual │   └─────────────────────┘        │  cache)      │      └─────────────────────┘               │
│  livable, parking    │                                  └──────▲───────┘                                            ▼
│ [See document] ──────┼──▶ Buyer dashboard:                     │ notarized version upload              ┌──────────────────────┐
│ [See AI report]      │      1. Khatiyan  ✓ verify              │                                       │  AI report generate  │
│ [Book appointment] ──┼─┐    2. DCR       ✓ verify       ┌──────┴──────┐                                └──────────────────────┘
└──────────────────────┘ │    (notarized)                 │  Advocate   │
                         │                                └─────────────┘
                         └──▶ Realtor team (calendly) ── profile: name, picture, calendly availability, showed score +=, sale score +=
```

**In words:**

1. The **seller** describes the flat and uploads the papers. The files go to **R2** (private storage).
2. An **advocate** checks each paper (verify / reject / ask for a better copy) and uploads a **notarized version**, which also goes to R2.
3. The **transcription team** opens each paper page by page: the PDF page on one side, the OCR text on the other. They correct the text until it matches the page.
4. From the transcribed papers, the system **generates an AI report**.
5. The **buyer** opens the flat's page and sees the details, plus three buttons:
   - **See document**: the list of papers (Khatiyan, DCR, …), each with its "verified" tick and the notarized copy.
   - **See AI report**: the generated report.
   - **Book an appointment**: pick a realtor and a free slot from their calendar (Calendly-style).
6. **Realtors** have a public profile: name, picture, availability, and two running scores. **Showed** goes up by 1 for every visit actually shown. **Sale** goes up by 1 for every closed deal.

## 2. Requirements

### Roles
| Role | New? | Does |
|---|---|---|
| Seller | — | Lists the flat, uploads papers, fixes papers the advocate flags |
| Advocate | **replaces "trust team"** | Verifies each paper, uploads the notarized copy, records findings, approves / rejects the listing |
| Transcription team | **new** | Corrects OCR text page by page, corrects extracted fields, marks a paper "transcribed" |
| Buyer | — | Browses, sees documents and the AI report, books appointments |
| Realtor | — | Keeps a profile and weekly availability, confirms appointments, marks visits shown / no-show, tracks the deal |
| Admin | — | Configures document types, users, prices; monitors everything |

### R1 — Flat details
- R1.1 Fields: **square feet** (total), **price**, **carpet area**, **actual livable area**, **parking (yes/no)**, plus the existing title, type, area, address, rooms and floor.
- R1.2 The flat page shows these fields and three actions: **See document**, **See AI report**, **Book an appointment**.

### R2 — Seller upload
- R2.1 The document list comes from the admin-managed document types (unchanged from v1).
- R2.2 Files are stored privately in Cloudflare R2. OCR (Bangla and English) starts automatically.

### R3 — Advocate
- R3.1 A queue of submitted listings, and a page per paper showing the original file.
- R3.2 Per paper: decide **verified / requires correction / rejected**, with a note.
- R3.3 Per paper: **upload the notarized copy** (PDF/JPG/PNG), stored in R2. It can be replaced; the time and the advocate are recorded.
- R3.4 Findings and the Trust Score, as in v1.
- R3.5 A listing can be approved only when every required paper is **verified** and **transcribed**.

### R4 — Transcription team
- R4.1 A queue of papers waiting for transcription.
- R4.2 A workspace with the PDF page on the left and that page's text on the right. The text starts as the OCR output and is editable.
- R4.3 Save as draft, or **mark complete**. Every save is kept, and the original OCR output is never changed.
- R4.4 Correct the extracted fields (owner, dag, khatian, …).

### R5 — AI report
- R5.1 Generated from the transcribed text, the extracted fields, the advocate's decisions and findings, and the flat details.
- R5.2 It contains:
  - a summary in English and in Bangla
  - key facts
  - a cross-check between the papers and the listing (mismatches flagged)
  - red flags
  - questions to ask before paying bayna
- R5.3 It runs in the background. It is generated automatically on approval and can be re-run by the advocate or the admin.
- R5.4 The AI report never verifies anything: verification stays with the advocate. The report says so.
- R5.5 Without AI credentials, the app builds a basic report from the same data and labels it "generated without AI".

### R6 — Buyer
- R6.1 **See document**: the list of papers with their verified tick, notarized tick, and who verified them. Opening a **notarized copy** needs an unlocked report while the paywall is on. The original seller uploads are never shown to buyers.
- R6.2 **See AI report**: a preview for everyone. The full report needs an unlocked report while the paywall is on.
- R6.3 Paywall: an admin setting, on by default, using the existing bKash/Nagad flow. When off, any logged-in buyer sees everything.

### R7 — Appointments (realtor team, Calendly-style)
- R7.1 A realtor profile has: photo, short bio, weekly availability (days and hours), and slot length.
- R7.2 The buyer picks a realtor and a free slot in the next 14 days (Asia/Dhaka time). Taken slots are not offered, and the same slot can't be booked twice.
- R7.3 The realtor confirms or declines. Confirming creates the realtor's lead for the deal.
- R7.4 After the visit, the realtor marks it **shown** (adds 1 to the "showed" score) or **no-show**.
- R7.5 Deal stages stay as in v1. **Closed** adds 1 to the "sale" score.
- R7.6 The seller sees the appointments booked on their listing, read-only.

### Not in this version
- Real Calendly integration: the calendar is built in, and nothing syncs with an outside calendar.
- Notifications (SMS / email).
- OCR of the notarized copy.

## 3. What changed from v1
| v1 | v2 |
|---|---|
| "Trust team" did OCR correction **and** verification | Split between the **transcription team** (text) and the **advocate** (legal check and notarized copy) |
| Dolil Report = extracted fields + findings | **AI report** built from the transcribed text |
| Buyer could never see any document file | Buyer sees the advocate's **notarized copies** (never the seller's originals) |
| Buyer asked for a date/time; admin assigned a realtor | Buyer **books a realtor's free slot** directly; realtor scores are shown |
| Size only | Square feet, carpet area, livable area, parking |
