# Frontend ↔ Backend API Contract (Dellivery NDR Rescue)

The Vite frontend compiles into FastAPI `/static` and calls **relative `/api/...` paths** (zero CORS in production; Vite dev proxy forwards `/api` → `http://127.0.0.1:8000`).

Toggle between built-in mock data and your FastAPI backend in `frontend/.env.local`:

```env
VITE_USE_MOCK=false
```

---

## Endpoints Expected by the Frontend

| Method | Path | Response / Body |
|---|---|---|
| `GET` | `/api/kpis` | `KpiSummary` (counts, `rescued_pct`, `median_resolve_mins`, `avg_cost_inr`, `rto_savings_inr`, `ai_spend_inr`, `fake_attempt_count`, `escalated_count`, `tms_rpm_used`, `tms_rpm_cap`, `tms_status`, `active_provider`) |
| `GET` | `/api/shipments?status=&brand=&reason=&language=&fake_attempt=&q=` | `ShipmentRecord[]` (includes `messages[]` and immutable `timeline[]`) |
| `GET` | `/api/shipments/{awb}` | `ShipmentRecord` |
| `POST` | `/api/shipments/{awb}/takeover` | Body: `{ "enabled": true \| false }` → updated `ShipmentRecord` |
| `POST` | `/api/shipments/{awb}/messages` | Body: `{ "text": "..." }` → updated `ShipmentRecord` |
| `POST` | `/api/shipments/{awb}/confirm` | Executes pending TMS write-back idempotently → updated `ShipmentRecord` |
| `GET` | `/api/analytics/overview` | `OverviewAnalytics` (`rto_trend`, `reason_breakdown`, `language_split`, `reach_comparison`) |
| `GET` | `/api/radar/hotspots` | `RadarHotspot[]` (`pincode`, `city`, `hub_name`, `lat`, `lon`, `healthy_count`, `active_count`, `fake_count`, `rto_rate_pct`, `severity`, `awbs[]`) |
| `GET` | `/api/brands` | `BrandConfig[]` |
| `PATCH` | `/api/brands/{brand_name}` | Body: partial `{ tone, allow_prepaid_switch, supported_languages }` → updated `BrandConfig` |
| `GET` | `/api/eval/summary` | `EvalSummary` |
| `POST` | `/api/eval/run` | Runs 300-chat harness → returns updated `EvalSummary` |
| `POST` | `/api/voice/{awb}/turn` | Body: `{ transcript, turn_index }` → `VoiceTurnResponse` (`transcript`, `agent_text`, `detected_language`, `stt_ms`, `tts_ms`, `cost_inr`, `state`, `tms_action?`, `guardrail_note?`, `completed?`) |

All TypeScript interfaces live verbatim in [`src/lib/types.ts`](./src/lib/types.ts).

## FastAPI Integration Tip
Copy `frontend/dist/*` into FastAPI's `static/` directory, mount `/assets` with `StaticFiles`, and serve `index.html` as the SPA fallback for non-`/api/*` routes.

## Reminders for Backend Alignment
1. Store `tms_api_key` encrypted (not hash-only) so Turn 2 eval write-backs can authenticate.
2. Add an append-only `shipment_events` table for the per-AWB Audit Timeline.
3. Run all date/Sunday-skipping math explicitly in `Asia/Kolkata` (IST).
4. Make `GET /health` pure in-process (no DB query) for Render/UptimeRobot keep-alive.
