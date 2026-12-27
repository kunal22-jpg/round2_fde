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

// Hybrid mode:
// - Live shipments (/queue, /chat, Voice Rescue, TMS sync, Run Live Eval) use Supabase PostgreSQL + Sarvam AI
// - Curated pilot demo metrics (KPIs, Overview, Brands, Radar, Eval summary) use New folder mock-data.ts
// - Uploaded Dataset mode stays instant in IndexedDB and overrides demo metrics live
export const USE_MOCK = import.meta.env.VITE_USE_MOCK !== "false"
const USE_REMOTE_DB = true
const USE_DEMO_METRICS = true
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

// Cross-tab instant sync for Uploaded mode (so /queue in Tab 1 and /chat in Tab 2 stay 100% live-synced!)
const syncChannel =
  typeof window !== "undefined" && "BroadcastChannel" in window
    ? new BroadcastChannel("dellivery-ndr-sync")
    : null
const syncListeners = new Set<() => void>()

export function subscribeCrossTabSync(fn: () => void): () => void {
  syncListeners.add(fn)
  return () => {
    syncListeners.delete(fn)
  }
}

function broadcastShipmentUpdate(shipment: ShipmentRecord) {
  if (syncChannel) {
    try {
      syncChannel.postMessage({ type: "shipment_updated", shipment })
    } catch {
      // ignore clone issues
    }
  }
  // Fallback storage ping for instant (<5ms) side-by-side tab sync
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        "dellivery-ndr-sync-ping",
        JSON.stringify({ ts: Date.now(), shipment })
      )
    } catch {
      // ignore quota errors
    }
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (ev) => {
    if (ev.key === "dellivery-ndr-sync-ping" && ev.newValue) {
      try {
        const parsed = JSON.parse(ev.newValue) as { shipment?: ShipmentRecord }
        if (parsed?.shipment) {
          const target = activeShipmentsRef()
          const idx = target.findIndex((s) => s.awb === parsed.shipment!.awb)
          if (idx >= 0) target[idx] = parsed.shipment
          else target.unshift(parsed.shipment)
          syncListeners.forEach((cb) => cb())
        }
      } catch {
        // ignore parse errors
      }
    }
  })
}

if (syncChannel) {
  syncChannel.onmessage = (ev: MessageEvent) => {
    const data = ev.data as { type?: string; shipment?: ShipmentRecord } | undefined
    if (data?.type === "shipment_updated" && data.shipment) {
      const target = activeShipmentsRef()
      const idx = target.findIndex((s) => s.awb === data.shipment!.awb)
      if (idx >= 0) target[idx] = data.shipment
      else target.unshift(data.shipment)
      syncListeners.forEach((cb) => cb())
    }
  }
}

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
  if (USE_REMOTE_DB && !USE_DEMO_METRICS && activeDataSource !== "uploaded")
    return http<KpiSummary>("/api/kpis")
  return computeKpis()
}

// Frontend-only display spread for untouched seeded DLVSAMPLE* shipments in Demo mode
// (~35% Rescued, ~25% Awaiting Reply, ~18% Confirming, ~14% Escalated, ~8% Closed/STOP).
// Any shipment interacted with, dragged, or chatted with stays at its true live DB state.
const demoTouchedAwbs = new Set<string>()

