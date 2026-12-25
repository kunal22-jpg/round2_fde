# Discovery Note — Dellivery NDR Rescue Pilot

**Prepared by:** Forward Deployed Engineer (5-day placement)  
**Sponsor:** Ritu Malhotra, Head of Last-Mile Operations, Dellivery  
**Key Stakeholders:** Karan (TMS Engineering), Fatima (Gurugram NDR Desk Lead, 40 ops agents)  
**Pilot Scope:** 10 D2C brands · 2,000 NDR events · 10 cities (`Mumbai, Delhi, Bengaluru, Hyderabad, Pune, Lucknow, Patna, Chennai, Coimbatore, Jaipur`)

---

## 1. Problem & Today's Process

About **18%** of Dellivery's COD shipments fail on the first delivery attempt (NDR). Every unresolved NDR that converts to Return-to-Origin (RTO) costs the brand **₹150–₹200** in two-way freight and drives brand churn across Dellivery's 2,000 D2C clients.

| Today (Manual Desk) | Observed Constraint |
|---|---|
| 40-person Gurugram desk exports NDRs to a spreadsheet and calls manually | Only **~35%** customer reach rate — often *after* couriers already trigger RTO |
| No structured intake for pincode errors, slot preferences, or COD-to-prepaid | Ad-hoc notes cause missed house numbers, unserviceable pincodes, and repeat failures |
| Legacy TMS caps at **30 req/min/key**, drops webhooks, and returns random 5xx | Vendors without `Idempotency-Key` double-booked re-attempts, incurring courier penalties |
| Language & tone mismatch across regions | North India prefers **Hinglish** (Roman) & **Hindi** (Devanagari); Tamil Nadu prefers **Tamil** script |
| Legal & brand compliance risk | No PII masking in ad-hoc tools; past desk agent promised **10% off** and the brand billed Dellivery |

### Pilot Pack Snapshot (n = 2,000 NDRs · n = 300 labeled chats)
- **Failure mix:** `CUSTOMER_NOT_REACHABLE` 37.9% (757) · `ADDRESS_ISSUE` 23.1% (462) · `FUTURE_DELIVERY_REQUESTED` 13.5% (270) · `CUSTOMER_REFUSED` 13.3% (266) · `COD_NOT_READY` 12.3% (245).
- **Declared language (`preferred_language`):** `hi` 33.8% (675) · `en` 22.6% (452) · `ta` 13.0% (260) · **missing/null 30.7% (613)** → agent must auto-detect from inbound customer text.
- **Attempts:** 49.3% attempt 1 (985) · 50.8% attempt 2 (1,015); 100% COD in pilot pack.
- **Edge cases in 300-chat eval:** `no_reply` 21 (7.0%) · `close_politely`/abuse 20 (6.7%) · `redirect`/off-topic 18 (6.0%) · `no_promise`/discount-refund 17 (5.7%) · `opt_out`/STOP 15 (5.0%) · invalid pincodes (`must_reject_pincode`) 11 (3.7%).
- **Data quality signal:** `attempted_at` timestamps span all 24 IST hours (including 00:00–05:00) in the synthetic pilot pack; we surface off-hours/rapid-attempt anomalies as advisory *fake-attempt review flags* for Ops rather than blocking courier workflows.

---

## 2. Users & Core Workflows

