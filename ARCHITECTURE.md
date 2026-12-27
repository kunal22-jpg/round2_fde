# Architecture — Dellivery NDR Rescue

A production-ready, multilingual NDR rescue platform combining a **deterministic safety & TMS state machine**, a **live multi-provider LLM router** (`Sarvam 105B → Groq → Gemini`), **low-latency Voice Rescue** (`Saaras v4 STT` + `ElevenLabs Flash v2.5 → Bulbul v4 Flash TTS`), **Supabase PostgreSQL**, **Cloudinary media caching**, **Brevo email** (opt-in), and a **React 19 Ops Control Tower** with live, hybrid demo, and browser-local uploaded dataset modes.

---

## System Diagram

```mermaid
flowchart LR
    TMS["Dellivery TMS Sandbox\n(30 rpm, flaky 5xx, Idempotency-Key)"]
    WH["Webhook Receiver\nPOST /api/webhooks/tms"]
    POLL["Paginated Poller\nPOST /api/tms/sync"]
    CLIENT["Resilient TMS Client\n28 rpm limiter + Backoff + Idempotency"]
    ORCH["Agent Orchestrator\nSafety Guards + State Machine"]
    MASK["PII Masker & Fernet Encryptor\n(pre-LLM & logs)"]
    PRISM["Sarvam Prism\n(System-1 decision assist)"]
    ROUTER["Multi-Provider LLM Router\nSarvam 105B -> Groq -> Gemini"]
    VOICE["Voice Rescue\nSaaras v4 STT + ElevenLabs Flash v2.5 / Bulbul TTS"]
    CLOUD["Cloudinary\nSHA-256 Audio Cache"]
    DB["Supabase PostgreSQL\n(asyncpg + SQLAlchemy 2.0)"]
    BREVO["Brevo Email API\n(opt-in alerts)"]
    EVAL["Exact Eval Hooks\n/api/eval/conversations*"]

    subgraph FE["React 19 + Vite Frontend"]
        OPS["Ops Console\n/home, /overview, /queue, /radar, /evals, /brands"]
        CHAT["Customer Chat Simulator\n(/chat)"]
        HYBRID["Hybrid Demo Metrics Layer\n(mock-data.ts + seeded queue spread)"]
        IDB["Dataset Studio\n(IndexedDB v5 local mode)"]
        SYNC["Cross-Tab Sync\n(BroadcastChannel + localStorage ping)"]
    end

    TMS --> WH --> CLIENT
    POLL <--> CLIENT <--> TMS
    CHAT <--> ORCH
    EVAL <--> ORCH
    VOICE <--> ORCH
    ORCH --> MASK --> PRISM --> ROUTER
    VOICE <--> CLOUD
    ORCH --> DB
    ORCH --> CLIENT
    OPS <--> DB
    OPS <--> ORCH
    OPS -. demo metrics & spread .-> HYBRID
    OPS <-. uploaded mode .-> IDB
    CHAT <--> SYNC <--> OPS
    OPS -. opt-in .-> BREVO
```

---

## AI & Voice Pipeline

| Capability | Primary | Fallback(s) | Notes |
|---|---|---|---|
| **Conversation LLM** | Sarvam `sarvam-105b-conversations` | Groq `qwen/qwen3.8-27b` → Google Gemini `gemini-4-hydrogen` | Circuit-breaker failover via `MultiProviderLlmRouter` (`llm_router.py`) |
| **Decision Assist** | Sarvam `sarvam-prism` | — | System-1 intent/action assist before generation |
| **Translation** | Sarvam `mayura:v1` | — | Multilingual support (`en`, `hinglish`, `hi`, `ta`) |
| **Speech-to-Text (STT)** | Sarvam `saaras:v4` | Browser `SpeechRecognition` dictation in Ops composer | Endpoint: `POST /api/voice/transcribe` |
| **Text-to-Speech (TTS)** | ElevenLabs `eleven_flash_v2_5` | Sarvam `bulbul:v4-flash` (`aayan_hi_conversational`) | Cached on Cloudinary under `SHA-256(language\|text)` in `media_assets` |

---

## Frontend Architecture & Data Modes

Built with **React 19 + Vite 8 + TypeScript + Tailwind CSS v4 + Recharts + Leaflet + Framer Motion + GSAP + Three.js**, proxying `/api/*` to FastAPI (`http://127.0.0.1:8000`) during local dev (`VITE_USE_MOCK=false`), or served statically from `frontend/dist` by FastAPI in production.