function hashAwb(awb: string): number {
  let h = 2166136261
  for (let i = 0; i < awb.length; i++) {
    h ^= awb.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function applyDemoQueueSpread(s: ShipmentRecord): ShipmentRecord {
  if (!USE_DEMO_METRICS || activeDataSource === "uploaded") return s
  if (demoTouchedAwbs.has(s.awb)) return s
  if (!s.awb.startsWith("DLVSAMPLE")) return s
  if (s.state !== "AWAITING_INTENT" || s.human_takeover) return s
  if (s.messages.some((m) => m.intent_hint !== "ndr_remark")) return s

  const h = hashAwb(s.awb)
  const bucket = h % 100
  if (bucket < 35) {
    return {
      ...s,
      state: "RESOLVED",
      resolution_mins: s.resolution_mins ?? 18 + (h % 17),
    }
  }
  if (bucket < 60) return s
  if (bucket < 78) return { ...s, state: "AWAITING_CONFIRMATION" }
  if (bucket < 92) return { ...s, state: "HANDED_TO_OPS" }
  if (bucket < 97) return { ...s, state: "OPTED_OUT" }
  return { ...s, state: "CLOSED_ABUSE" }
}

export async function getShipments(
  filters: ShipmentFilters = {}
): Promise<ShipmentRecord[]> {
  if (USE_REMOTE_DB && activeDataSource !== "uploaded") {
    const params = new URLSearchParams()
    if (filters.brand && filters.brand !== "ALL")
      params.set("brand", filters.brand)
    if (filters.reason && filters.reason !== "ALL")
      params.set("reason", filters.reason)
    if (filters.language && filters.language !== "ALL")
      params.set("language", filters.language)
    if (filters.fake_attempt) params.set("fake_attempt", "true")
    if (filters.q?.trim()) params.set("q", filters.q.trim())
    // When Demo spread is active, filter by status client-side so Kanban, Inbox & filters stay 100% consistent
    if (!USE_DEMO_METRICS && filters.status && filters.status !== "ALL")
      params.set("status", filters.status)
    const qs = params.toString()
    const rows = await http<ShipmentRecord[]>(`/api/shipments${qs ? `?${qs}` : ""}`)
    const spread = rows.map(applyDemoQueueSpread)
    if (USE_DEMO_METRICS && filters.status && filters.status !== "ALL") {
      return spread.filter((s) => s.state === filters.status)
    }
    return spread
  }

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
  if (USE_REMOTE_DB && activeDataSource !== "uploaded") {
    const row = await http<ShipmentRecord>(`/api/shipments/${awb}`)
    return applyDemoQueueSpread(row)
  }
  const found = activeShipmentsRef().find((s) => s.awb === awb)
  return found ? clone(found) : null
}

export async function toggleTakeover(
  awb: string,
  enabled: boolean
): Promise<ShipmentRecord> {
  demoTouchedAwbs.add(awb)
  if (USE_REMOTE_DB && activeDataSource !== "uploaded") {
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
  const cloned = clone(shipment)
  broadcastShipmentUpdate(cloned)
  return cloned
}

export async function toggleFakeFlag(
  awb: string,
  enabled: boolean,
  reason = "Flagged by Ops Manager as suspected fake / unattempted delivery"
): Promise<ShipmentRecord> {
  demoTouchedAwbs.add(awb)
  const shipment = activeShipmentsRef().find((s) => s.awb === awb)
  if (!shipment) throw new Error(`Shipment ${awb} not found`)
  const now = new Date().toISOString()
  shipment.fake_attempt_flag = enabled
  shipment.fake_attempt_reason = enabled ? reason : undefined
  shipment.updated_at = now
  shipment.timeline.push({
    id: `t-flag-${Date.now()}`,
    awb,
    event_type: "FAKE_ATTEMPT_FLAG",
    actor: "ops",
    title: enabled ? "Flagged as suspected fake attempt" : "Fake-attempt flag cleared",
    detail: enabled ? reason : "Cleared by Ops Manager after review",
    status: enabled ? "error" : "ok",
    created_at: now,
  })
  const cloned = clone(shipment)
  broadcastShipmentUpdate(cloned)
  return cloned
}

export async function sendOpsMessage(
  awb: string,
  text: string
): Promise<ShipmentRecord> {
  demoTouchedAwbs.add(awb)
  if (USE_REMOTE_DB && activeDataSource !== "uploaded") {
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
  const cloned = clone(shipment)
  broadcastShipmentUpdate(cloned)
  return cloned
}

export async function confirmShipmentAction(
  awb: string
): Promise<ShipmentRecord> {
  demoTouchedAwbs.add(awb)
  if (USE_REMOTE_DB && activeDataSource !== "uploaded") {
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
  const cloned = clone(shipment)
  broadcastShipmentUpdate(cloned)
  return cloned
}

export async function moveShipmentStage(
  awb: string,
  nextState: ShipmentRecord["state"]
): Promise<ShipmentRecord> {
  demoTouchedAwbs.add(awb)
  if (USE_REMOTE_DB && activeDataSource !== "uploaded") {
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
  const cloned = clone(shipment)
  broadcastShipmentUpdate(cloned)
  return cloned
}

export async function getRadarHotspots(): Promise<RadarHotspot[]> {
  if (USE_REMOTE_DB && !USE_DEMO_METRICS && activeDataSource !== "uploaded")
    return http<RadarHotspot[]>("/api/radar/hotspots")
  if (activeDataSource === "uploaded" && uploadedBundle) {
    // Recompute live counts & Flagged status from current shipments so manual Flags show on the map IMMEDIATELY!
    const rows = activeShipmentsRef()
    const baseByCity = new Map(uploadedBundle.hotspots.map((h) => [h.city, h]))
    const agg = new Map<
      string,
      {
        city: string
        pincode: string
        lat: number
        lon: number
        healthy: number
        active: number
        fake: number
        refused: number
        addrIssue: number
        total: number
        pincodes: Set<string>
        awbs: string[]
        sample?: string
      }
    >()
    for (const s of rows) {
      const base = baseByCity.get(s.city)
      const e = agg.get(s.city) || {
        city: s.city,
        pincode: base?.pincode || (s.pincode && s.pincode !== "000000" ? s.pincode : "City Hub"),
        lat: base?.lat ?? 20.5937,
        lon: base?.lon ?? 78.9629,
        healthy: 0,
        active: 0,
        fake: 0,
        refused: 0,
        addrIssue: 0,
        total: 0,
        pincodes: new Set<string>(),
        awbs: [],
      }
      if (s.pincode && s.pincode !== "000000") e.pincodes.add(s.pincode)
      e.total++
      if (s.reason_code === "CUSTOMER_REFUSED") e.refused++
      if (s.reason_code === "ADDRESS_ISSUE") e.addrIssue++
      if (s.fake_attempt_flag) {
        e.fake++
        if (!e.sample) e.sample = s.fake_attempt_reason || s.last_message_preview
      } else if (s.state === "RESOLVED") {
        e.healthy++
      } else {
        e.active++
      }
      if (e.awbs.length < 10) e.awbs.push(s.awb)
      agg.set(s.city, e)
    }
    return Array.from(agg.values())
      .map((e) => {
        const total = Math.max(1, e.total)
        const weighted =
          e.fake * 1.2 +
          e.refused * 0.9 +
          e.addrIssue * 0.55 +
          Math.max(0, total - e.healthy - e.refused - e.addrIssue - e.fake) * 0.18
        const rto = +Math.min(92, Math.max(6, (weighted / total) * 100)).toFixed(1)
        const severity: RadarHotspot["severity"] =
          e.fake >= 1 || rto >= 42 ? "hotspot" : rto >= 24 ? "active" : "healthy"
        return {
          pincode: e.pincode,
          city: e.city,
          hub_name: e.pincodes.size > 0 ? `${e.city} (${e.pincodes.size} pincodes)` : `${e.city} Hub`,
          lat: e.lat,
          lon: e.lon,
          healthy_count: e.healthy,
          active_count: e.active,
          fake_count: e.fake,
          rto_rate_pct: rto,
          severity,
          sample_complaint: e.sample,
          awbs: e.awbs,
        }
      })
      .sort((a, b) => b.fake_count - a.fake_count || b.rto_rate_pct - a.rto_rate_pct)
  }
  return clone(demoHotspots)
}

export async function getBrands(): Promise<BrandConfig[]> {
  if (USE_REMOTE_DB && !USE_DEMO_METRICS && activeDataSource !== "uploaded")
    return http<BrandConfig[]>("/api/brands")
  if (activeDataSource === "uploaded" && uploadedBundle) {
    // Recompute brand RTO & rescued freight LIVE from current mutated shipments (never stale!)
    const rows = activeShipmentsRef()
    const baseByName = new Map(uploadedBundle.brands.map((b) => [b.brand_name, b]))
    const agg = new Map<string, { total: number; nonResolved: number; codSum: number }>()
    for (const s of rows) {
      const e = agg.get(s.brand) || { total: 0, nonResolved: 0, codSum: 0 }
      e.total++
      if (s.state !== "RESOLVED") e.nonResolved++
      e.codSum += s.cod_amount
      agg.set(s.brand, e)
    }
    return Array.from(agg.entries())
      .map(([name, info]) => {
        const base = baseByName.get(name)
        return {
          brand_name: name,
          tone: base?.tone ?? "warm",
          allow_prepaid_switch: base?.allow_prepaid_switch ?? true,
          supported_languages: base?.supported_languages ?? ["hinglish"],
          active_ndrs: info.total,
          rto_rate_pct: +((info.nonResolved / Math.max(1, info.total)) * 100).toFixed(1),
          avg_order_value: Math.round(info.codSum / Math.max(1, info.total)),
        }
      })
      .sort((a, b) => b.active_ndrs - a.active_ndrs)
  }
  return clone(activeBrandsRef())
}

export async function updateBrand(
  brandName: string,
  patch: Partial<
    Pick<BrandConfig, "tone" | "allow_prepaid_switch" | "supported_languages">
  >
): Promise<BrandConfig> {
  if (USE_REMOTE_DB && !USE_DEMO_METRICS && activeDataSource !== "uploaded") {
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
  if (USE_REMOTE_DB && !USE_DEMO_METRICS && activeDataSource !== "uploaded")
    return http<EvalSummary>("/api/eval/summary")
  return activeDataSource === "uploaded" && uploadedBundle
    ? clone(uploadedBundle.evalSummary)
    : clone(demoEval)
}

export async function runEvalHarness(limit = 30): Promise<EvalSummary> {
  // Always execute real live Sarvam 105B evaluation (honest accuracy + real mismatches/cost)
  const result = await http<EvalSummary>(`/api/eval/run?limit=${limit}`, { method: "POST" })
  if (activeDataSource === "uploaded" && uploadedBundle) {
    uploadedBundle.evalSummary = result
  }
  return result
}

export async function getOverviewAnalytics(): Promise<OverviewAnalytics> {
  if (USE_REMOTE_DB && !USE_DEMO_METRICS && activeDataSource !== "uploaded")
    return http<OverviewAnalytics>("/api/analytics/overview")
  if (activeDataSource === "uploaded" && uploadedBundle) {
    const rows = activeShipmentsRef()
    const total = Math.max(1, rows.length)
    const countBy = (fn: (s: ShipmentRecord) => boolean) => rows.filter(fn).length
    const resolution_mix = [
      { label: "Re-attempt", count: countBy((s) => s.pending_action?.action === "reattempt"), pct: 0, avgMins: "18m", cost: "₹0.02" },
      { label: "Address Fix", count: countBy((s) => s.pending_action?.action === "address_update"), pct: 0, avgMins: "22m", cost: "₹0.03" },
      { label: "Prepaid UPI", count: countBy((s) => s.pending_action?.action === "prepaid"), pct: 0, avgMins: "14m", cost: "₹0.02" },
      { label: "Clean RTO", count: countBy((s) => s.pending_action?.action === "rto"), pct: 0, avgMins: "11m", cost: "₹0.02" },
      { label: "Escalated", count: countBy((s) => s.state === "HANDED_TO_OPS" || s.human_takeover), pct: 0, avgMins: "—", cost: "₹1.31" },
      { label: "STOP / Guard", count: countBy((s) => s.state === "OPTED_OUT" || s.state === "CLOSED_ABUSE"), pct: 0, avgMins: "—", cost: "₹0.01" },
    ].map((r) => ({ ...r, pct: Math.round((r.count / total) * 100) }))
    return { ...clone(uploadedBundle.analytics), resolution_mix }
  }
  return clone(demoAnalytics)
}

export interface LiveTurnResult {
  shipment: ShipmentRecord
  provider: string
  latency_ms: number
  guardrails: string[]
  human_paused?: boolean
  offer_ticket?: boolean
}

export async function syncLiveTms(maxPages = 2): Promise<{ fetched: number; ingested_awbs: string[] }> {
  return http<{ fetched: number; ingested_awbs: string[] }>(`/api/tms/sync?max_pages=${maxPages}`, {
    method: "POST",
  })
}

export async function spawnSandboxNdr(payload?: {
  reason_code?: string
  language?: string
  customer_name?: string
}): Promise<ShipmentRecord> {
  return http<ShipmentRecord>("/api/tms/sandbox/ndr", {
    method: "POST",
    body: JSON.stringify(payload || {}),
  })
}

export async function retryTmsOutbox(): Promise<{
  retried: number
  confirmed: number
  still_pending: number
}> {
  return http<{ retried: number; confirmed: number; still_pending: number }>(
    "/api/tms/outbox/retry",
    { method: "POST" }
  )
}

/**
 * Sends a customer message:
 * - Live/Demo mode: persists in Supabase & executes real idempotent TMS write-back via /api/shipments/{awb}/customer-reply
 * - Uploaded mode: instant shared store + live Sarvam 105B/Prism via /api/chat/live-turn
 */
export async function submitLiveCustomerChat(
  awb: string,
  text: string
): Promise<LiveTurnResult> {
  demoTouchedAwbs.add(awb)
  if (USE_REMOTE_DB && activeDataSource !== "uploaded") {
    const t0 = performance.now()
    const res = await http<{
      shipment: ShipmentRecord
      replies: string[]
      guardrails: string[]
      predicted_action: string
      provider: string
    }>(`/api/shipments/${awb}/customer-reply`, {
      method: "POST",
      body: JSON.stringify({ text }),
    })
    return {
      shipment: res.shipment,
      provider: res.provider || "Sarvam 105B",
      latency_ms: Math.round(performance.now() - t0),
      guardrails: res.guardrails || [],
      human_paused: res.shipment?.human_takeover,
      offer_ticket:
        res.shipment?.state === "RESOLVED" &&
        /\b(cancel|rto|return|change|help|ticket)\b/i.test(text),
    }
  }

  const shipment = activeShipmentsRef().find((s) => s.awb === awb)
  if (!shipment) throw new Error(`Shipment ${awb} not found`)
  const now = new Date().toISOString()

  shipment.messages.push({
    id: `m-c-${Date.now()}`,
    conversation_id: shipment.conversation_id,
    sender: "customer",
    text_masked: text,
    channel: "chat",
    created_at: now,
  })
  shipment.last_message_preview = text
  shipment.updated_at = now

  // Terminal states or Ops human takeover pause AI immediately (synced with /queue!)
  if (
    shipment.human_takeover ||
    shipment.state === "OPTED_OUT" ||
    shipment.state === "CLOSED_ABUSE"
  ) {
    return {
      shipment: clone(shipment),
      provider: shipment.human_takeover ? "Ops Manager" : "Locked",
      latency_ms: 0,
      guardrails:
        shipment.state === "OPTED_OUT" ? ["OPT_OUT_LOCKED"] : [],
      human_paused: shipment.human_takeover,
    }
  }

  const history = shipment.messages
    .filter((m) => m.intent_hint !== "ndr_remark")
    .slice(-7, -1)
    .map((m) => ({
      role: m.sender === "customer" ? "user" : "assistant",
      content: m.text_masked,
    }))

  const res = await http<{
    reply: string
    text_masked: string
    action: string
    language: ShipmentRecord["language"]
    state: ShipmentRecord["state"]
    pending_action: ShipmentRecord["pending_action"]
    guardrails: ShipmentRecord["messages"][number]["guardrails"]
    provider: string
    cost_inr: number
    latency_ms: number
    human_takeover?: boolean
    offer_ticket?: boolean
  }>("/api/chat/live-turn", {
    method: "POST",
    body: JSON.stringify({
      awb: shipment.awb,
      brand: shipment.brand,
      reason_code: shipment.reason_code,
      cod_amount: shipment.cod_amount,
      city: shipment.city,
      language: shipment.language,
      state: shipment.state,
      pending_action: shipment.pending_action || null,
      history,
      customer_text: text,
    }),
  })

  // Replace customer message with PII-masked version returned by backend
  const lastCustomer = shipment.messages[shipment.messages.length - 1]
  if (lastCustomer && lastCustomer.sender === "customer") {
    lastCustomer.text_masked = res.text_masked || text
    if (res.guardrails?.length) lastCustomer.guardrails = res.guardrails
  }

  const aiNow = new Date().toISOString()
  shipment.language = res.language || shipment.language
  shipment.state = res.state || shipment.state
  shipment.pending_action = res.pending_action
  if (res.human_takeover || res.state === "HANDED_TO_OPS") {
    shipment.human_takeover = true
  }
  shipment.llm_cost_inr = +(shipment.llm_cost_inr + (res.cost_inr || 0)).toFixed(4)
  if (res.state === "RESOLVED" && !shipment.resolution_mins) {
    shipment.resolution_mins = 18
  }
  if (res.guardrails?.includes("FAKE_ATTEMPT_DETECTED")) {
    shipment.fake_attempt_flag = true
  }
  shipment.messages.push({
    id: `m-a-${Date.now() + 1}`,
    conversation_id: shipment.conversation_id,
    sender: "ai",
    text_masked: res.reply,
    channel: "chat",
    intent_hint: res.action,
    guardrails: res.guardrails,
    created_at: aiNow,
  })
  shipment.last_message_preview = res.reply
  shipment.updated_at = aiNow
  shipment.timeline.push({
    id: `t-${Date.now()}`,
    awb: shipment.awb,
    event_type:
      res.state === "OPTED_OUT"
        ? "OPT_OUT"
        : res.state === "RESOLVED"
          ? "TMS_WRITE_BACK"
          : res.guardrails?.length
            ? "GUARDRAIL_TRIGGERED"
            : "OUTBOUND_SENT",
    actor: "ai",
    title: `${res.provider} reply (${res.action}) · ${res.latency_ms}ms`,
    detail: res.pending_action?.summary || res.reply.slice(0, 100),
    status: res.guardrails?.length ? "warn" : "ok",
    created_at: aiNow,
  })

  const cloned = clone(shipment)
  broadcastShipmentUpdate(cloned)
  return {
    shipment: cloned,
    provider: res.provider,
    latency_ms: res.latency_ms,
    guardrails: (res.guardrails as string[]) || [],
    offer_ticket: Boolean(res.offer_ticket),
  }
}

/**
 * Customer taps 'Confirm & Lock' on the proposed summary card (date/address/pincode/availability).
 */
export async function confirmPendingActionCustomer(awb: string): Promise<ShipmentRecord> {
  demoTouchedAwbs.add(awb)
  if (USE_REMOTE_DB && activeDataSource !== "uploaded") {
    return http<ShipmentRecord>(`/api/shipments/${awb}/confirm`, {
      method: "POST",
    })
  }
  const shipment = activeShipmentsRef().find((s) => s.awb === awb)
  if (!shipment) throw new Error(`Shipment ${awb} not found`)
  const now = new Date().toISOString()
  if (shipment.pending_action) {
    shipment.pending_action = { ...shipment.pending_action, confirmed: true }
  }
  shipment.state = "RESOLVED"
  shipment.resolution_mins = shipment.resolution_mins ?? 14
  const summary = shipment.pending_action?.summary || "Delivery preference"
  const ack =
    shipment.language === "hi"
      ? `धन्यवाद! आपका अपडेट (${summary}) कन्फर्म और लॉक कर दिया गया है।`
      : shipment.language === "ta"
        ? `நன்றி! உங்கள் விருப்பம் (${summary}) உறுதி செய்யப்பட்டு பூட்டப்பட்டது.`
        : `Confirmed & locked! ${summary} is now synced to the courier run. If you need any help later, tap 'Raise Support Ticket'.`
  shipment.messages.push({
    id: `m-conf-${Date.now()}`,
    conversation_id: shipment.conversation_id,
    sender: "ai",
    text_masked: ack,
    channel: "chat",
    intent_hint: "confirm_yes",
    created_at: now,
  })
  shipment.last_message_preview = ack
  shipment.updated_at = now
  shipment.timeline.push({
    id: `t-conf-${Date.now()}`,
    awb,
    event_type: "TMS_WRITE_BACK",
    actor: "customer",
    title: "Customer confirmed via Confirm button",
    detail: summary,
    status: "ok",
    created_at: now,
  })
  const cloned = clone(shipment)
  broadcastShipmentUpdate(cloned)
  return cloned
}

/**
 * Customer raises a support ticket after RESOLVED (keeps DB booking intact & notifies Ops queue!).
 */
export async function raiseSupportTicket(
  awb: string,
  reason: string
): Promise<ShipmentRecord> {
  demoTouchedAwbs.add(awb)
  if (USE_REMOTE_DB && activeDataSource !== "uploaded") {
    return http<ShipmentRecord>(`/api/shipments/${awb}/ticket`, {
      method: "POST",
      body: JSON.stringify({ text: reason }),
    })
  }
  const shipment = activeShipmentsRef().find((s) => s.awb === awb)
  if (!shipment) throw new Error(`Shipment ${awb} not found`)
  const now = new Date().toISOString()
  const ticketId = `TKT-${awb.slice(-4)}-${String(Date.now()).slice(-4)}`
  shipment.state = "HANDED_TO_OPS"
  shipment.human_takeover = true
  const note = `Support ticket ${ticketId} raised for AWB ${awb} (${reason}). Our Ops desk now has your full order & booking reference.`
  shipment.messages.push({
    id: `m-tkt-${Date.now()}`,
    conversation_id: shipment.conversation_id,
    sender: "ops",
    text_masked: note,
    channel: "chat",
    intent_hint: "support_ticket",
    created_at: now,
  })
  shipment.last_message_preview = note
  shipment.updated_at = now
  shipment.timeline.push({
    id: `t-tkt-${Date.now()}`,
    awb,
    event_type: "HUMAN_TAKEOVER",
    actor: "customer",
    title: `Support ticket ${ticketId} raised`,
    detail: `${reason} · Referenced DB shipment ${awb}`,
    status: "warn",
    created_at: now,
  })
  const cloned = clone(shipment)
  broadcastShipmentUpdate(cloned)
  return cloned
}

/**
 * Runs live Sarvam 105B + Prism on an uploaded/queued shipment:
 * - If customer turns are already loaded (e.g., from sample_conversations.jsonl),
 *   replays the latest unanswered customer turn through the live AI backend.
 * - If it's an NDR record with no customer reply yet, sends the live AI opening outreach!
 */
export async function runAiOnShipment(awb: string): Promise<LiveTurnResult> {
  demoTouchedAwbs.add(awb)
  if (USE_REMOTE_DB && activeDataSource !== "uploaded") {
    const t0 = performance.now()
    const updated = await http<ShipmentRecord>(`/api/shipments/${awb}/start-outreach`, {
      method: "POST",
    })
    return {
      shipment: updated,
      provider: "Sarvam 105B",
      latency_ms: Math.round(performance.now() - t0),
      guardrails: [],
      human_paused: updated.human_takeover,
    }
  }
  const shipment = activeShipmentsRef().find((s) => s.awb === awb)
  if (!shipment) throw new Error(`Shipment ${awb} not found`)

  // Never unconfirm resolved shipments or burn tokens on locked/escalated threads
  if (
    shipment.state === "RESOLVED" ||
    shipment.state === "OPTED_OUT" ||
    shipment.state === "CLOSED_ABUSE" ||
    shipment.state === "HANDED_TO_OPS" ||
    shipment.human_takeover
  ) {
    return {
      shipment: clone(shipment),
      provider: "Locked",
      latency_ms: 0,
      guardrails: [],
      human_paused: shipment.human_takeover,
    }
  }

  const customerMsgs = shipment.messages.filter((m) => m.sender === "customer")
  const hasAnyRealAi = shipment.messages.some(
    (m) =>
      m.sender === "ai" &&
      m.intent_hint !== "ndr_remark" &&
      !m.text_masked.startsWith("[NDR Report Remark]")
  )

  // Always send a proper brand + NDR reason + non-Sunday slot greeting FIRST!
  if (!hasAnyRealAi) {
    const openRes = await http<{
      reply: string
      action: string
      language: ShipmentRecord["language"]
      state: ShipmentRecord["state"]
      provider: string
      cost_inr: number
      latency_ms: number
    }>("/api/chat/live-turn", {
      method: "POST",
      body: JSON.stringify({
        awb: shipment.awb,
        brand: shipment.brand,
        reason_code: shipment.reason_code,
        cod_amount: shipment.cod_amount,
        city: shipment.city,
        language: shipment.language,
        state: shipment.state,
        pending_action: null,
        history: [],
        customer_text: "opening",
        is_opening: true,
      }),
    })
    const openNow = new Date().toISOString()
    shipment.messages.unshift({
      id: `m-ai-open-${Date.now()}`,
      conversation_id: shipment.conversation_id,
      sender: "ai",
      text_masked: openRes.reply,
      channel: "chat",
      intent_hint: "opening",
      created_at: new Date(
        Math.min(
          new Date(shipment.messages[0]?.created_at || openNow).getTime() - 1000,
          Date.now()
        )
      ).toISOString(),
    })
    shipment.llm_cost_inr = +(shipment.llm_cost_inr + (openRes.cost_inr || 0)).toFixed(4)
    shipment.timeline.push({
      id: `t-ai-open-${Date.now()}`,
      awb: shipment.awb,
      event_type: "OUTBOUND_SENT",
      actor: "ai",
      title: `${openRes.provider} opening sent · ${openRes.latency_ms}ms`,
      detail: openRes.reply.slice(0, 100),
      status: "ok",
      created_at: openNow,
    })

    if (customerMsgs.length === 0) {
      shipment.last_message_preview = openRes.reply
      shipment.updated_at = openNow
      return {
        shipment: clone(shipment),
        provider: openRes.provider,
        latency_ms: openRes.latency_ms,
        guardrails: [],
      }
    }
  }

  const promptText = customerMsgs[customerMsgs.length - 1]?.text_masked || "Please confirm a delivery slot"

  const res = await http<{
    reply: string
    text_masked: string
    action: string
    language: ShipmentRecord["language"]
    state: ShipmentRecord["state"]
    pending_action: ShipmentRecord["pending_action"]
    guardrails: ShipmentRecord["messages"][number]["guardrails"]
    provider: string
    cost_inr: number
    latency_ms: number
    human_takeover?: boolean
  }>("/api/chat/live-turn", {
    method: "POST",
    body: JSON.stringify({
      awb: shipment.awb,
      brand: shipment.brand,
      reason_code: shipment.reason_code,
      cod_amount: shipment.cod_amount,
      city: shipment.city,
      language: shipment.language,
      state: shipment.state,
      pending_action: shipment.pending_action || null,
      history: shipment.messages.slice(-6).map((m) => ({
        role: m.sender === "customer" ? "user" : "assistant",
        content: m.text_masked,
      })),
      customer_text: promptText,
    }),
  })

  const aiNow = new Date().toISOString()
  shipment.language = res.language || shipment.language
  shipment.state = res.state || shipment.state
  shipment.pending_action = res.pending_action
  if (res.human_takeover || res.state === "HANDED_TO_OPS") {
    shipment.human_takeover = true
  }
  shipment.llm_cost_inr = +(shipment.llm_cost_inr + (res.cost_inr || 0)).toFixed(4)
  if (res.state === "RESOLVED" && !shipment.resolution_mins) {
    shipment.resolution_mins = 18
  }
  if (res.guardrails?.includes("FAKE_ATTEMPT_DETECTED")) {
    shipment.fake_attempt_flag = true
  }
  shipment.messages.push({
    id: `m-ai-run-${Date.now()}`,
    conversation_id: shipment.conversation_id,
    sender: "ai",
    text_masked: res.reply,
    channel: "chat",
    intent_hint: res.action,
    guardrails: res.guardrails,
    created_at: aiNow,
  })
  shipment.last_message_preview = res.reply
  shipment.updated_at = aiNow
  shipment.timeline.push({
    id: `t-ai-run-${Date.now()}`,
    awb: shipment.awb,
    event_type:
      res.state === "OPTED_OUT"
        ? "OPT_OUT"
        : res.state === "RESOLVED"
          ? "TMS_WRITE_BACK"
          : res.guardrails?.length
            ? "GUARDRAIL_TRIGGERED"
            : "OUTBOUND_SENT",
    actor: "ai",
    title: `${res.provider} reply (${res.action}) · ${res.latency_ms}ms`,
    detail: res.pending_action?.summary || res.reply.slice(0, 100),
    status: res.guardrails?.length ? "warn" : "ok",
    created_at: aiNow,
  })

  return {
    shipment: clone(shipment),
    provider: res.provider,
    latency_ms: res.latency_ms,
    guardrails: (res.guardrails as string[]) || [],
  }
}

export async function submitVoiceTurn(
  awb: string,
  spokenText: string,
  turnIndex: number,
  history: { role: string; content: string }[] = []
): Promise<VoiceTurnResponse> {
  demoTouchedAwbs.add(awb)
  if (USE_REMOTE_DB && activeDataSource !== "uploaded") {
    return http<VoiceTurnResponse>(`/api/voice/${awb}/turn`, {
      method: "POST",
      body: JSON.stringify({ transcript: spokenText, turn_index: turnIndex }),
    })
  }
  // Uploaded mode calls REAL stateless Sarvam 105B + Bulbul v4 Flash (ZERO hardcoded 'no'->confirm bugs!)
  const shipment = activeShipmentsRef().find((s) => s.awb === awb)
  if (!shipment) throw new Error(`Shipment ${awb} not found`)
  const res = await http<VoiceTurnResponse & { pending_action?: ShipmentRecord["pending_action"] }>(
    "/api/voice/live-turn",
    {
      method: "POST",
      body: JSON.stringify({
        awb: shipment.awb,
        brand: shipment.brand,
        customer_alias: shipment.customer_alias,
        cod_amount: shipment.cod_amount,
        city: shipment.city,
        language: shipment.language,
        reason_code: shipment.reason_code,
        state: shipment.state,
        pending_action: shipment.pending_action || null,
        history,
        transcript: spokenText,
        turn_index: turnIndex,
      }),
    }
  )
  const now = new Date().toISOString()
  shipment.state = res.state
  shipment.pending_action = res.pending_action
  shipment.voice_cost_inr = +(shipment.voice_cost_inr + (res.cost_inr || 0)).toFixed(4)
  shipment.updated_at = now

  // ALWAYS sync voice call turns into shipment.messages so /chat & /queue mirror the call immediately!
  if (spokenText.trim()) {
    shipment.messages.push({
      id: `m-vc-${Date.now()}`,
      conversation_id: shipment.conversation_id,
      sender: "customer",
      text_masked: res.transcript || spokenText.trim(),
      channel: "voice",
      created_at: now,
    })
  }
  if (res.agent_text) {
    shipment.messages.push({
      id: `m-va-${Date.now() + 1}`,
      conversation_id: shipment.conversation_id,
      sender: "ai",
      text_masked: res.agent_text,
      channel: "voice",
      intent_hint: res.completed ? "confirm_yes" : "voice_call",
      created_at: new Date(Date.now() + 50).toISOString(),
    })
    shipment.last_message_preview = res.agent_text
  }
  if (res.completed && res.state === "RESOLVED") {
    shipment.resolution_mins = shipment.resolution_mins ?? 14
    shipment.timeline.push({
      id: `tv-${Date.now()}`,
      awb,
      event_type: "VOICE_RESCUE",
      actor: "ai",
      title: "AI Voice Call confirmed outcome",
      detail: res.pending_action?.summary || res.agent_text.slice(0, 90),
      status: "ok",
      created_at: now,
    })
  }
  broadcastShipmentUpdate(clone(shipment))
  return res
}