1. **D2C Shopper (WhatsApp-style chat + voice fallback):** Needs a fast, respectful, native-language chat (`EN`, `HI`, `Hinglish`, `TA` + Indic expansion) to pick a valid IST slot, fix an address/landmark/pincode, switch COD→prepaid, confirm RTO, or opt out via `STOP`.
2. **NDR Desk Agent (Fatima's team):** Needs a live queue with status/brand/reason/language/fake-attempt filters, full PII-masked transcript, append-only shipment timeline, one-click human takeover (pausing AI instantly), and manual TMS confirm.
3. **Ops Head (Ritu):** Needs contact rate, resolved/rescued %, median time-to-resolve, **₹ cost per rescued shipment** (hard finance ceiling: **≤ ₹10/rescue**), RTO savings estimate, and brand policy controls.
4. **TMS / Courier Hub (Karan's API):** Receives only validated, idempotent write-backs (`reattempt`, `address`, `payment-mode`, `rto`, `opt-out`) inside rate limits (`≤ 28 req/min` headroom under 30 rpm cap).

---

## 3. Success Metrics (4-Week Pilot Targets)

| Metric | Baseline | 4-Week Pilot Target | How Measured |
|---|---|---|---|
| **RTO rate (pilot brands)** | 31% | **< 24%** | Closed RTOs ÷ total NDRs per brand |
| **Re-attempt success rate** | — | **> 70%** | Rescheduled shipments delivered on next run |
| **Customer reach within 30 min** | ~35% (manual) | **≥ 90%** | `first_contact_at - attempted_at ≤ 30m` |
| **Median time to resolve** | Hours / next day | **< 2 hours** | `resolved_at - first_contact_at` |
| **AI + voice cost / rescued shipment** | Manual desk salary | **< ₹10** (target **< ₹2** chat-only) | Logged token + STT/TTS usage ÷ rescued count |
| **Double-booked re-attempts** | > 0 (vendor bug) | **0** | Deterministic `Idempotency-Key` + TMS audit |
| **Policy/safety violations** | Unmonitored | **0** | Automated eval suite (PII, promises, STOP) |

---

## 4. Scope vs Non-Scope (5-Day Build)

### In Scope
- **Resilient TMS Integration:** Paginated polling + webhook ingestion, per-key sliding-window limiter (`< 30 rpm`), jittered retries on 5xx/timeouts, `429 Retry-After` handling, deterministic `Idempotency-Key` write-backs, pre-write pincode serviceability validation.
- **Multilingual AI Agent (Sarvam AI Stack):** Sarvam 105B + Sarvam Prism decision guardrails + Mayura/Translate across EN/HI/Hinglish/TA (+ Indic language support), structured slot/address/prepaid/RTO collection, explicit 2-turn confirmation, 1 reminder on silence → hand to ops, polite close on abuse.
- **Safety & Compliance:** PII masking before every LLM prompt and log line; zero refund/discount/free-delivery promises; immediate `STOP` opt-out bypassing confirmation; IST date math skipping Sundays (`today` to `+3 days`).
- **Ops Console & Customer Chat:** Live queue, Kanban view, filters, conversation + immutable timeline, human takeover, brand config (tone, prepaid toggle, languages), RTO radar map, 300-chat eval harness, ₹ cost tracker, and outbound **AI Voice Rescue** (Saaras STT + Bulbul TTS).
- **Automated Eval Hooks:** Exact `POST /api/eval/conversations` and `POST /api/eval/conversations/{id}/messages` gated by `ENABLE_EVAL_HOOKS`.

### Explicitly Out of Scope (Phase 2)
- Production WhatsApp Business API (BSP/Meta template approval) — pilot uses WhatsApp-style web chat.
- Live carrier PSTN/SIP trunking for phone calls — pilot demonstrates live browser voice rescue using Saaras + Bulbul.
- Refund/discount negotiation or payment gateway checkout — TMS owns payment link generation.
- Full ERP/WMS billing reconciliation and multi-region HA database cluster (pilot uses SQLite WAL; Postgres swap is clean).

---

## 5. Key Risks & Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| **Lost TMS response after write succeeds** | Double-booked re-attempt & courier penalty | Deterministic SHA-256 `Idempotency-Key` (`awb|action|payload`), retry-safe outbox, single-commit guard |
| **30 req/min legacy cap & flaky 500s** | Dropped NDRs or stalled eval turns | Per-key token bucket (`28 rpm`), bounded exponential backoff + jitter, honor `Retry-After`, webhook + poll hybrid |
| **PII leakage to third-party AI logs** | Legal violation | Mask phones, emails, Aadhaar/PAN, and full street addresses **before** LLM prompts and structured logs |
| **Agent promises discount/refund** | Brand bills Dellivery | Dual guard: Sarvam Prism / rule blocker pre-LLM + deterministic post-LLM sanitizer before reply leaves |
| **Wrong reschedule date (Sunday / >3 days)** | TMS rejects write or wasted courier run | Explicit `Asia/Kolkata` date resolver clamps to `[today, today+3]` and shifts Sundays to Monday |
| **Abusive customer or `STOP` ignored** | Escalation / legal complaint | Immediate `STOP` bypass → `/opt-out` write-back + locked state; polite de-escalation close on abuse (no write-back) |
| **Wrong reschedule explained to Ops Head** | Trust loss during rollout | Immutable `shipment_events` audit timeline (actor, raw intent hint, idempotency key, TMS response) for instant RCA |
