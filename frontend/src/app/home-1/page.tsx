import * as React from "react"
import { useNavigate } from "react-router-dom"
import L from "leaflet"
import {
  AlertTriangle,
  BarChart3,
  Check,
  Clock,
  Eye,
  MapPin,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Store,
  TrendingUp,
  Trophy,
  X,
} from "lucide-react"
import { BaseLayout } from "@/components/layouts/base-layout"
import { useTheme } from "@/hooks/use-theme"
import { getBrands, getRadarHotspots, getShipments } from "@/lib/api"
import { formatInr, LANGUAGE_SHORT, REASON_LABELS } from "@/lib/format"
import { useOpsStore } from "@/lib/ops-store"
import type { BrandConfig, RadarHotspot, ShipmentRecord } from "@/lib/types"

/* ============ Grid Layout Types & Math ============ */
type WidgetId =
  | "hero"
  | "rescued"
  | "sla"
  | "tracking"
  | "spend"
  | "shipments"
  | "ai"
  | "radar"
  | "reach"
  | "brands"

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
  isInk?: boolean
  compact?: boolean
}

const COLS = 12
const GAP = 16
const ROW = 124
const STORAGE_KEY = "dellivery-quizvio-layout-v1"

const WIDGET_META: Record<WidgetId, WidgetMeta> = {
  hero: { defaultCell: [0, 0, 6, 2], min: [5, 2] },
  rescued: { defaultCell: [6, 0, 3, 1], min: [2, 1], compact: true },
  sla: { defaultCell: [9, 0, 3, 1], min: [2, 1], compact: true },
  tracking: { defaultCell: [6, 1, 3, 1], min: [2, 1], compact: true },
  spend: { defaultCell: [9, 1, 3, 1], min: [2, 1], isInk: true, compact: true },
  shipments: { defaultCell: [0, 2, 8, 4], min: [5, 2] },
  ai: { defaultCell: [8, 2, 4, 4], min: [3, 2], isInk: true },
  radar: {
    addLabel: "Live Tracking map",
    addSize: [4, 2],
    addIcon: MapPin,
    min: [3, 2],
  },
  reach: {
    addLabel: "Reach comparison",
    addSize: [5, 2],
    addIcon: BarChart3,
    min: [4, 2],
  },
  brands: {
    addLabel: "Top brands",
    addSize: [4, 2],
    addIcon: Trophy,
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

const ADDABLE_IDS: WidgetId[] = ["radar", "reach", "brands"]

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

/* ============ Embedded Live Tracking Leaflet Widget ============ */
const TILE_LIGHT =
  "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png"
const TILE_DARK =
  "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"

function LiveTrackingMiniMap({ hotspots }: { hotspots: RadarHotspot[] }) {
  const { theme } = useTheme()
  const ref = React.useRef<HTMLDivElement | null>(null)
  const mapRef = React.useRef<L.Map | null>(null)
  const tileRef = React.useRef<L.TileLayer | null>(null)
  const groupRef = React.useRef<L.LayerGroup | null>(null)

  const isDark = React.useMemo(() => {
    if (theme === "dark") return true
    if (theme === "light") return false
    if (typeof window !== "undefined") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches
    }
    return false
  }, [theme])

  React.useEffect(() => {
    if (!ref.current || mapRef.current) return
    const map = L.map(ref.current, {
      center: [23.2, 78.6],
      zoom: 4,
      zoomControl: false,
      attributionControl: false,
      scrollWheelZoom: false,
    })
    tileRef.current = L.tileLayer(isDark ? TILE_DARK : TILE_LIGHT, {
      maxZoom: 12,
    }).addTo(map)
    groupRef.current = L.layerGroup().addTo(map)
    mapRef.current = map

    const ro = new ResizeObserver(() => {
      map.invalidateSize()
    })
    ro.observe(ref.current)

    return () => {
      ro.disconnect()
      map.remove()
      mapRef.current = null
      tileRef.current = null
      groupRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  React.useEffect(() => {
    tileRef.current?.setUrl(isDark ? TILE_DARK : TILE_LIGHT)
  }, [isDark])

  React.useEffect(() => {
    const group = groupRef.current
    if (!group) return
    group.clearLayers()
    hotspots.forEach((h) => {
      const color =
        h.severity === "hotspot"
          ? "#e11d48"
          : h.severity === "active"
            ? "#f97316"
            : "#0d9488"
      const size = h.severity === "hotspot" ? 20 : 12
      const pulse =
        h.severity === "hotspot"
          ? `<span class="hotspot-ring" style="background:${color}66;"></span>`
          : ""
      const icon = L.divIcon({
        className: "",
        html: `<div class="hotspot-marker" style="width:${size}px;height:${size}px;">
          ${pulse}
          <span style="width:${Math.round(size * 0.58)}px;height:${Math.round(size * 0.58)}px;border-radius:9999px;background:${color};border:2px solid #fff;display:block;"></span>
        </div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      })
      L.marker([h.lat, h.lon], { icon }).addTo(group)
    })
  }, [hotspots])

  return <div ref={ref} className="min-h-0 w-full flex-1 overflow-hidden rounded-2xl" />
}

/* ============ Table Filter Helpers ============ */
type TableFilter = "All" | "Escalated" | "Rescued" | "Flagged"

const TABLE_FILTERS: Record<TableFilter, (s: ShipmentRecord) => boolean> = {
  All: () => true,
  Escalated: (s) => s.state === "HANDED_TO_OPS" || s.human_takeover,
  Rescued: (s) => s.state === "RESOLVED",
  Flagged: (s) => s.fake_attempt_flag,
}

const PASTEL_TILES = [
  "bg-[#fff1e6] text-[#c2410c] dark:bg-[#4f82ff]/20 dark:text-[#93b5ff]",
  "bg-[#e6f7f5] text-[#0f766e] dark:bg-[#34d399]/18 dark:text-[#6ee7b7]",
  "bg-[#f1ecff] text-[#6d28d9] dark:bg-[#a78bfa]/18 dark:text-[#c4b5fd]",
  "bg-[#ffe6ea] text-[#be123c] dark:bg-[#fb7185]/18 dark:text-[#fda4af]",
]

const AI_TIPS = [
  {
    title: "14 discounts blocked",
    detail: "Zero unauthorized brand promises shipped over chat or voice.",
  },
  {
    title: "9 invalid pincodes caught",
    detail: "5-digit address traps rejected before calling the TMS API.",
  },
  {
    title: "28 STOP locks enforced",
    detail: "Instant opt-out honored without waiting for Turn-2 confirmation.",
  },
  {
    title: "0 double-booked couriers",
    detail: "Postgres outbox + canonical Idempotency-Key kept writes exact.",
  },
]

const REACH_BARS = [
  { label: "Manual", value: 35, best: false },
  { label: "W1 AI", value: 62, best: false },
  { label: "W2 AI", value: 74, best: false },
  { label: "Chat", value: 85, best: false },
  { label: "Chat+Voice", value: 96, best: true },
]

export default function HomePage() {
  const navigate = useNavigate()
  const kpis = useOpsStore((s) => s.kpis)
  const datasetVersion = useOpsStore((s) => s.datasetVersion)
  const freightCostInr = useOpsStore((s) => s.freightCostInr)

  const [shipments, setShipments] = React.useState<ShipmentRecord[]>([])
  const [hotspots, setHotspots] = React.useState<RadarHotspot[]>([])
  const [brands, setBrands] = React.useState<BrandConfig[]>([])
  const [tableFilter, setTableFilter] = React.useState<TableFilter>("All")
  const [savedFlash, setSavedFlash] = React.useState(false)

  const [layout, setLayout] = React.useState<LayoutItem[]>(loadSavedLayout)
  const [boardWidth, setBoardWidth] = React.useState(1000)
  const [isWide, setIsWide] = React.useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(min-width: 1100px)").matches
      : true
  )
  const [heldId, setHeldId] = React.useState<WidgetId | null>(null)
  const [dragMode, setDragMode] = React.useState<"move" | "size" | null>(null)
  const [dragBox, setDragBox] = React.useState<{
    x: number
    y: number
    w: number
    h: number
  } | null>(null)
  const [slotPreview, setSlotPreview] = React.useState<LayoutItem | null>(null)
  const [resizingWindow, setResizingWindow] = React.useState(false)

  const boardRef = React.useRef<HTMLDivElement | null>(null)
  const layoutRef = React.useRef(layout)
  layoutRef.current = layout

  React.useEffect(() => {
    void Promise.all([
      getShipments(),
      getRadarHotspots(),
      getBrands(),
    ]).then(([s, h, b]) => {
      setShipments(s)
      setHotspots(h)
      setBrands(b)
    })
  }, [datasetVersion])

  React.useEffect(() => {
    const el = boardRef.current
    if (!el) return
    let timer: number | undefined
    const update = () => {
      setBoardWidth(el.clientWidth || 1000)
      setIsWide(window.matchMedia("(min-width: 1100px)").matches)
      setResizingWindow(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setResizingWindow(false), 150)
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    window.addEventListener("resize", update)
    return () => {
      ro.disconnect()
      window.removeEventListener("resize", update)
      window.clearTimeout(timer)
    }
  }, [])

  const colW = (boardWidth + GAP) / COLS
  const stepH = ROW + GAP
  const totalRows = Math.max(6, ...layout.map((i) => i.y + i.h))

  const beginDrag = (
    e: React.PointerEvent,
    id: WidgetId,
    mode: "move" | "size"
  ) => {
    if (!isWide || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()

    const base = layoutRef.current
    const from = base.find((i) => i.id === id)
    if (!from) return
    const [minW, minH] = WIDGET_META[id].min
    const startPageX = e.pageX
    const startPageY = e.pageY
    const startPx = from.x * colW
    const startPy = from.y * stepH
    const startW = from.w * colW - GAP
    const startH = from.h * stepH - GAP

    setHeldId(id)
    setDragMode(mode)
    setDragBox({ x: startPx, y: startPy, w: startW, h: startH })
    setSlotPreview(from)

    const onMove = (ev: PointerEvent) => {
      const dx = ev.pageX - startPageX
      const dy = ev.pageY - startPageY
      let to: LayoutItem
      if (mode === "size") {
        const w = clamp(from.w + Math.round(dx / colW), minW, COLS - from.x)
        const h = Math.max(minH, from.h + Math.round(dy / stepH))
        to = { id, x: from.x, y: from.y, w, h }
        setDragBox({
          x: startPx,
          y: startPy,
          w: Math.max(minW * colW, from.w * colW + dx) - GAP,
          h: Math.max(minH * stepH, from.h * stepH + dy) - GAP,
        })
      } else {
        const px = startPx + dx
        const py = startPy + dy
        const x = clamp(Math.round(px / colW), 0, COLS - from.w)
        const y = Math.max(0, Math.round(py / stepH))
        to = { id, x, y, w: from.w, h: from.h }
        setDragBox({ x: px, y: py, w: startW, h: startH })
      }
      setSlotPreview(to)
      setLayout(compact([...base.filter((i) => i.id !== id), to], id))
    }

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onUp)
      setHeldId(null)
      setDragMode(null)
      setDragBox(null)
      setSlotPreview(null)
      setLayout((cur) => compact(ev.type === "pointercancel" ? base : cur))
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onUp)
  }

  const handleGripKey = (e: React.KeyboardEvent, id: WidgetId) => {
    const dir = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }[e.key]
    if (!dir || !isWide) return
    e.preventDefault()
    const item = layout.find((i) => i.id === id)
    if (!item) return
    const [minW, minH] = WIDGET_META[id].min
    const next = { ...item }
    if (e.shiftKey) {
      next.w = clamp(next.w + dir[0], minW, COLS - next.x)
      next.h = Math.max(minH, next.h + dir[1])
    } else {
      next.x = clamp(next.x + dir[0], 0, COLS - next.w)
      next.y = Math.max(0, next.y + dir[1])
    }
    setLayout(compact(compact([...layout.filter((o) => o.id !== id), next], id)))
  }

  const addWidget = (id: WidgetId) => {
    if (layout.some((i) => i.id === id)) return
    const [w, h] = WIDGET_META[id].addSize || [4, 2]
    let x = 0
    let y = 0
    while (layout.some((i) => hits({ id, x, y, w, h }, i))) {
      x++
      if (x > COLS - w) {
        x = 0
        y++
      }
    }
    setLayout(compact([...layout, { id, x, y, w, h }]))
  }

  const removeWidget = (id: WidgetId) => {
    setLayout(compact(layout.filter((i) => i.id !== id)))
  }

  const saveLayout = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(layout))
      setSavedFlash(true)
      window.setTimeout(() => setSavedFlash(false), 1400)
    } catch {
      // ignore storage quota errors
    }
  }

  const resetLayout = () => {
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      // ignore
    }
    setLayout(FIRST_LAYOUT)
  }

  const saved = kpis?.rto_savings_inr ?? 116900
  const spent = kpis?.ai_spend_inr ?? 140.28
  const roiMultiple = Math.round(saved / Math.max(spent, 1))
  const urgentCount = kpis?.escalated_count ?? 4
  const filteredRows = shipments.filter(TABLE_FILTERS[tableFilter])

  const renderWidget = (id: WidgetId) => {
    const gripProps = {
      className: "qz-grip",
      tabIndex: 0,
      onPointerDown: (e: React.PointerEvent) => beginDrag(e, id, "move"),
      onKeyDown: (e: React.KeyboardEvent) => handleGripKey(e, id),
    }

    switch (id) {
      case "hero":
        return (
          <>
            <div className="flex items-center gap-2">
              <span className="qz-tag qz-tag-ink">Live now</span>
              <span className="qz-tag text-muted-foreground">
                Gurugram · {kpis?.total_ndrs ?? 968} NDRs
              </span>
              <div className="ml-auto hidden items-center sm:flex">
                {["WK", "bA", "ME", "SN"].map((abbr, idx) => (
                  <span
                    key={abbr}
                    className={`-ml-2.5 flex size-9 items-center justify-center rounded-full border-2 border-card text-[11px] font-semibold first:ml-0 ${PASTEL_TILES[idx % PASTEL_TILES.length]}`}
                  >
                    {abbr}
                  </span>
                ))}
              </div>
            </div>

            <h2
              {...gripProps}
              className="qz-grip text-[clamp(26px,7.2cqi,46px)] leading-[1.08] font-semibold tracking-[-0.03em]"
            >
              {formatInr(saved)}{" "}
              <span className="inline-block rounded-full bg-muted px-4 py-0.5 font-medium">
                saved
              </span>
            </h2>

            <div className="flex items-center text-[15px] font-medium">
              <span>
                {kpis?.rescued_count ?? 668} of {kpis?.total_ndrs ?? 968} parcels
                rescued
              </span>
              <span className="ml-auto font-mono text-sm text-muted-foreground">
                {kpis?.rescued_pct ?? 69}%
              </span>
            </div>

            <div className="h-2 w-full shrink-0 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${kpis?.rescued_pct ?? 69}%` }}
              />
            </div>

            <div className="mt-auto flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => navigate("/queue")}
                className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-full bg-primary px-5 text-[15px] font-medium text-primary-foreground shadow-xs transition hover:bg-primary/90 active:scale-95"
              >
                <Eye className="size-4" />
                Open Queue ({urgentCount})
              </button>
            </div>
          </>
        )

      case "rescued":
        return (
          <div className="flex h-full flex-col justify-between">
            <div className="flex items-center">
              <h2 {...gripProps} className="qz-grip text-sm text-muted-foreground">
                Rescued rate
              </h2>
              <span className="ml-auto flex size-9 items-center justify-center rounded-full bg-muted">
                <TrendingUp className="size-4" />
              </span>
            </div>
            <div>
              <strong className="font-display text-[30px] leading-8 font-semibold tracking-[-0.02em]">
                {kpis?.rescued_pct ?? 69.0}%
              </strong>
              <p className="truncate text-xs text-muted-foreground">
                {kpis?.rescued_count ?? 668} COD orders saved
              </p>
            </div>
          </div>
        )

      case "sla":
        return (
          <div className="flex h-full flex-col justify-between">
            <div className="flex items-center">
              <h2 {...gripProps} className="qz-grip text-sm text-muted-foreground">
                First-contact
              </h2>
              <span className="ml-auto flex size-9 items-center justify-center rounded-full bg-muted">
                <Clock className="size-4" />
              </span>
            </div>
            <div>
              <strong className="font-display text-[30px] leading-8 font-semibold tracking-[-0.02em]">
                {kpis?.contacted_pct ?? 98.5}%
              </strong>
              <p className="truncate text-xs text-muted-foreground">
                Under 30 min (vs 35% manual)
              </p>
            </div>
          </div>
        )

      case "tracking":
        return (
          <div className="flex h-full flex-col justify-between">
            <div className="flex items-center">
              <h2 {...gripProps} className="qz-grip text-sm text-muted-foreground">
                Live Tracking
              </h2>
              <span className="ml-auto flex size-9 items-center justify-center rounded-full bg-[#ffe6ea] text-[#be123c] dark:bg-[#fb7185]/20 dark:text-[#fda4af]">
                <AlertTriangle className="size-4" />
              </span>
            </div>
            <div>
              <strong className="font-display text-[30px] leading-8 font-semibold tracking-[-0.02em]">
                {kpis?.fake_attempt_count ?? 52}
              </strong>
              <p className="truncate text-xs text-muted-foreground">
                3 hubs flagged for review
              </p>
            </div>
          </div>
        )

      case "spend":
        return (
          <div className="flex h-full flex-col justify-between">
            <div className="flex items-center">
              <h2 {...gripProps} className="qz-grip text-sm text-muted-foreground">
                AI spend today
              </h2>
              <span className="ml-auto flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <Sparkles className="size-4" />
              </span>
            </div>
            <div>
              <strong className="font-display text-[30px] leading-8 font-semibold tracking-[-0.02em] text-foreground">
                {formatInr(spent, 2)}
              </strong>
              <p className="truncate text-xs text-muted-foreground">
                {roiMultiple}× ROI · ₹{freightCostInr}/RTO
              </p>
            </div>
          </div>
        )

      case "shipments":
        return (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <h2 {...gripProps} className="qz-grip text-[20px] font-semibold tracking-[-0.01em]">
                Recent NDR rescues
              </h2>
              <div className="ml-auto flex rounded-full bg-muted p-1">
                {(Object.keys(TABLE_FILTERS) as TableFilter[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setTableFilter(f)}
                    className={`cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium transition ${
                      tableFilter === f
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <div className="qz-exam-row rounded-xl bg-muted py-2 text-xs font-medium text-muted-foreground hover:bg-muted">
              <span className="text-left">Shipment / Customer</span>
              <span className="text-left">Brand</span>
              <span className="text-right">COD</span>
              <span className="text-left">Reason</span>
              <span className="text-center">Status</span>
            </div>

            <div className="qz-fit">
              {filteredRows.slice(0, 12).map((s) => {
                const statusTag = s.fake_attempt_flag
                  ? { label: "Live Flag", cls: "qz-tag-coral" }
                  : s.state === "RESOLVED"
                    ? { label: "Rescued", cls: "qz-tag-lime" }
                    : s.state === "HANDED_TO_OPS"
                      ? { label: "Needs look", cls: "qz-tag-lav" }
                      : s.state === "OPTED_OUT"
                        ? { label: "STOP", cls: "" }
                        : { label: "Active", cls: "qz-tag-lav" }
                return (
                  <button
                    key={s.awb}
                    type="button"
                    onClick={() => navigate(`/queue?awb=${s.awb}`)}
                    className="qz-exam-row w-full cursor-pointer text-left text-sm"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span
                        className={`flex size-9 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                          s.fake_attempt_flag
                            ? "bg-[#ffe6ea] text-[#be123c] dark:bg-[#fb7185]/20 dark:text-[#fda4af]"
                            : s.state === "RESOLVED"
                              ? "bg-[#e6f7f5] text-[#0f766e] dark:bg-[#34d399]/18 dark:text-[#6ee7b7]"
                              : "bg-[#fff1e6] text-[#c2410c] dark:bg-[#4f82ff]/20 dark:text-[#93b5ff]"
                        }`}
                      >
                        {LANGUAGE_SHORT[s.language].slice(0, 2).toUpperCase()}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {s.customer_alias}
                        </span>
                        <span className="block truncate font-mono text-[11px] text-muted-foreground">
                          {s.awb} · {s.city}
                        </span>
                      </span>
                    </span>
                    <span className="truncate text-left text-xs font-medium">
                      {s.brand}
                    </span>
                    <span className="text-right font-mono text-xs tabular-nums">
                      {formatInr(s.cod_amount)}
                    </span>
                    <span className="truncate text-left text-xs text-muted-foreground">
                      {REASON_LABELS[s.reason_code]}
                    </span>
                    <span className="flex justify-center">
                      <span className={`qz-tag ${statusTag.cls}`}>
                        {statusTag.label}
                      </span>
                    </span>
                  </button>
                )
              })}
              {filteredRows.length === 0 && (
                <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
                  No shipments match this filter.
                </div>
              )}
            </div>
          </>
        )

      case "ai":
        return (
          <>
            <h2
              {...gripProps}
              className="qz-grip flex items-center gap-3 text-[20px] font-semibold tracking-[-0.01em] text-foreground"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <ShieldCheck className="size-5" />
              </span>
              <span>AI desk guard</span>
            </h2>

            <div className="qz-fit gap-2.5">
              {AI_TIPS.map((tip) => (
                <div
                  key={tip.title}
                  className="flex min-h-[72px] flex-1 flex-col justify-center rounded-2xl border border-primary/15 bg-[#fff6ef] px-4 py-2.5 dark:border-white/8 dark:bg-white/[0.06]"
                >
                  <h3 className="text-[15px] font-semibold text-foreground">
                    {tip.title}
                  </h3>
                  <p className="text-xs leading-snug text-muted-foreground">
                    {tip.detail}
                  </p>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => navigate("/queue")}
              className="mt-auto inline-flex h-11 w-full shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-[15px] font-semibold text-primary-foreground transition hover:bg-primary/90 active:scale-95"
            >
              Review queue
            </button>
          </>
        )

      case "radar":
        return (
          <>
            <div className="flex items-center gap-2">
              <h2 {...gripProps} className="qz-grip text-[16px] font-semibold">
                Live Tracking
              </h2>
              <button
                type="button"
                onClick={() => navigate("/radar")}
                className="qz-tag qz-tag-coral ml-auto cursor-pointer"
              >
                Open map
              </button>
              <button
                type="button"
                onClick={() => removeWidget("radar")}
                className="flex size-7 cursor-pointer items-center justify-center rounded-full bg-muted text-muted-foreground hover:text-foreground"
                title="Remove widget"
              >
                <X className="size-3.5" />
              </button>
            </div>
            <LiveTrackingMiniMap hotspots={hotspots} />
          </>
        )

      case "reach":
        return (
          <>
            <div className="flex items-center gap-2">
              <h2 {...gripProps} className="qz-grip text-[16px] font-semibold">
                Reach rate progress
              </h2>
              <span className="qz-tag qz-tag-lav ml-auto">Peak 96%</span>
              <button
                type="button"
                onClick={() => removeWidget("reach")}
                className="flex size-7 cursor-pointer items-center justify-center rounded-full bg-muted text-muted-foreground hover:text-foreground"
                title="Remove widget"
              >
                <X className="size-3.5" />
              </button>
            </div>
            <div className="flex min-h-0 flex-1 items-end justify-around border-b border-border pb-1">
              {REACH_BARS.map((bar, i) => (
                <div
                  key={bar.label}
                  className="flex h-full w-10 flex-col items-center justify-end"
                >
                  <span className="mb-1 font-mono text-[10px] text-muted-foreground">
                    {bar.value}%
                  </span>
                  <i
                    className={`qz-bar-col block w-7 rounded-t-md ${
                      bar.best
                        ? "bg-[#f97316] dark:bg-[#4f82ff]"
                        : "bg-[#f97316]/30 dark:bg-[#4f82ff]/32"
                    }`}
                    style={{
                      height: `${Math.max(12, bar.value * 0.78)}%`,
                      animationDelay: `${i * 55}ms`,
                    }}
                  />
                </div>
              ))}
            </div>
            <div className="flex justify-around text-[11px] text-muted-foreground">
              {REACH_BARS.map((bar) => (
                <span key={bar.label}>{bar.label}</span>
              ))}
            </div>
          </>
        )

      case "brands":
        return (
          <>
            <div className="flex items-center gap-2">
              <h2 {...gripProps} className="qz-grip text-[16px] font-semibold">
                Top brands
              </h2>
              <Store className="ml-auto size-4 text-muted-foreground" />
              <button
                type="button"
                onClick={() => removeWidget("brands")}
                className="flex size-7 cursor-pointer items-center justify-center rounded-full bg-muted text-muted-foreground hover:text-foreground"
                title="Remove widget"
              >
                <X className="size-3.5" />
              </button>
            </div>
            <div className="qz-fit justify-center">
              {brands.slice(0, 4).map((b, i) => (
                <button
                  key={b.brand_name}
                  type="button"
                  onClick={() =>
                    navigate(`/brands?brand=${encodeURIComponent(b.brand_name)}`)
                  }
                  className="flex cursor-pointer items-center gap-3 rounded-xl px-2 py-1 text-left transition hover:bg-muted"
                >
                  <span
                    className={`flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${PASTEL_TILES[i % PASTEL_TILES.length]}`}
                  >
                    {b.brand_name.slice(0, 2).toUpperCase()}
                  </span>
                  <span className="truncate text-sm font-medium">
                    {b.brand_name}
                  </span>
                  <span className="ml-auto font-mono text-xs text-muted-foreground">
                    {b.rto_rate_pct}% RTO
                  </span>
                </button>
              ))}
            </div>
          </>
        )
    }
  }

  return (
    <BaseLayout>
      {/* Top Quizvio Greeting + Action Pills */}
      <header className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <h1 className="text-[26px] leading-8 font-semibold tracking-[-0.02em]">
            Good afternoon, Fatima
          </h1>
          <p className="text-sm text-muted-foreground">
            {kpis?.rescued_count ?? 668} parcels rescued today ·{" "}
            {kpis?.fake_attempt_count ?? 52} Live Tracking flags ·{" "}
            {urgentCount} need a look
          </p>
        </div>

        {/* Add optional widgets pill row */}
        <div
          data-tour="home-toolbar"
          className="flex flex-wrap items-center gap-1.5"
        >
          {ADDABLE_IDS.map((id) => {
            const meta = WIDGET_META[id]
            const Icon = meta.addIcon!
            const active = layout.some((i) => i.id === id)
            return (
              <button
                key={id}
                type="button"
                disabled={active}
                onClick={() => addWidget(id)}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full bg-card px-3.5 text-xs font-medium transition hover:bg-accent disabled:cursor-default disabled:opacity-40"
              >
                <Plus className="size-3.5" />
                <Icon className="size-3.5 text-muted-foreground" />
                <span className="hidden sm:inline">{meta.addLabel}</span>
              </button>
            )
          })}
          <button
            type="button"
            onClick={resetLayout}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full bg-card px-4 text-sm font-medium transition hover:bg-accent active:scale-95"
          >
            <RotateCcw className="size-3.5" />
            Reset
          </button>
          <button
            type="button"
            onClick={saveLayout}
            className={`inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full px-5 text-sm font-medium transition active:scale-95 ${
              savedFlash
                ? "bg-[#0d9488] text-white dark:bg-[#2dd4bf] dark:text-[#0d1f1d]"
                : "bg-primary text-primary-foreground hover:bg-primary/90"
            }`}
          >
            {savedFlash && <Check className="size-4" />}
            {savedFlash ? "Saved" : "Save layout"}
          </button>
        </div>
      </header>

      {/* Hint */}
      <p className="-mt-3 hidden text-xs text-muted-foreground lg:block">
        Drag any widget by its title to rearrange · drag the bottom-right corner
        to resize · arrow keys move focused titles.
      </p>

      {/* 12-Column Spring Drag/Resize Board */}
      <div
        ref={boardRef}
        className={`qz-board ${heldId ? "is-editing" : ""}`}
        style={isWide ? { height: `${totalRows * stepH - GAP}px` } : undefined}
      >
        {/* Background editing cells */}
        {isWide &&
          Array.from({ length: totalRows * COLS }, (_, idx) => {
            const x = idx % COLS
            const y = Math.floor(idx / COLS)
            return (
              <i
                key={idx}
                className="qz-cell"
                style={{
                  left: `${x * colW}px`,
                  top: `${y * stepH}px`,
                  width: `${Math.max(0, colW - GAP)}px`,
                  height: `${ROW}px`,
                }}
              />
            )
          })}

        {/* Dashed lavender drop slot */}
        {isWide && slotPreview && (
          <i
            className="qz-slot"
            style={{
              transform: `translate(${slotPreview.x * colW}px, ${slotPreview.y * stepH}px)`,
              width: `${slotPreview.w * colW - GAP}px`,
              height: `${slotPreview.h * stepH - GAP}px`,
            }}
          />
        )}

        {/* Widgets */}
        {layout.map((item) => {
          const meta = WIDGET_META[item.id]
          const isHeld = heldId === item.id
          const style: React.CSSProperties | undefined = isWide
            ? isHeld && dragBox
              ? {
                  transform: `translate(${dragBox.x}px, ${dragBox.y}px)`,
                  width: `${dragBox.w}px`,
                  height: `${dragBox.h}px`,
                }
              : {
                  transform: `translate(${item.x * colW}px, ${item.y * stepH}px)`,
                  width: `${item.w * colW - GAP}px`,
                  height: `${item.h * stepH - GAP}px`,
                }
            : undefined

          const tourAttr =
            item.id === "hero"
              ? "home-hero"
              : item.id === "ai"
                ? "home-guard"
                : item.id === "shipments"
                  ? "home-table"
                  : undefined

          return (
            <article
              key={item.id}
              data-id={item.id}
              data-tour={tourAttr}
              style={style}
              className={[
                "qz-widget",
                meta.isInk ? "is-ink" : "",
                meta.compact ? "p-[16px_20px] gap-1" : "",
                isHeld ? "is-held" : "",
                isHeld && dragMode === "size" ? "is-sizing" : "",
                resizingWindow ? "no-motion" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              {renderWidget(item.id)}
              <b
                className="qz-handle"
                onPointerDown={(e) => beginDrag(e, item.id, "size")}
              />
            </article>
          )
        })}
      </div>
    </BaseLayout>
  )
}