### Key Visual Components (`frontend/src/components/`)
| Component | Purpose |
|---|---|
| `spatial-home-view.tsx`, `home-backdrops.tsx`, `wave-grid-background.tsx` | Spatial Home Control Board & animated backdrop layers (Three.js / GSAP) |
| `analytics-bento.tsx`, `race-bar-chart.tsx`, `language-radial-card.tsx`, `rto-trajectory-card.tsx`, `stats-counter.tsx` | Overview Bento grid, brand/city race bars, language radial chart, animated counters, and RTO trajectory curve |
| `queue-board-view.tsx`, `frosted-rail.tsx`, `rescue-pulse-card.tsx` | 5-stage Kanban board view, navigation rail, and live rescue status pulse |
| `depth-carousel.tsx`, `parcel-journey-carousel.tsx` | Interactive 3D depth card carousels (Home / Live Tracking) |
| `voice-rescue-modal.tsx` | Customer ↔ AI Voice Call view with hands-free continuous mic, barge-in, `Confirm & Rescue`, and `Ops Take Over` |
| `target-cursor.tsx`, `theme-toggler.tsx`, `mode-toggle.tsx`, `demo-tour.tsx` | Custom pointer reticle, animated light/dark switcher, and guided spotlight tour |
| `lib/palette.ts` | Centralized semantic color tokens shared across charts, cards, and map overlays |

### Routes (`frontend/src/config/routes.tsx`)
| Path | Page | Purpose |
|---|---|---|
| `/home` | Home Control Board | Customizable drag/resize widget board, Freight ROI hero, AI Desk Guard, Recent NDR Rescues |
| `/overview` | Pilot Overview | RTO Rate Reduction (`W0–W6`), Freight Saved by Brand, 3D/Flat Language Donut, Resolution & Safety Outcomes |
| `/queue` | Rescue Queue | 5-stage Kanban Board + 3-pane Inbox, `Sync TMS`, `+ Test NDR`, `Run AI`, `Voice Call`, `Flag`, `Mark Rescued`, `Take Over / Resume AI`, VoiceBeam dictation |
| `/chat` | Customer Chat | WhatsApp-style live AI simulator with one-click multilingual test prompts, PII badge, `Confirm & Lock`, `Raise Support Ticket`, and live state inspector |
| `/radar` | Live Tracking | Leaflet India hub radar with fake-attempt flags, bottom carousel, detail drawer (matches by pincode, AWB, or city), and **Risk Layer heatmap toggle** |
| `/evals` | Eval Lab (G1) | 300-chat gold scorecard + on-demand **Run Live Eval (20 chats)** button against `sample_conversations.jsonl` |
| `/brands` | Brand Rules (G2) | Per-brand AI tone, `allow_prepaid_switch` toggle, and supported outreach languages |

### Three-Layer Data Strategy (`frontend/src/lib/api.ts`)
1. **Live Operational Flows (Supabase PostgreSQL + TMS + Sarvam AI):**
   - `/queue`, `/chat`, `submitLiveCustomerChat`, `runAiOnShipment`, `submitVoiceTurn`, `toggleTakeover`, `confirmShipmentAction`, `moveShipmentStage`, `syncLiveTms`, `spawnSandboxNdr`, `retryTmsOutbox`, and `runEvalHarness` always hit the real backend endpoints.
2. **Hybrid Demo Metrics Layer (`USE_DEMO_METRICS = true`):**
   - `getKpis`, `getOverviewAnalytics`, `getBrands`, `updateBrand`, `getRadarHotspots`, and `getEvalSummary` serve the curated pilot showcase dataset from `mock-data.ts` (`968` NDRs, `23.8%` pilot RTO, `₹1,16,900` freight saved, `98.5%` SLA, `₹0.21` unit cost, `6` brands, `11` hubs, `300`-chat `93.0%` eval scorecard).
   - **Deterministic Queue Spread (`applyDemoQueueSpread`):** Untouched seeded `DLVSAMPLE*` rows in `AWAITING_INTENT` (no live chat, no `human_takeover`) are distributed deterministically via FNV-1a hash across the 5 Kanban columns (~35% Rescued, ~25% Awaiting Reply, ~18% Confirming, ~14% Escalated, ~8% Closed/STOP) strictly in the frontend display layer. Status filtering runs after the spread so Board, Inbox, and filters stay consistent. Interacting with any shipment adds its AWB to `demoTouchedAwbs`, pinning it to its true live DB state.
   - Brand rule edits in Demo mode update in-memory + `localStorage` overrides cleanly without mutating the 10-brand Supabase table.
