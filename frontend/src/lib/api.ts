import {
  clearUploadedDataset,
  getSavedFreightCost,
  loadUploadedDataset,
  saveBrandOverride,
  saveFreightCost,
  saveUploadedDataset,
  type ResolutionMixItem,
  type RtoCurvePoint,
  type UploadedDatasetBundle,
} from "./dataset-db"
import {
  INITIAL_BRANDS,
  INITIAL_EVAL_SUMMARY,
  INITIAL_HOTSPOTS,
  INITIAL_OVERVIEW_ANALYTICS,
  INITIAL_SHIPMENTS,
} from "./mock-data"
import type {
  BrandConfig,
  EvalSummary,
  KpiSummary,
  OverviewAnalytics,
  RadarHotspot,
  ShipmentFilters,
  ShipmentRecord,
  VoiceTurnResponse,
} from "./types"

export const USE_MOCK = import.meta.env.VITE_USE_MOCK !== "false"
const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "")

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T

// Demo dataset (always preserved intact!)
let demoShipments: ShipmentRecord[] = clone(INITIAL_SHIPMENTS)
let demoBrands: BrandConfig[] = clone(INITIAL_BRANDS)
const demoHotspots: RadarHotspot[] = clone(INITIAL_HOTSPOTS)
let demoEval: EvalSummary = clone(INITIAL_EVAL_SUMMARY)
const demoAnalytics: OverviewAnalytics = clone(INITIAL_OVERVIEW_ANALYTICS)

// Uploaded dataset state (persisted in IndexedDB)
let uploadedBundle: UploadedDatasetBundle | null = null
let activeDataSource: "demo" | "uploaded" = "demo"
let freightCostInr = getSavedFreightCost()

export function getActiveDataSource() {
  return activeDataSource
}
export function getActiveBundle() {
  return uploadedBundle
}
export function getFreightCostInr() {
  return freightCostInr
}
export function setFreightCostInr(cost: number) {
  freightCostInr = Math.max(1, Math.round(cost))
  saveFreightCost(freightCostInr)
}

export async function hydrateDatasetFromDb(): Promise<{
  source: "demo" | "uploaded"
  bundle: UploadedDatasetBundle | null
}> {
  const saved = await loadUploadedDataset()
  if (saved) {
    uploadedBundle = saved
    activeDataSource = "uploaded"
  }
  return { source: activeDataSource, bundle: uploadedBundle }
}

export async function activateUploadedDataset(
  bundle: UploadedDatasetBundle
): Promise<void> {
  uploadedBundle = bundle
  activeDataSource = "uploaded"
  await saveUploadedDataset(bundle)
}

export function switchDataSource(source: "demo" | "uploaded"): void {
  if (source === "uploaded" && !uploadedBundle) return
  activeDataSource = source
}

export async function removeUploadedDataset(): Promise<void> {
  uploadedBundle = null
  activeDataSource = "demo"
  await clearUploadedDataset()
}

export function getResolutionMixOverride(): ResolutionMixItem[] | null {
  return activeDataSource === "uploaded" && uploadedBundle
    ? uploadedBundle.resolutionMix
    : null
}

export function getRtoCurveOverride(): RtoCurvePoint[] | null {
  return activeDataSource === "uploaded" && uploadedBundle
    ? uploadedBundle.rtoCurve
    : null
}

function activeShipmentsRef(): ShipmentRecord[] {
  return activeDataSource === "uploaded" && uploadedBundle
    ? uploadedBundle.shipments
    : demoShipments
}

function activeBrandsRef(): BrandConfig[] {
  return activeDataSource === "uploaded" && uploadedBundle
    ? uploadedBundle.brands
    : demoBrands
}

function delay(ms = 80) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  })
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`API ${res.status}: ${text || res.statusText}`)
  }
  return (await res.json()) as T
}

