# Dellivery NDR Rescue — Multilingual AI Rescue Agent & Ops Console

> **One unified product for:**
> - **Accio Jobs / India AI Open Round 2** — *Dellivery NDR Rescue: save failed deliveries on WhatsApp*
> - **Sarvam Year-End Hackathon** — *Open Initiative Track*

Replaces Gurugram's manual spreadsheet calling desk (~35% reach, 31% RTO, ₹150–₹200 lost per RTO) with a live **multi-provider AI rescue agent** (`Sarvam 105B` primary + `Groq` & `Gemini` circuit-breaker fallbacks), **Supabase PostgreSQL**, **Cloudinary voice storage**, **Brevo email** (opt-in), **resilient TMS integration**, and a live **Ops Control Tower**.

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Backend** | Python + FastAPI + async `httpx` + Pydantic v2 |
| **Database** | **Supabase PostgreSQL** (`asyncpg` + SQLAlchemy 2.0, PgBouncer pooler safe) |
| **Primary AI** | **Sarvam AI**: `Sarvam 105B` (LLM), `Sarvam Prism` (Decisions API), `Saaras v4` (STT), `Bulbul v4 Flash` (TTS), `Mayura v1` (Translate) |
| **Fallback LLMs** | **Groq** (`llama-3.3-70b-versatile`) → **Google Gemini** (`gemini-2.5-flash`) |
| **Media Storage** | **Cloudinary** (signed REST upload + SHA-256 TTS audio cache) |
| **Email** | **Brevo** (`v3/smtp/email`, wired and ready for opt-in alerts) |
| **Frontend** | React 19 + Vite + TypeScript + Tailwind CSS + Leaflet Hub Radar |

---

## Environment Variables (`backend/.env.example`)
Copy `backend/.env.example` → `backend/.env` and fill in your real keys (**never commit `.env`**):
- `DATABASE_URL` — Supabase PostgreSQL pooler URI
- `SARVAM_API_KEY` — Primary LLM + Prism + Saaras STT + Bulbul TTS
- `GROQ_API_KEY` — Fallback LLM #1
- `GEMINI_API_KEY` — Fallback LLM #2
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` — Audio/media storage
- `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `OPS_ALERT_EMAIL` — Optional transactional email
- `TMS_BASE_URL`, `TMS_API_KEY` — Dellivery TMS Sandbox
- `ENABLE_EVAL_HOOKS=true`, `EVAL_KEY_SECRET` — Eval gating & Fernet encryption

---

## Required Automated Eval Endpoints (Exact Contract)
Enabled when `ENABLE_EVAL_HOOKS=true`:
| Method | Path | Request | Response |
|---|---|---|---|
| `POST` | `/api/eval/conversations` | `{"awb": "...", "tms_api_key": "..."}` | `{"conversation_id": "...", "messages": [{"text": "..."}]}` |
| `POST` | `/api/eval/conversations/{id}/messages` | `{"text": "..."}` | `{"messages": [{"text": "..."}]}` |
| `GET` | `/health` | — | `{"status": "ok"}` |

---

## Quick Start
```bash
# Backend
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1   # or source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env         # add your real keys
uvicorn app.main:app --reload --port 8000

# Frontend
cd ../frontend
npm install
npm run dev                  # VITE_USE_MOCK=false proxies /api -> :8000
```

## Docs
- [docs/discovery.md](./docs/discovery.md) — M1 Discovery note (2 pages)
- [ARCHITECTURE.md](./ARCHITECTURE.md) — System diagram, data model, safety flow
- [frontend/API_CONTRACT.md](./frontend/API_CONTRACT.md) — Frontend ↔ Backend contract

## AI Usage Log
Architecture, scaffolding, tests, and documentation assisted by Antigravity. All endpoints, safety rules, and integrations are verified against live code and test runs.