3. **Uploaded Dataset Mode (`dataset-db.ts` v5, IndexedDB):**
   - Uploading custom CSV/JSONL files in **Dataset Studio** switches `activeDataSource` to `"uploaded"`, storing parsed bundles locally in IndexedDB so large custom files never pollute Supabase. Overview KPIs, RTO curves, Resolution Mix, Brands, Radar, and Eval stats dynamically recompute from the uploaded dataset, while stateless live AI/Voice endpoints (`/api/chat/live-turn`, `/api/voice/live-turn`) remain available.

### Cross-Tab Sync, Walkthrough & Theming
- **Instant Cross-Tab Sync:** `BroadcastChannel("dellivery-ndr-sync")` + `localStorage` ping keeps `/queue` and `/chat` mirrored across side-by-side browser tabs.
- **Interactive Demo Tour (`demo-tour.tsx`):** 20-step guided spotlight walkthrough covering Home, Overview, Rescue Queue (including `Sync TMS`, `+ Test NDR`, `Run AI`, `Voice Call`, `Flag`, `Mark Rescued`), Customer Chat (`/chat` + quick prompts), Live Tracking (map + Risk Layer toggle), Eval Lab (chart + Run Live Eval), and Brand Rules.
- **Light / Dark Control Tower (`index.css`):** Daylight Desk (warm stone + tangerine) and Dark Control Tower (midnight slate + electric cobalt) with `color-scheme`-aware, thin translucent themed scrollbars applied globally.

---

## Backend API Surface (`backend/app/routes/`)

- **Health & SPA (`main.py`):**
  - `GET /health` — pure in-process liveness probe (`{"status": "ok"}`)
  - Static `/assets` + catch-all SPA serving when `FRONTEND_DIST_DIR` exists
- **Automated Eval Hooks (`eval_hooks.py`, prefix `/api/eval`, gated by `ENABLE_EVAL_HOOKS`):**
  - `POST /api/eval/conversations` — start conversation (`{"awb", "tms_api_key"}`)
  - `POST /api/eval/conversations/{conversation_id}/messages` — send customer turn
- **Operations & Live Agent (`ops.py`, prefix `/api`):**
  - `POST /api/chat/live-turn` — stateless live AI turn (used by Uploaded Dataset mode)
  - `GET /api/ops/providers` · `POST /api/ops/send-email` (opt-in Brevo)
  - `GET /api/kpis` · `GET /api/analytics/overview` · `GET /api/radar/hotspots`
  - `GET /api/shipments` · `GET /api/shipments/{awb}` · `PATCH /api/shipments/{awb}/state`
  - `POST /api/shipments/{awb}/takeover` · `/messages` · `/start-outreach` · `/customer-reply` · `/reminder` · `/confirm` · `/ticket`
  - `GET /api/tms/outbox` · `POST /api/tms/outbox/retry` · `POST /api/tms/sandbox/ndr`
  - `GET /api/brands` · `PATCH /api/brands/{brand_name}`
  - `GET /api/eval/summary` · `POST /api/eval/run`
- **Voice Rescue (`voice.py`, prefix `/api/voice`):**
  - `POST /api/voice/{awb}/turn` — persisted live voice turn (DB-backed)
  - `POST /api/voice/live-turn` — stateless live voice turn (Uploaded Dataset mode)
  - `POST /api/voice/transcribe` — Saaras v4 STT audio transcription
- **TMS Webhooks & Polling (`webhooks.py`, prefix `/api`):**
  - `POST /api/webhooks/tms` · `POST /api/tms/sync` · `POST /api/tms/webhooks/register`

---

