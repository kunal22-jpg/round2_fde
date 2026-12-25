# Architecture — Dellivery NDR Rescue

A production-ready, multilingual NDR rescue platform combining a **deterministic safety & TMS state machine** with a **live multi-provider LLM router** (`Sarvam 105B → Groq → Gemini`), **Supabase PostgreSQL**, **Cloudinary media storage**, and **Brevo email** (opt-in).

## System Diagram

```mermaid
flowchart LR
    TMS["Dellivery TMS Sandbox\n(30 rpm, flaky 5xx, Idempotency-Key)"]
    WH["Webhook Receiver\nPOST /api/webhooks/tms"]
    POLL["Paginated Poller\nGET /v1/ndr?page=N"]
    CLIENT["Resilient TMS Client\n28 rpm limiter + Backoff + Idempotency"]
    ORCH["Agent Orchestrator\nZero hardcoded replies + Safety Guards"]
    MASK["PII Masker & Fernet Encryptor\n(pre-LLM & logs)"]
    ROUTER["Multi-Provider LLM Router\nSarvam 105B -> Groq -> Gemini"]
    PRISM["Sarvam Prism\n(System-1 decision assist)"]
    VOICE["Voice Rescue\nSaaras STT + Bulbul v4 Flash TTS"]
    CLOUD["Cloudinary\nAudio Cache & Media Storage"]
    DB["Supabase PostgreSQL\n(asyncpg + SQLAlchemy 2.0)"]
    BREVO["Brevo Email API\n(opt-in alerts)"]
    OPS["React Ops Console\n(Queue, Radar, Evals, Brands)"]
    CHAT["WhatsApp Simulator\n(/chat)"]
    EVAL["Exact Eval Hooks\n/api/eval/conversations*"]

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
    OPS -. opt-in .-> BREVO
```

## Core Guarantees
1. **Zero Hardcoded Conversational Replies:** Every customer-facing message (outreach, confirmation, pincode rejection, abuse close, `no_promise`, redirect, reminder) is generated live by `MultiProviderLlmRouter` (`Sarvam 105B` primary → `Groq` fallback → `Gemini` fallback).
2. **Deterministic Safety & Domain Guardrails:**
   - **PII Masking (`security.py`):** Phones, emails, UPI, PAN, Aadhaar redacted *before* LLM calls and logs.
   - **Legal `STOP` Bypass:** Immediate `OPTED_OUT` lock + TMS `/opt-out` write-back.
   - **Post-LLM False-Promise Blocker:** Re-prompts/blocks any reply promising discounts, refunds, or free delivery.
   - **Real Pincode Check:** 6-digit validation + live `GET /v1/pincodes/{pin}` before saving addresses.
   - **Explicit IST Date Math:** `[today, today+3]` clamping, Sunday → Monday shift (`Asia/Kolkata`).
   - **Two-Turn Confirmation:** Required before any mutating TMS write (`reattempt`, `address`, `payment-mode`, `rto`).
   - **"Jhootha Delivery Pakdo" Detector:** Flags fake/unattempted delivery complaints for the Ops Radar map.
3. **Idempotent TMS Write-Backs:** Deterministic SHA-256 `Idempotency-Key` + `tms_outbox_events` table + `28 rpm` per-key sliding-window limiter + retries with jitter + `429 Retry-After`.
4. **Media Caching (Cloudinary):** Bulbul TTS clips are hashed (`SHA-256(language|text)`) and cached in `media_assets` + Cloudinary to eliminate duplicate TTS billing.

## Data Model (Supabase PostgreSQL)
| Table | Purpose |
|---|---|
| `shipments` | Core NDR state, brand, language, `fake_attempt_flag`, pending action, LLM/voice cost tracking |
| `conversations` | `conversation_id` ↔ `awb`, **Fernet-encrypted `tms_api_key_enc`** |
| `messages` | Masked transcript, sender, channel (`chat`/`voice`), LLM `provider`, Cloudinary `audio_url`, guardrails |
| `shipment_events` | Append-only immutable per-AWB audit timeline |
| `tms_outbox_events` | Idempotent TMS write-back ledger (`idempotency_key` PK) |
| `brand_configs` | Per-brand tone, `allow_prepaid_switch`, supported languages |
| `eval_runs` | Persisted LLM eval harness runs |
| `media_assets` | Cloudinary URL cache for Bulbul TTS & Saaras voice clips |
