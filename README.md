# Dellivery NDR Rescue — Multilingual AI Rescue Agent & Ops Console

> **One unified product for:**
> - **Accio Jobs / India AI Open Round 2** — *Dellivery NDR Rescue: save failed deliveries on WhatsApp*
> - **Sarvam Year-End Hackathon** — *Open Initiative Track*

Replaces Gurugram's manual spreadsheet calling desk (~35% reach, 31% RTO, ₹150–₹200 lost per RTO) with a live **multi-provider AI rescue agent** (`Sarvam 105B` primary → `Groq` → `Gemini`), **low-latency Voice Rescue** (`ElevenLabs Flash v2.5` primary → `Sarvam Bulbul v4 Flash` fallback + `Saaras v4` STT), **Supabase PostgreSQL**, **Cloudinary audio cache**, **Brevo email** (opt-in), **resilient TMS integration**, and a **React 19 Ops Control Tower**.

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Backend** | Python 3.12 + FastAPI + async `httpx` + Pydantic v2 + `GZipMiddleware` |
| **Database** | **Supabase PostgreSQL** (`asyncpg` + SQLAlchemy 2.0, PgBouncer `:6543` / session `:5432` safe) |
| **Primary AI** | **Sarvam AI**: `sarvam-105b-conversations` (LLM), `sarvam-prism` (System-1 `noul` checks), `saaras:v4` (STT), `bulbul:v4-flash` (`aayan_hi_conversational` fallback TTS), `mayura:v1` (Translate) |
| **Fallback LLMs** | **Groq** (`qwen/qwen3.8-27b`) → **Google Gemini** (`gemini-4-hydrogen` Interactions API) |
| **Voice TTS** | **ElevenLabs Flash v2.5** (`eleven_flash_v2_5`, MP3 primary) → **Sarvam Bulbul v4 Flash** (WAV fallback) |
| **Media & Email** | **Cloudinary** (signed REST upload + SHA-256 TTS cache) · **Brevo** (opt-in alerts) |
| **Frontend** | React 19 + Vite 8 + TypeScript + Tailwind CSS v4 + Recharts + Leaflet + Framer Motion + GSAP + Three.js |
| **Deployment** | Single-origin **Docker** (`Dockerfile`) on **Render** (`render.yaml`) + 14-min keep-alive cron (`.github/workflows/keep-alive.yml`) |

---

## Environment Variables
Copy `backend/.env.example` → `backend/.env` for local dev (**never commit `.env`**). Set the same keys in Render:

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | Yes | Supabase PostgreSQL URI (`:5432` session pooler or `:6543` PgBouncer) |
| `TMS_BASE_URL` | Yes | `https://d2fx6o52qv8n2b.cloudfront.net` |
| `TMS_API_KEY` | Yes | Dellivery TMS Sandbox API key |
| `TMS_MAX_RPM` | No | Default `28` (under TMS `30 rpm` cap) |
| `ENABLE_EVAL_HOOKS` | Yes (prod) | `true` to enable automated grader `/api/eval/conversations*` |
| `EVAL_KEY_SECRET` | Yes (prod) | Fernet secret for encrypting per-conversation `tms_api_key` at rest (auto-generated on Render) |
| `SARVAM_API_KEY` | Yes | Primary LLM (`sarvam-105b-conversations`), Prism, Saaras STT, Bulbul fallback TTS |
| `GROQ_API_KEY` | Recommended | Fallback LLM #1 (`qwen/qwen3.8-27b`) |
| `GEMINI_API_KEY` | Recommended | Fallback LLM #2 (`gemini-4-hydrogen`) |
| `ELEVENLABS_API_KEY` | Recommended | Low-latency primary TTS (`eleven_flash_v2_5`) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Optional | Audio caching & voice clip storage |
| `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `OPS_ALERT_EMAIL` | Optional | Transactional ops email alerts |
| `SEED_ON_STARTUP` | No | `true` seeds default pilot dataset when DB is empty |

---

## Required Automated Eval Endpoints (Exact Contract)
Enabled when `ENABLE_EVAL_HOOKS=true`:

| Method | Path | Request | Response |
|---|---|---|---|
| `POST` | `/api/eval/conversations` | `{"awb": "...", "tms_api_key": "..."}` | `{"conversation_id": "...", "messages": [{"text": "..."}]}` |
| `POST` | `/api/eval/conversations/{id}/messages` | `{"text": "..."}` | `{"messages": [{"text": "..."}]}` |
| `GET` | `/health` | — | `{"status": "ok"}` |

---

## Local Quick Start
```bash
# 1. Backend (Windows uses run_dev.py for asyncpg SelectorEventLoop stability)
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1   # Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env         # fill in your keys
python run_dev.py            # or: uvicorn app.main:app --reload --port 8000

# 2. Frontend (dev server with /api proxy -> :8000)
cd ../frontend
npm install
npm run dev

# 3. Single-origin production build check
npm run build                # outputs frontend/dist served by FastAPI
```

### Tests
```bash
cd backend
pytest tests -q              # 16 unit tests (agent, dates, eval hooks, security, TMS client)
```

---

## Production Deploy (Single-Service Docker on Render)
`Dockerfile` uses a 2-stage build:
1. **`node:22-alpine`** installs `frontend/package*.json` and builds `frontend/dist` (`VITE_USE_MOCK=false`).
2. **`python:3.12-slim`** installs `backend/requirements.txt`, copies `backend/`, `data/`, and `frontend/dist`, and serves **both** `/api/*` and the React SPA from one origin via `uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}`.

### Keep-Alive Cron (Prevents Render Free Tier Sleep)
Render Free Tier sleeps after 15 minutes of inactivity. This repo includes [`.github/workflows/keep-alive.yml`](./.github/workflows/keep-alive.yml), which pings `GET /health` every **14 minutes** (`*/14 * * * *`).
- Set **`RENDER_SERVICE_URL`** in **GitHub → Settings → Secrets and variables → Actions → Variables** (e.g., `https://dellivery-ndr-rescue.onrender.com`).
- For zero-jitter exact pings (GitHub Actions cron can drift by a few minutes), pair it with a free **UptimeRobot** or **cron-job.org** HTTP monitor hitting `https://<your-app>.onrender.com/health` every **10 minutes**.

---

## Docs
- [docs/discovery.md](./docs/discovery.md) — M1 Discovery note (2 pages)
- [ARCHITECTURE.md](./ARCHITECTURE.md) — Full system diagram, frontend & backend modules, safety guards, data model, deployment & keep-alive
- [frontend/API_CONTRACT.md](./frontend/API_CONTRACT.md) — Frontend ↔ Backend API contract

## AI Usage Log
Architecture, implementation, tests, and documentation assisted by Antigravity. All endpoints, safety rules, performance optimizations, and integrations are verified against live code and test runs.