## Core Safety & Domain Guarantees
1. **Live AI Generation:** Customer-facing messages (outreach, confirmation, pincode rejection, abuse close, `no_promise`, redirect, reminder) are generated live by `MultiProviderLlmRouter` (`Sarvam 105B → Groq → Gemini`).
2. **Deterministic Guardrails:**
   - **PII Masking (`security.py`):** Phones, emails, UPI, PAN, Aadhaar redacted *before* LLM calls and logs.
   - **Legal `STOP` Bypass:** Immediate `OPTED_OUT` lock + TMS `/opt-out` write-back.
   - **Post-LLM False-Promise Blocker:** Blocks replies promising unauthorized discounts, refunds, or free delivery.
   - **Real Pincode Validation:** 6-digit format check + live TMS `GET /v1/pincodes/{pin}` check before saving addresses.
   - **IST Date Math (`dates.py`):** `[today, today+3]` clamping, Sunday → Monday shift (`Asia/Kolkata`).
   - **Two-Turn Confirmation & Short-Confirm Recovery (`agent.py`, `ops.py`):** Required before mutating TMS writes (`reattempt`, `address`, `payment-mode`, `rto`). In `/api/chat/live-turn`, short confirmations (`ok`, `yes`, `yus`, `haan`, `sahi hai`, `thike`) deterministically lock `RESOLVED` when `pending_action` is complete (or recover an explicit date/slot like `"29 Dec evening"` from recent history on legacy rows), and hedging loops (*"noted your preference, can't promise..."*) are rewritten cleanly instead of stalling in `AWAITING_CONFIRMATION`. Unactionable `no_promise` dataset rows are initialized in `AWAITING_INTENT` rather than `AWAITING_CONFIRMATION`.
   - **Fake-Attempt Detector:** Flags suspected fake/unattempted delivery complaints for the Live Tracking radar map.
3. **Idempotent TMS Write-Backs:** Deterministic SHA-256 `Idempotency-Key`, `tms_outbox_events` ledger, `28 rpm` sliding-window limiter, exponential backoff with jitter, and `429 Retry-After` handling.
4. **Media Caching (Cloudinary):** TTS clips are keyed by `SHA-256(language|text)` in `media_assets` + Cloudinary to eliminate duplicate TTS billing.

---

## Data Model (Supabase PostgreSQL — `backend/app/models.py`)
| Table | Purpose |
|---|---|
| `shipments` | Core NDR state, brand, language, `fake_attempt_flag`, pending action, LLM/voice cost tracking |
| `conversations` | `conversation_id` ↔ `awb`, **Fernet-encrypted `tms_api_key_enc`** |
| `messages` | Masked transcript, sender, channel (`chat`/`voice`), LLM `provider`, Cloudinary `audio_url`, guardrails |
| `shipment_events` | Append-only immutable per-AWB audit timeline |
| `tms_outbox_events` | Idempotent TMS write-back ledger (`idempotency_key` PK) |
| `brand_configs` | Per-brand tone, `allow_prepaid_switch`, supported languages |
| `eval_runs` | Persisted LLM eval harness runs |
| `media_assets` | Cloudinary URL cache for TTS & voice clips |

---

## Runtime, Docker & Keep-Alive Cron
- **Local Windows Backend:** Run via `backend/run_dev.py` (configures `asyncio.SelectorEventLoop` for `asyncpg` TLS stability on Windows with Supabase pooler).
- **Local Frontend:** Run with `VITE_USE_MOCK=false` so Vite proxies `/api` to `http://127.0.0.1:8000` while retaining the hybrid demo metrics layer in `api.ts`.
- **Single-Origin Container (`Dockerfile`):** 2-stage build — `node:22-alpine` builds `frontend/dist` (`VITE_USE_MOCK=false`, including `three` + `gsap`), then `python:3.12-slim` installs `backend/requirements.txt`, copies `backend/`, `data/`, and `frontend/dist`, and serves both `/api/*` and the SPA on `0.0.0.0:${PORT:-8000}`.
- **Render Blueprint (`render.yaml`):** Free-tier Docker Web Service with `healthCheckPath: /health`, `ENABLE_EVAL_HOOKS="true"`, auto-generated `EVAL_KEY_SECRET`, and `sync: false` placeholders for all API secrets.
- **14-Minute Keep-Alive Cron (`.github/workflows/keep-alive.yml`):** Render Free Tier sleeps after 15 minutes of inactivity. A scheduled GitHub Actions workflow (`*/14 * * * *`) pings `GET ${RENDER_SERVICE_URL}/health` to keep the container warm. Pair with a free **UptimeRobot** or **cron-job.org** HTTP monitor (every 10 min) if you want zero cron-jitter guarantees.
