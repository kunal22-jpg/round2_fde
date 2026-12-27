import * as React from "react"
import L from "leaflet"
import { Link, useNavigate } from "react-router-dom"
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Check,
  Clock,
  GripHorizontal,
  IndianRupee,
  MapPin,
  Package,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Store,
  TrendingUp,
  Trophy,
  X,
} from "lucide-react"
import { BaseLayout } from "@/components/layouts/base-layout"
import { ParcelJourneyCarousel } from "@/components/parcel-journey-carousel"
import { RescuePulseCard } from "@/components/rescue-pulse-card"
import StatsCounter from "@/components/stats-counter"
import { useTheme } from "@/hooks/use-theme"
import { getBrands, getRadarHotspots, getShipments } from "@/lib/api"
import { formatInr } from "@/lib/format"
import { useOpsStore } from "@/lib/ops-store"
import type { BrandConfig, RadarHotspot, ShipmentRecord } from "@/lib/types"

/* ============ Grid Layout Types & Math ============ */
type WidgetId =
  | "rescued"
  | "sla"
  | "tracking"
  | "spend"
  | "pulse"
  | "journey"
  | "hubs"
  | "brands"
  | "radar"
  | "reach"

interface LayoutItem {
  id: WidgetId
  x: number
  y: number
  w: number
  h: number
}

interface WidgetMeta {
  defaultCell?: [number, number, number, number]
  addLabel?: string
  addSize?: [number, number]
  addIcon?: React.ComponentType<{ className?: string }>
  min: [number, number]
  isFocus?: boolean
  glowClass?: string
}

const COLS = 12
const GAP = 12
const ROW = 132
const STORAGE_KEY = "dellivery-indigo-board-v3"

const WIDGET_META: Record<WidgetId, WidgetMeta> = {
  spend: { defaultCell: [0, 0, 3, 1], min: [2, 1], glowClass: "glow-flame" },
  sla: { defaultCell: [3, 0, 3, 1], min: [2, 1], glowClass: "glow-cobalt" },
  tracking: { defaultCell: [6, 0, 3, 1], min: [2, 1], glowClass: "glow-rose" },
  rescued: { defaultCell: [9, 0, 3, 1], min: [2, 1], glowClass: "glow-lime" },
  pulse: { defaultCell: [0, 1, 5, 3], min: [4, 2], glowClass: "glow-graphite" },
  journey: { defaultCell: [5, 1, 4, 3], min: [3, 2], isFocus: true, glowClass: "glow-cobalt" },
  hubs: { defaultCell: [9, 1, 3, 3], min: [3, 2], glowClass: "glow-emerald" },
  brands: {
    addLabel: "Top Brands",
    addSize: [4, 2],
    addIcon: Trophy,
    min: [3, 2],
  },
  radar: {
    addLabel: "Live Hub Map",
    addSize: [5, 2],
    addIcon: MapPin,
    min: [3, 2],
  },
  reach: {
    addLabel: "Reach vs Manual",
    addSize: [4, 2],
    addIcon: BarChart3,
    min: [3, 2],
  },
}

const FIRST_LAYOUT: LayoutItem[] = (
  Object.entries(WIDGET_META) as [WidgetId, WidgetMeta][]
)
  .filter(([, m]) => m.defaultCell)
  .map(([id, m]) => {
    const [x, y, w, h] = m.defaultCell!
    return { id, x, y, w, h }
  })

const ADDABLE_IDS: WidgetId[] = ["brands", "radar", "reach"]

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

const hits = (a: LayoutItem, b: LayoutItem) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