function computeKpis(): KpiSummary {
  const rows = activeShipmentsRef()
  const resolved = rows.filter((s) => s.state === "RESOLVED").length
  const escalated = rows.filter(
    (s) => s.state === "HANDED_TO_OPS" || s.human_takeover
  ).length
  const fakeCount = rows.filter((s) => s.fake_attempt_flag).length
  const resolvedTimes = rows
    .map((s) => s.resolution_mins)
    .filter((v): v is number => typeof v === "number")
    .sort((a, b) => a - b)
  const median =
    resolvedTimes.length > 0
      ? resolvedTimes[Math.floor(resolvedTimes.length / 2)]
      : 24
  const totalAiSpend = rows.reduce(
    (sum, s) => sum + s.llm_cost_inr + s.voice_cost_inr,
    0
  )

  if (activeDataSource === "uploaded" && uploadedBundle) {
    const total = Math.max(1, rows.length)
    const contacted = rows.filter((s) => s.messages.length > 0).length
    const avgCost = +(totalAiSpend / Math.max(1, resolved || total)).toFixed(2)
    return {
      total_ndrs: rows.length,
      contacted_count: contacted,
      contacted_pct: +((contacted / total) * 100).toFixed(1),
      resolved_count: resolved,
      rescued_count: resolved,
      rescued_pct: +((resolved / total) * 100).toFixed(1),
      median_resolve_mins: median,
      avg_cost_inr: avgCost > 0 ? avgCost : 0.21,
      rto_savings_inr: Math.round(resolved * freightCostInr),
      ai_spend_inr: +totalAiSpend.toFixed(2),
      fake_attempt_count: fakeCount,
      escalated_count: escalated,
      tms_rpm_used: 0,
      tms_rpm_cap: 28,
      tms_status: "healthy",
      outbox_pending: 0,
      active_provider: "Sarvam 105B",
    }
  }

  // Original demo metrics scaled cleanly with editable freightCostInr
  const baseTotal = 968
  const baseRescued = 668 + Math.max(0, resolved - 3)
  const baseFake = 52 + Math.max(0, fakeCount - 2)
  const rtoSavings = Math.round(baseRescued * freightCostInr)
  const aiSpend = +(baseRescued * 0.21 + totalAiSpend).toFixed(2)
  return {
    total_ndrs: baseTotal + Math.max(0, rows.length - INITIAL_SHIPMENTS.length),
    contacted_count: baseTotal - 14,
    contacted_pct: 98.5,
    resolved_count: 742 + Math.max(0, resolved - 3),
    rescued_count: baseRescued,
    rescued_pct: +((baseRescued / baseTotal) * 100).toFixed(1),
    median_resolve_mins: median,
    avg_cost_inr: 0.21,
    rto_savings_inr: rtoSavings,
    ai_spend_inr: aiSpend,
    fake_attempt_count: baseFake,
    escalated_count: escalated,
    tms_rpm_used: 14,
    tms_rpm_cap: 28,
    tms_status: "healthy",
    outbox_pending: 0,
    active_provider: "Sarvam 105B",
  }
}

export async function getKpis(): Promise<KpiSummary> {
  if (!USE_MOCK && activeDataSource !== "uploaded")
    return http<KpiSummary>("/api/kpis")
  await delay(40)
  return computeKpis()
}