function compact(items: LayoutItem[], heldId?: WidgetId): LayoutItem[] {
  const held = heldId ? items.find((i) => i.id === heldId) : undefined
  const done: LayoutItem[] = held ? [{ ...held }] : []
  const rest = items
    .filter((i) => i.id !== heldId)
    .sort((a, b) => a.y - b.y || a.x - b.x)

  for (const item of rest) {
    const n = { ...item }
    const free = (x: number, y: number) =>
      !done.some((d) => hits({ ...n, x, y }, d))
    if (!free(n.x, n.y)) {
      const candidates = Array.from(
        { length: Math.max(1, COLS + 1 - n.w) },
        (_, idx) => idx
      ).sort((a, b) => Math.abs(a - n.x) - Math.abs(b - n.x))
      const side = candidates.find((x) => free(x, n.y))
      if (side !== undefined) n.x = side
    }
    while (!free(n.x, n.y)) n.y++
    while (n.y > 0 && free(n.x, n.y - 1)) n.y--
    done.push(n)
  }
  return done
}

function loadSavedLayout(): LayoutItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return FIRST_LAYOUT
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed) || parsed.length === 0) return FIRST_LAYOUT
    const valid = parsed.every(
      (i) =>
        i &&
        typeof i === "object" &&
        i.id in WIDGET_META &&
        [i.x, i.y, i.w, i.h].every(Number.isInteger)
    )
    return valid ? (parsed as LayoutItem[]) : FIRST_LAYOUT
  } catch {
    return FIRST_LAYOUT
  }
}

/* ============ Addable Mini Leaflet Radar Widget ============ */
function MiniHubMap({ hotspots }: { hotspots: RadarHotspot[] }) {
  const { theme } = useTheme()
  const elRef = React.useRef<HTMLDivElement | null>(null)
  const mapRef = React.useRef<L.Map | null>(null)
  const tileRef = React.useRef<L.TileLayer | null>(null)
  const groupRef = React.useRef<L.LayerGroup | null>(null)

  const isDark =
    theme === "dark" ||
    (theme === "system" &&
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches)

  React.useEffect(() => {
    if (!elRef.current || mapRef.current) return
    const map = L.map(elRef.current, {
      center: [28.4595, 77.045],
      zoom: 11,
      zoomControl: false,
      attributionControl: false,
    })
    mapRef.current = map
    groupRef.current = L.layerGroup().addTo(map)
    return () => {
      map.remove()
      mapRef.current = null
      tileRef.current = null
      groupRef.current = null
    }
  }, [])

  React.useEffect(() => {
    const map = mapRef.current
    if (!map) return
    if (tileRef.current) tileRef.current.remove()
    const url = isDark
      ? "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
      : "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png"
    tileRef.current = L.tileLayer(url, { subdomains: "abcd", maxZoom: 19 }).addTo(map)
  }, [isDark])

  React.useEffect(() => {
    const group = groupRef.current
    if (!group) return
    group.clearLayers()
    hotspots.forEach((h) => {
      const color = h.severity === "hotspot" ? "var(--destructive)" : "var(--primary)"
      const icon = L.divIcon({
        className: "",
        html: `<div class="hotspot-marker" style="width:22px;height:22px">
          <div class="hotspot-ring" style="border:2px solid ${color}"></div>
          <div style="width:8px;height:8px;border-radius:9999px;background:${color};border:2px solid var(--background)"></div>
        </div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      })
      L.marker([h.lat, h.lon], { icon }).addTo(group)
    })
  }, [hotspots])

  return <div ref={elRef} className="h-full min-h-[140px] w-full rounded-xl" />
}

/* ============ Main Draggable & Customizable Spatial Home ============ */
export function SpatialHomeView() {
  const navigate = useNavigate()
  const kpis = useOpsStore((s) => s.kpis)
  const datasetVersion = useOpsStore((s) => s.datasetVersion)
  const dataSource = useOpsStore((s) => s.dataSource)
  const setFilters = useOpsStore((s) => s.setFilters)

  const [shipments, setShipments] = React.useState<ShipmentRecord[]>([])
  const [hotspots, setHotspots] = React.useState<RadarHotspot[]>([])
  const [brands, setBrands] = React.useState<BrandConfig[]>([])
  const [selectedIndex, setSelectedIndex] = React.useState(0)

  const [layout, setLayout] = React.useState<LayoutItem[]>(loadSavedLayout)
  const [editing, setEditing] = React.useState(false)
  const [addMenuOpen, setAddMenuOpen] = React.useState(false)
  const [boardWidth, setBoardWidth] = React.useState(1200)
  const [dragState, setDragState] = React.useState<{
    id: WidgetId
    mode: "move" | "resize"
    startX: number
    startY: number
    orig: LayoutItem
    preview: LayoutItem
    dx: number
    dy: number
  } | null>(null)

  const boardRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    void Promise.all([getShipments(), getRadarHotspots(), getBrands()]).then(
      ([s, h, b]) => {
        setShipments(s)
        setHotspots(h)
        setBrands(b)
        if (s.length > 0) setSelectedIndex(0)
      }
    )
  }, [datasetVersion, dataSource])

  React.useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(layout))
    } catch {
      // ignore storage errors
    }
  }, [layout])

  React.useEffect(() => {
    const el = boardRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setBoardWidth(e.contentRect.width)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const colW = Math.max(40, (boardWidth - GAP * (COLS - 1)) / COLS)
  const pxX = (x: number) => x * (colW + GAP)
  const pxY = (y: number) => y * (ROW + GAP)
  const pxW = (w: number) => w * colW + (w - 1) * GAP
  const pxH = (h: number) => h * ROW + (h - 1) * GAP

  const totalRows = Math.max(4, ...layout.map((i) => i.y + i.h))

  const startDrag = (
    e: React.PointerEvent,
    item: LayoutItem,
    mode: "move" | "resize"
  ) => {
    if (window.innerWidth < 1100) return
    e.preventDefault()
    e.stopPropagation()
    const target = e.currentTarget as HTMLElement
    target.setPointerCapture(e.pointerId)
    setDragState({
      id: item.id,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      orig: item,
      preview: item,
      dx: 0,
      dy: 0,
    })
  }

  React.useEffect(() => {
    if (!dragState) return

    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - dragState.startX
      const dy = e.clientY - dragState.startY
      const meta = WIDGET_META[dragState.id]

      let next: LayoutItem
      if (dragState.mode === "move") {
        const nx = clamp(
          Math.round((pxX(dragState.orig.x) + dx) / (colW + GAP)),
          0,
          COLS - dragState.orig.w
        )
        const ny = Math.max(0, Math.round((pxY(dragState.orig.y) + dy) / (ROW + GAP)))
        next = { ...dragState.orig, x: nx, y: ny }
      } else {
        const nw = clamp(
          Math.round((pxW(dragState.orig.w) + dx + GAP) / (colW + GAP)),
          meta.min[0],
          COLS - dragState.orig.x
        )
        const nh = Math.max(
          meta.min[1],
          Math.round((pxH(dragState.orig.h) + dy + GAP) / (ROW + GAP))
        )
        next = { ...dragState.orig, w: nw, h: nh }
      }

      setDragState((prev) => (prev ? { ...prev, dx, dy, preview: next } : null))
      setLayout((prev) => {
        const replaced = prev.map((i) => (i.id === dragState.id ? next : i))
        return compact(replaced, dragState.id)
      })
    }

    const onUp = () => {
      setLayout((prev) => compact(prev))
      setDragState(null)
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onUp)
    return () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onUp)
    }
  }, [dragState, colW])

  const removeWidget = (id: WidgetId) => {
    setLayout((prev) => compact(prev.filter((i) => i.id !== id)))
  }

  const addWidget = (id: WidgetId) => {
    const meta = WIDGET_META[id]
    const [w, h] = meta.addSize ?? [4, 2]
    const y = layout.reduce((m, i) => Math.max(m, i.y + i.h), 0)
    setLayout((prev) => compact([...prev, { id, x: 0, y, w, h }]))
    setAddMenuOpen(false)
  }

  const resetLayout = () => {
    setLayout(FIRST_LAYOUT)
    setEditing(false)
    setAddMenuOpen(false)
  }

  const journeyTotal = Math.min(shipments.length, 8)

  const missingAddable = ADDABLE_IDS.filter(
    (id) => !layout.some((item) => item.id === id)
  )
  const topBrands = React.useMemo(
    () => [...brands].sort((a, b) => b.active_ndrs - a.active_ndrs).slice(0, 4),
    [brands]
  )
  const hotZones = React.useMemo(
    () =>
      [...hotspots]
        .sort((a, b) => b.fake_count - a.fake_count || b.active_count - a.active_count)
        .slice(0, 4),
    [hotspots]
  )

  const renderWidget = (item: LayoutItem) => {
    const dragHandle = (label: string, right?: React.ReactNode) => (
      <div
        onPointerDown={(e) => startDrag(e, item, "move")}
        className="qz-grip flex shrink-0 items-center justify-between gap-2"
        title="Drag to rearrange"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <GripHorizontal className="size-3.5 shrink-0 opacity-45" />
          <span className="truncate font-display text-[13px] font-semibold">
            {label}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {right}
          {editing && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => removeWidget(item.id)}
              aria-label={`Remove ${label}`}
              className="flex size-6 cursor-pointer items-center justify-center rounded-full bg-destructive/18 text-destructive transition hover:bg-destructive hover:text-white"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
      </div>
    )

    switch (item.id) {
      case "rescued":
        return (
          <div className="flex h-full flex-col justify-between text-[#101604]">
            {dragHandle(
              "Rescued Rate",
              <TrendingUp className="size-3.5 text-[#1f2c06]" />
            )}
            <div className="flex items-baseline justify-between gap-2 text-left">
              <span className="font-display text-[24px] leading-none font-bold text-[#101604] tabular-nums">
                {kpis ? (
                  <StatsCounter value={kpis.rescued_pct} decimals={1} suffix="%" />
                ) : (
                  "—"
                )}
              </span>
              <span className="rounded-full bg-black/80 px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
                {kpis ? (
                  <>
                    <StatsCounter value={kpis.rescued_count} />/
                    <StatsCounter value={kpis.total_ndrs} />
                  </>
                ) : (
                  ""
                )}
              </span>
            </div>
            <div className="text-[10px] font-medium text-[#1b2408]/75">
              AI automated rescues
            </div>
          </div>
        )

      case "sla":
        return (
          <div className="flex h-full flex-col justify-between">
            {dragHandle(
              "Contact & SLA",
              <Clock className="size-3.5 text-[#cfe0ff]" />
            )}
            <div className="flex items-baseline justify-between gap-2 text-left">
              <span className="font-display text-[24px] leading-none font-semibold tabular-nums">
                {kpis ? (
                  <StatsCounter value={kpis.median_resolve_mins} suffix="m" />
                ) : (
                  "—"
                )}
              </span>
              <span className="font-mono text-[10px] opacity-75">
                {kpis ? (
                  <StatsCounter value={kpis.contacted_pct} suffix="% reach" />
                ) : (
                  ""
                )}
              </span>
            </div>
            <div className="text-[10px] opacity-75">Median resolve · &lt;30m target</div>
          </div>
        )

      case "tracking":
        return (
          <div className="flex h-full flex-col justify-between">
            {dragHandle(
              "Flags & Escalated",
              <AlertTriangle className="size-3.5 text-[#ffc2da]" />
            )}
            <div className="flex items-baseline justify-between gap-2 text-left">
              <span className="font-display text-[24px] leading-none font-semibold tabular-nums">
                {kpis ? <StatsCounter value={kpis.fake_attempt_count} /> : "—"}
              </span>
              <span className="font-mono text-[10px] opacity-75">
                {kpis ? (
                  <StatsCounter value={kpis.escalated_count} suffix=" escalated" />
                ) : (
                  ""
                )}
              </span>
            </div>
            <div className="text-[10px] opacity-75">GPS-audited fake attempts</div>
          </div>
        )

      case "spend":
        return (
          <div className="flex h-full flex-col justify-between">
            {dragHandle(
              "Freight Saved",
              <IndianRupee className="size-3.5 text-[#ffe0bd]" />
            )}
            <div className="flex items-baseline justify-between gap-2 text-left">
              <span className="font-display text-[36px] leading-none font-bold tracking-tight tabular-nums">
                {kpis ? (
                  <StatsCounter
                    value={kpis.rto_savings_inr}
                    format={(v) => formatInr(Math.round(v))}
                  />
                ) : (
                  "—"
                )}
              </span>
              <span className="rounded-full bg-current/12 px-2 py-0.5 font-mono text-[10px] font-semibold opacity-90">
                {kpis ? (
                  <StatsCounter
                    value={kpis.avg_cost_inr}
                    decimals={2}
                    prefix="₹"
                    suffix="/case"
                  />
                ) : (
                  ""
                )}
              </span>
            </div>
            <div className="text-[10px] opacity-80">
              vs{" "}
              {kpis ? (
                <StatsCounter
                  value={kpis.ai_spend_inr}
                  decimals={2}
                  format={(v) => formatInr(v, 2)}
                />
              ) : (
                "—"
              )}{" "}
              AI spend
            </div>
          </div>
        )

      case "pulse":
        return (
          <div className="flex h-full min-h-0 flex-col gap-2">
            {dragHandle(
              "Rescue Gauge & Mix",
              <Link
                to="/overview"
                onPointerDown={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#ff9c5e] hover:underline dark:text-[#ffb47a]"
              >
                Overview <ArrowUpRight className="size-3" />
              </Link>
            )}
            <RescuePulseCard />
          </div>
        )

      case "journey":
        return (
          <div className="flex h-full min-h-0 flex-col gap-1.5">
            {dragHandle(
              "Parcel Journey",
              <span className="rounded-full border border-white/25 bg-black/28 px-2 py-0.5 font-mono text-[10px] font-medium text-white tabular-nums backdrop-blur-sm">
                {journeyTotal > 0 ? `${(selectedIndex % journeyTotal) + 1} / ${journeyTotal}` : "0 / 0"}
              </span>
            )}

            <div className="min-h-0 flex-1 overflow-hidden">
              <ParcelJourneyCarousel
                shipments={shipments}
                onSelectIndex={setSelectedIndex}
              />
            </div>
          </div>
        )

      case "hubs":
        return (
          <div className="flex h-full min-h-0 flex-col gap-2.5">
            {dragHandle(
              "AI Status & Hubs",
              <Link
                to="/radar"
                onPointerDown={(e) => e.stopPropagation()}
                className="text-[10px] font-medium text-[#E8FF1F] hover:underline"
              >
                Radar →
              </Link>
            )}
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-0.5">
              {kpis && (
                <div className="flex flex-col gap-1.5 rounded-2xl border border-white/20 bg-black/26 p-2.5 text-[11px] backdrop-blur-sm">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-medium text-white">
                      <Sparkles className="size-3 text-[#E8FF1F]" />
                      {kpis.active_provider}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#7dffbf]">
                      <span className="size-1.5 rounded-full bg-[#3BF08C]" />
                      {kpis.tms_status}
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-mono text-[10px] text-white/80">
                    <span>TMS {kpis.tms_rpm_used}/{kpis.tms_rpm_cap} rpm</span>
                    <span className="inline-flex items-center gap-1">
                      <Activity className="size-3 text-[#E8FF1F]" />
                      Outbox {kpis.outbox_pending}
                    </span>
                  </div>
                </div>
              )}

              <div className="text-[10px] font-semibold uppercase tracking-wide text-white/70">
                Priority Hubs
              </div>
              <div className="flex flex-col gap-1.5">
                {hotZones.map((z) => (
                  <button
                    key={z.pincode}
                    type="button"
                    onClick={() => navigate("/radar")}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-white/18 bg-black/24 px-2.5 py-2 text-left text-[11px] text-white transition hover:bg-white/15"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-white">{z.hub_name}</div>
                      <div className="font-mono text-[10px] text-white/72">
                        {z.pincode} · {z.active_count} NDR
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                        z.severity === "hotspot"
                          ? "bg-[#ff4d8d]/32 text-white"
                          : "bg-white/18 text-white"
                      }`}
                    >
                      {z.rto_rate_pct.toFixed(0)}%
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )

      case "brands":
        return (
          <div className="flex h-full min-h-0 flex-col gap-2">
            {dragHandle(
              "Top D2C Brands",
              <Link
                to="/brands"
                onPointerDown={(e) => e.stopPropagation()}
                className="text-[10px] font-medium text-primary hover:underline"
              >
                Rules →
              </Link>
            )}
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
              {topBrands.map((b) => (
                <button
                  key={b.brand_name}
                  type="button"
                  onClick={() => navigate(`/brands?brand=${encodeURIComponent(b.brand_name)}`)}
                  className="glass-subtle flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-2 text-left text-[11px]"
                >
                  <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                    <Store className="size-3 text-primary" />
                    <span className="truncate">{b.brand_name}</span>
                  </span>
                  <span className="font-mono text-[10px] text-foreground/75">
                    {b.active_ndrs} NDR · {b.rto_rate_pct.toFixed(0)}%
                  </span>
                </button>
              ))}
            </div>
          </div>
        )

      case "radar":
        return (
          <div className="flex h-full min-h-0 flex-col gap-2">
            {dragHandle(
              "Live Hub Map",
              <Link
                to="/radar"
                onPointerDown={(e) => e.stopPropagation()}
                className="text-[10px] font-medium text-primary hover:underline"
              >
                Expand →
              </Link>
            )}
            <div className="min-h-0 flex-1 overflow-hidden rounded-xl">
              <MiniHubMap hotspots={hotspots} />
            </div>
          </div>
        )

      case "reach":
        return (
          <div className="flex h-full min-h-0 flex-col gap-2.5">
            {dragHandle("Reach vs Manual Desk")}
            <div className="flex flex-1 flex-col justify-center gap-3">
              {[
                { label: "AI WhatsApp + Voice", pct: kpis?.contacted_pct ?? 98.5, active: true },
                { label: "Manual Calling Desk", pct: 35, active: false },
              ].map((row) => (
                <div key={row.label} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-foreground">{row.label}</span>
                    <span className="font-mono font-semibold text-foreground">
                      <StatsCounter value={row.pct} decimals={1} suffix="%" />
                    </span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-foreground/10">
                    <div
                      className={`h-full rounded-full ${
                        row.active ? "bg-primary" : "bg-foreground/35"
                      }`}
                      style={{ width: `${Math.min(100, row.pct)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )
    }
  }

  return (
    <BaseLayout fullBleed>
      <div className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-2.5 pb-4">
        {/* Heading + Customize / Add Widget / Reset controls */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h1 className="font-display text-[22px] leading-tight font-semibold tracking-tight text-foreground sm:text-[26px]">
              <span className="text-primary">AI</span>
              <span className="mx-1.5 text-primary/70">→</span>
              NDR Rescue Hub
            </h1>
            <span className="glass-subtle rounded-full px-2.5 py-0.5 text-[11px] font-medium text-foreground/75">
              {dataSource === "uploaded" ? "Uploaded Dataset" : "Gurugram Pilot"}
            </span>
          </div>

          <div data-tour="home-toolbar" className="flex flex-wrap items-center gap-1.5">
            <div className="relative">
              <button
                type="button"
                onClick={() => setAddMenuOpen((v) => !v)}
                disabled={missingAddable.length === 0}
                className="glass-pill inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[11px] font-medium text-foreground transition hover:scale-[1.02] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus className="size-3.5 text-primary" />
                Add Card
              </button>
              {addMenuOpen && missingAddable.length > 0 && (
                <div className="glass-panel absolute right-0 z-40 mt-2 w-48 rounded-2xl p-1.5 shadow-xl">
                  {missingAddable.map((id) => {
                    const meta = WIDGET_META[id]
                    const Icon = meta.addIcon ?? Package
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => addWidget(id)}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-foreground transition hover:bg-foreground/10"
                      >
                        <Icon className="size-3.5 text-primary" />
                        {meta.addLabel}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[11px] font-medium transition ${
                editing
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "glass-pill text-foreground hover:scale-[1.02]"
              }`}
            >
              {editing ? (
                <>
                  <Check className="size-3.5" />
                  Done
                </>
              ) : (
                <>
                  <SlidersHorizontal className="size-3.5 text-primary" />
                  Customize
                </>
              )}
            </button>

            <button
              type="button"
              onClick={resetLayout}
              title="Reset cards to default layout"
              className="glass-pill inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-foreground/80 transition hover:text-foreground"
            >
              <RotateCcw className="size-3.5" />
            </button>
          </div>
        </div>

        {/* Full Draggable & Resizable Frosted Board */}
        <div
          ref={boardRef}
          className={`qz-board w-full ${editing ? "is-editing" : ""}`}
          style={{ height: pxH(totalRows) }}
        >
          {/* Dashed background guide cells shown while customizing */}
          {Array.from({ length: totalRows * COLS }).map((_, idx) => {
            const x = idx % COLS
            const y = Math.floor(idx / COLS)
            return (
              <div
                key={`cell-${idx}`}
                className="qz-cell"
                style={{
                  left: pxX(x),
                  top: pxY(y),
                  width: colW,
                  height: ROW,
                }}
              />
            )
          })}

          {/* Drop target outline while dragging */}
          {dragState && (
            <div
              className="qz-slot"
              style={{
                transform: `translate3d(${pxX(dragState.preview.x)}px, ${pxY(dragState.preview.y)}px, 0)`,
                width: pxW(dragState.preview.w),
                height: pxH(dragState.preview.h),
              }}
            />
          )}

          {/* Frosted Cards */}
          {layout.map((item) => {
            const held = dragState?.id === item.id
            const meta = WIDGET_META[item.id]
            const tx =
              held && dragState.mode === "move"
                ? pxX(dragState.orig.x) + dragState.dx
                : pxX(item.x)
            const ty =
              held && dragState.mode === "move"
                ? pxY(dragState.orig.y) + dragState.dy
                : pxY(item.y)
            const w =
              held && dragState.mode === "resize"
                ? Math.max(pxW(meta.min[0]), pxW(dragState.orig.w) + dragState.dx)
                : pxW(item.w)
            const h =
              held && dragState.mode === "resize"
                ? Math.max(pxH(meta.min[1]), pxH(dragState.orig.h) + dragState.dy)
                : pxH(item.h)

            const isKpi =
              item.id === "spend" ||
              item.id === "sla" ||
              item.id === "tracking" ||
              item.id === "rescued"
            const handleBoxClick = () => {
              if (dragState) return
              if (item.id === "tracking") {
                setFilters({ status: "ALL", fake_attempt: true })
                navigate("/queue")
              } else if (isKpi) {
                navigate("/overview")
              }
            }
            const cursorLabel =
              item.id === "tracking"
                ? "View Flags"
                : isKpi
                  ? "Overview"
                  : undefined

            return (
              <div
                key={item.id}
                data-tour={
                  item.id === "spend"
                    ? "home-spend"
                    : item.id === "pulse"
                      ? "home-pulse"
                      : item.id === "journey"
                        ? "home-journey"
                        : undefined
                }
                onClick={isKpi ? handleBoxClick : undefined}
                data-cursor-label={cursorLabel}
                className={`qz-widget ${isKpi ? "cursor-target cursor-pointer" : ""} ${
                  meta.glowClass ?? ""
                } ${meta.isFocus ? "is-focus" : ""} ${
                  held ? "is-held no-motion" : ""
                } ${held && dragState.mode === "resize" ? "is-sizing" : ""}`}
                style={{
                  transform: `translate3d(${tx}px, ${ty}px, 0)`,
                  width: w,
                  height: h,
                }}
              >
                {renderWidget(item)}
                <div
                  className="qz-handle"
                  onPointerDown={(e) => startDrag(e, item, "resize")}
                  title="Drag corner to resize"
                />
              </div>
            )
          })}
        </div>
      </div>
    </BaseLayout>
  )
}