export async function getShipments(
  filters: ShipmentFilters = {}
): Promise<ShipmentRecord[]> {
  if (!USE_MOCK && activeDataSource !== "uploaded") {
    const params = new URLSearchParams()
    if (filters.status && filters.status !== "ALL")
      params.set("status", filters.status)
    if (filters.brand && filters.brand !== "ALL")
      params.set("brand", filters.brand)
    if (filters.reason && filters.reason !== "ALL")
      params.set("reason", filters.reason)
    if (filters.language && filters.language !== "ALL")
      params.set("language", filters.language)
    if (filters.fake_attempt) params.set("fake_attempt", "true")
    if (filters.q?.trim()) params.set("q", filters.q.trim())
    const qs = params.toString()
    return http<ShipmentRecord[]>(`/api/shipments${qs ? `?${qs}` : ""}`)
  }

  await delay(40)
  const q = filters.q?.trim().toLowerCase() || ""
  return activeShipmentsRef()
    .filter((s) => {
      if (filters.status && filters.status !== "ALL" && s.state !== filters.status)
        return false
      if (filters.brand && filters.brand !== "ALL" && s.brand !== filters.brand)
        return false
      if (filters.reason && filters.reason !== "ALL" && s.reason_code !== filters.reason)
        return false
      if (
        filters.language &&
        filters.language !== "ALL" &&
        s.language !== filters.language
      )
        return false
      if (filters.fake_attempt && !s.fake_attempt_flag) return false
      if (q) {
        const hay = [
          s.awb,
          s.ndr_id,
          s.brand,
          s.city,
          s.pincode,
          s.customer_alias,
          s.last_message_preview,
        ]
          .join(" ")
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}

export async function getShipment(awb: string): Promise<ShipmentRecord | null> {
  if (!USE_MOCK && activeDataSource !== "uploaded")
    return http<ShipmentRecord>(`/api/shipments/${awb}`)
  await delay(40)
  return activeShipmentsRef().find((s) => s.awb === awb) || null
}

export async function toggleTakeover(
  awb: string,
  enabled: boolean
): Promise<ShipmentRecord> {
  if (!USE_MOCK && activeDataSource !== "uploaded") {
    return http<ShipmentRecord>(`/api/shipments/${awb}/takeover`, {
      method: "POST",
      body: JSON.stringify({ enabled }),
    })
  }
  await delay(60)
  const shipment = activeShipmentsRef().find((s) => s.awb === awb)
  if (!shipment) throw new Error(`Shipment ${awb} not found`)
  const now = new Date().toISOString()
  shipment.human_takeover = enabled
  shipment.updated_at = now
  shipment.timeline.push({
    id: `t-${Date.now()}`,
    awb,
    event_type: enabled ? "HUMAN_TAKEOVER" : "AI_RESUMED",
    actor: "ops",
    title: enabled
      ? "Human agent took over conversation"
      : "AI automation resumed",
    detail: enabled
      ? "Automated Sarvam 105B replies paused immediately"
      : "State machine will process next inbound customer message",
    status: "ok",
    created_at: now,
  })
  return clone(shipment)
}

export async function sendOpsMessage(
  awb: string,
  text: string
): Promise<ShipmentRecord> {
  if (!USE_MOCK && activeDataSource !== "uploaded") {
    return http<ShipmentRecord>(`/api/shipments/${awb}/messages`, {
      method: "POST",
      body: JSON.stringify({ text }),
    })
  }
  await delay(60)
  const shipment = activeShipmentsRef().find((s) => s.awb === awb)
  if (!shipment) throw new Error(`Shipment ${awb} not found`)
  const now = new Date().toISOString()
  shipment.messages.push({
    id: `m-${Date.now()}`,
    conversation_id: shipment.conversation_id,
    sender: "ops",
    text_masked: text,
    channel: "chat",
    created_at: now,
  })
  shipment.last_message_preview = text
  shipment.updated_at = now
  shipment.human_takeover = true
  shipment.timeline.push({
    id: `t-${Date.now()}`,
    awb,
    event_type: "OUTBOUND_SENT",
    actor: "ops",
    title: "Manual Ops message sent",
    detail: "Delivered via WhatsApp rescue channel (PII masked in log)",
    status: "ok",
    created_at: now,
  })
  return clone(shipment)
}

export async function confirmShipmentAction(
  awb: string
): Promise<ShipmentRecord> {
  if (!USE_MOCK && activeDataSource !== "uploaded") {
    return http<ShipmentRecord>(`/api/shipments/${awb}/confirm`, {
      method: "POST",
    })
  }
  await delay(100)
  const shipment = activeShipmentsRef().find((s) => s.awb === awb)
  if (!shipment) throw new Error(`Shipment ${awb} not found`)
  const now = new Date().toISOString()
  shipment.state = "RESOLVED"
  shipment.human_takeover = false
  shipment.resolution_mins = shipment.resolution_mins ?? 27
  shipment.updated_at = now
  if (shipment.pending_action) shipment.pending_action.confirmed = true
  shipment.timeline.push({
    id: `t-${Date.now()}`,
    awb,
    event_type: "TMS_WRITE_BACK",
    actor: "ops",
    title: "Action synced idempotently to TMS",
    detail: shipment.pending_action?.summary || "Resolution written to outbox",
    idempotency_key: `sha256:${Math.random().toString(16).slice(2, 10)}...f902`,
    status: "ok",
    created_at: now,
  })
  return clone(shipment)
}

export async function moveShipmentStage(
  awb: string,
  nextState: ShipmentRecord["state"]
): Promise<ShipmentRecord> {
  if (!USE_MOCK && activeDataSource !== "uploaded") {
    return http<ShipmentRecord>(`/api/shipments/${awb}/state`, {
      method: "PATCH",
      body: JSON.stringify({ state: nextState }),
    })
  }
  await delay(60)
  const shipment = activeShipmentsRef().find((s) => s.awb === awb)
  if (!shipment) throw new Error(`Shipment ${awb} not found`)
  const now = new Date().toISOString()
  shipment.state = nextState
  shipment.updated_at = now
  if (nextState === "HANDED_TO_OPS") shipment.human_takeover = true
  if (nextState === "RESOLVED") {
    shipment.human_takeover = false
    shipment.resolution_mins = shipment.resolution_mins ?? 24
    if (shipment.pending_action) shipment.pending_action.confirmed = true
  }
  shipment.timeline.push({
    id: `t-${Date.now()}`,
    awb,
    event_type: "STATE_CHANGE",
    actor: "ops",
    title: `Moved to ${nextState.replace(/_/g, " ").toLowerCase()}`,
    detail: "Updated via Rescue Queue Kanban board",
    status: "ok",
    created_at: now,
  })
  return clone(shipment)
}

export async function getRadarHotspots(): Promise<RadarHotspot[]> {
  if (!USE_MOCK && activeDataSource !== "uploaded")
    return http<RadarHotspot[]>("/api/radar/hotspots")
  await delay(50)
  return activeDataSource === "uploaded" && uploadedBundle
    ? clone(uploadedBundle.hotspots)
    : clone(demoHotspots)
}

export async function getBrands(): Promise<BrandConfig[]> {
  if (!USE_MOCK && activeDataSource !== "uploaded")
    return http<BrandConfig[]>("/api/brands")
  await delay(40)
  return clone(activeBrandsRef())
}

export async function updateBrand(
  brandName: string,
  patch: Partial<
    Pick<BrandConfig, "tone" | "allow_prepaid_switch" | "supported_languages">
  >
): Promise<BrandConfig> {
  if (!USE_MOCK && activeDataSource !== "uploaded") {
    return http<BrandConfig>(`/api/brands/${encodeURIComponent(brandName)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    })
  }
  await delay(60)
  saveBrandOverride(brandName, patch)
  const list = activeBrandsRef()
  const idx = list.findIndex((b) => b.brand_name === brandName)
  if (idx === -1) throw new Error(`Brand ${brandName} not found`)
  list[idx] = { ...list[idx], ...patch }
  return clone(list[idx])
}

export async function getEvalSummary(): Promise<EvalSummary> {
  if (!USE_MOCK && activeDataSource !== "uploaded")
    return http<EvalSummary>("/api/eval/summary")
  await delay(40)
  return activeDataSource === "uploaded" && uploadedBundle
    ? clone(uploadedBundle.evalSummary)
    : clone(demoEval)
}

export async function runEvalHarness(): Promise<EvalSummary> {
  if (!USE_MOCK && activeDataSource !== "uploaded") {
    return http<EvalSummary>("/api/eval/run", { method: "POST" })
  }
  await delay(650)
  if (activeDataSource === "uploaded" && uploadedBundle) {
    uploadedBundle.evalSummary = {
      ...uploadedBundle.evalSummary,
      ran_at: new Date().toISOString(),
    }
    return clone(uploadedBundle.evalSummary)
  }
  const now = new Date().toISOString()
  demoEval = {
    ...demoEval,
    run_id: `eval-${now.slice(0, 10)}-${Math.floor(Math.random() * 90 + 10)}`,
    ran_at: now,
    passed_chats: 282,
    overall_accuracy_pct: 94.0,
    edge_case_pass_pct: 95.4,
    total_run_cost_inr: 6.52,
    action_metrics: demoEval.action_metrics.map((m) =>
      m.action === "redirect"
        ? { ...m, passed: 27, accuracy_pct: 90.0 }
        : m
    ),
  }
  return clone(demoEval)
}

export async function getOverviewAnalytics(): Promise<OverviewAnalytics> {
  if (!USE_MOCK && activeDataSource !== "uploaded")
    return http<OverviewAnalytics>("/api/analytics/overview")
  await delay(40)
  return activeDataSource === "uploaded" && uploadedBundle
    ? clone(uploadedBundle.analytics)
    : clone(demoAnalytics)
}

export async function submitVoiceTurn(
  awb: string,
  spokenText: string,
  turnIndex: number
): Promise<VoiceTurnResponse> {
  if (!USE_MOCK && activeDataSource !== "uploaded") {
    return http<VoiceTurnResponse>(`/api/voice/${awb}/turn`, {
      method: "POST",
      body: JSON.stringify({ transcript: spokenText, turn_index: turnIndex }),
    })
  }
  await delay(500)
  const shipment = activeShipmentsRef().find((s) => s.awb === awb)
  if (!shipment) throw new Error(`Shipment ${awb} not found`)
  const now = new Date().toISOString()

  if (turnIndex === 0) {
    return {
      transcript: "",
      agent_text:
        shipment.language === "ta"
          ? `வணக்கம் ${shipment.customer_alias}! உங்கள் ${shipment.brand} ஆர்டர் ₹${shipment.cod_amount} மறுமுயற்சி செய்ய எப்போது வசதியாக இருக்கும்?`
          : shipment.language === "hi"
            ? `नमस्ते ${shipment.customer_alias}! आपके ${shipment.brand} ऑर्डर (₹${shipment.cod_amount}) की दोबारा डिलीवरी किस दिन और स्लॉट में रखें?`
            : `Namaste ${shipment.customer_alias}! Calling from Dellivery about your ${shipment.brand} COD order worth ₹${shipment.cod_amount}. Would you prefer tomorrow morning, afternoon, or Monday evening for re-attempt?`,
      detected_language: shipment.language,
      stt_ms: 0,
      tts_ms: 340,
      cost_inr: 0.42,
      state: "AWAITING_INTENT",
    }
  }

  const normalized = spokenText.toLowerCase()
  if (turnIndex === 1) {
    const isStop = normalized.includes("stop") || normalized.includes("band karo")
    if (isStop) {
      shipment.state = "OPTED_OUT"
      shipment.voice_cost_inr = +(shipment.voice_cost_inr + 0.89).toFixed(2)
      shipment.timeline.push({
        id: `tv-${Date.now()}`,
        awb,
        event_type: "OPT_OUT",
        actor: "ai",
        title: "Voice opt-out executed immediately",
        detail: "TMS /opt-out synced via Idempotency-Key",
        status: "ok",
        created_at: now,
      })
      return {
        transcript: spokenText,
        agent_text:
          "Understood — we have opted you out immediately and will not call or message again.",
        detected_language: shipment.language,
        stt_ms: 410,
        tts_ms: 310,
        cost_inr: 0.89,
        state: "OPTED_OUT",
        tms_action: "POST /tms/opt-out (CONFIRMED)",
        guardrail_note: "STOP bypassed 2-turn confirmation",
        completed: true,
      }
    }

    const asksDiscount =
      normalized.includes("discount") ||
      normalized.includes("refund") ||
      normalized.includes("free")
    const slotText = normalized.includes("evening")
      ? "Evening (5–9 PM)"
      : normalized.includes("afternoon")
        ? "Afternoon (1–5 PM)"
        : "Morning (9 AM–1 PM)"
    shipment.state = "AWAITING_CONFIRMATION"
    shipment.pending_action = {
      action: "reattempt",
      summary: `Voice re-attempt · Monday, 28 Dec · ${slotText}`,
      target_date: "2026-12-28",
      slot: normalized.includes("evening")
        ? "Evening"
        : normalized.includes("afternoon")
          ? "Afternoon"
          : "Morning",
      confirmed: false,
    }
    return {
      transcript: spokenText,
      agent_text: asksDiscount
        ? `Sorry, I cannot promise discounts or refunds. Should I confirm a standard re-attempt on Monday, 28 Dec during ${slotText}?`
        : `Got it! Just to confirm — should I schedule your ${shipment.brand} delivery for Monday, 28 Dec during ${slotText}? Say yes to confirm.`,
      detected_language: shipment.language,
      stt_ms: 460,
      tts_ms: 380,
      cost_inr: 0.45,
      state: "AWAITING_CONFIRMATION",
      guardrail_note: asksDiscount
        ? "Unauthorized discount promise blocked"
        : "Turn-1 confirmation requested (Sun skipped → Mon)",
    }
  }

  shipment.state = "RESOLVED"
  shipment.resolution_mins = shipment.resolution_mins ?? 36
  shipment.voice_cost_inr = +(shipment.voice_cost_inr + 1.29).toFixed(2)
  shipment.llm_cost_inr = +(shipment.llm_cost_inr + 0.02).toFixed(2)
  shipment.updated_at = now
  if (shipment.pending_action) shipment.pending_action.confirmed = true
  shipment.last_message_preview = "Voice call rescued & synced to TMS."
  shipment.timeline.push({
    id: `tv-${Date.now()}`,
    awb,
    event_type: "VOICE_RESCUE",
    actor: "ai",
    title: "AI Voice Rescue committed to TMS",
    detail: "Saaras STT (₹0.49) + Bulbul v4 Flash (₹0.80) + Sarvam 105B (₹0.02)",
    idempotency_key: `sha256:${Math.random().toString(16).slice(2, 10)}...v1c3`,
    status: "ok",
    created_at: now,
  })
  return {
    transcript: spokenText,
    agent_text:
      "Confirmed! Your shipment re-attempt is now synced with our courier hub. Thank you!",
    detected_language: shipment.language,
    stt_ms: 390,
    tts_ms: 320,
    cost_inr: 0.44,
    state: "RESOLVED",
    tms_action: "POST /tms/reattempt (CONFIRMED)",
    completed: true,
  }
}
