import * as React from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import L from "leaflet"
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  MapPin,
  Maximize2,
  PhoneCall,
  Search,
  X,
} from "lucide-react"
import { BaseLayout } from "@/components/layouts/base-layout"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useTheme } from "@/hooks/use-theme"
import { getRadarHotspots, getShipments } from "@/lib/api"
import { formatInr, LANGUAGE_SHORT, REASON_LABELS } from "@/lib/format"
import { useOpsStore } from "@/lib/ops-store"
import type { RadarHotspot, ShipmentRecord } from "@/lib/types"

// Free keyless OpenStreetMap tiles (no CARTO API KEY REQUIRED watermark!)
const TILE_OSM = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"

export default function RadarPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { theme } = useTheme()
  const openVoiceRescue = useOpsStore((s) => s.openVoiceRescue)
  const datasetVersion = useOpsStore((s) => s.datasetVersion)

  const mapContainerRef = React.useRef<HTMLDivElement | null>(null)
  const mapRef = React.useRef<L.Map | null>(null)
  const tileRef = React.useRef<L.TileLayer | null>(null)
  const markersRef = React.useRef<L.LayerGroup | null>(null)
  const cardRefs = React.useRef<Record<string, HTMLButtonElement | null>>({})

  const [hotspots, setHotspots] = React.useState<RadarHotspot[]>([])
  const [shipments, setShipments] = React.useState<ShipmentRecord[]>([])
  const [selectedPin, setSelectedPin] = React.useState<string | null>(null)
  const [hoveredPin, setHoveredPin] = React.useState<string | null>(null)
  const [detailOpen, setDetailOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [filterMode, setFilterMode] = React.useState<
    "all" | "hotspot" | "active" | "healthy"
  >("all")
  const [showHeatmap, setShowHeatmap] = React.useState(true)
  const heatLayerRef = React.useRef<L.LayerGroup | null>(null)

  const isDark = React.useMemo(() => {
    if (theme === "dark") return true
    if (theme === "light") return false
    if (typeof window !== "undefined") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches
    }
    return false
  }, [theme])

  React.useEffect(() => {
    void Promise.all([getRadarHotspots(), getShipments()]).then(([rows, s]) => {
      setHotspots(rows)
      setShipments(s)
      const qPin = searchParams.get("pincode")
      const initial =
        (qPin && rows.find((r) => r.pincode === qPin)) ||
        rows.find((r) => r.severity === "hotspot") ||
        rows[0]
      if (initial) {
        setSelectedPin(initial.pincode)
        if (qPin) setDetailOpen(true)
      }
    })
  }, [searchParams, datasetVersion])

  // Initialize Leaflet map once
  React.useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return
    const map = L.map(mapContainerRef.current, {
      center: [22.9734, 78.6569],
      zoom: 5,
      zoomControl: false,
    })
    L.control.zoom({ position: "topright" }).addTo(map)
    tileRef.current = L.tileLayer(TILE_OSM, {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 18,
    }).addTo(map)
    heatLayerRef.current = L.layerGroup().addTo(map)
    markersRef.current = L.layerGroup().addTo(map)
    mapRef.current = map

    const ro = new ResizeObserver(() => map.invalidateSize())
    ro.observe(mapContainerRef.current)

    return () => {
      ro.disconnect()
      map.remove()
      mapRef.current = null
      tileRef.current = null
      heatLayerRef.current = null
      markersRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  React.useEffect(() => {
    const el = mapContainerRef.current
    if (!el) return
    el.style.filter = isDark ? "invert(0.92) hue-rotate(180deg) brightness(0.92)" : ""
  }, [isDark])

  const visibleHotspots = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return hotspots
      .filter((h) => (filterMode === "all" ? true : h.severity === filterMode))
      .filter((h) =>
        q
          ? `${h.pincode} ${h.city} ${h.hub_name}`.toLowerCase().includes(q)
          : true
      )
      .sort((a, b) => b.fake_count - a.fake_count)
  }, [hotspots, filterMode, query])

  const selected = React.useMemo(
    () => hotspots.find((h) => h.pincode === selectedPin) ?? null,
    [hotspots, selectedPin]
  )

  const focusHub = React.useCallback((h: RadarHotspot, openSheet = false) => {
    setSelectedPin(h.pincode)
    if (openSheet) setDetailOpen(true)
    mapRef.current?.flyTo([h.lat, h.lon], Math.max(mapRef.current.getZoom(), 6), {
      duration: 0.6,
    })
    cardRefs.current[h.pincode]?.scrollIntoView({
      behavior: "smooth",
      inline: "center",
      block: "nearest",
    })
  }, [])

  // Restrained, data-calibrated risk overlay (no giant uniform glowing red blobs!)
  React.useEffect(() => {
    const hg = heatLayerRef.current
    if (!hg) return
    hg.clearLayers()
    if (!showHeatmap) return

    visibleHotspots.forEach((h) => {
      const cases = h.healthy_count + h.active_count + h.fake_count
      const rto = h.rto_rate_pct
      const isHigh = h.severity === "hotspot"
      const isElevated = h.severity === "active"
      // Only high-attention hubs show crimson; normal hubs stay calm teal/amber
      const color = isHigh ? "#dc2626" : isElevated ? "#d97706" : "#0d9488"
      const volFactor = Math.min(1, Math.log10(Math.max(1, cases) + 1) / 2.4)
      const radiusM = (isHigh ? 28_000 : isElevated ? 20_000 : 14_000) + volFactor * 26_000
      const fillOpacity = isHigh ? 0.34 : isElevated ? 0.18 : 0.10

      const circle = L.circle([h.lat, h.lon], {
        radius: radiusM,
        color,
        weight: isHigh ? 1.5 : 1,
        opacity: isHigh ? 0.65 : 0.35,
        fillColor: color,
        fillOpacity,
      })
      circle.bindTooltip(
        `<div style="font-family:system-ui;font-size:11px;line-height:1.4;">
          <strong>${h.city}</strong> (${h.pincode})<br/>
          Cases: <b>${cases}</b> · Flags: <b>${h.fake_count}</b> · RTO risk: <b>${rto}%</b>
        </div>`,
        { direction: "top", sticky: true }
      )
      circle.on("click", () => focusHub(h, true))
      circle.addTo(hg)
    })
  }, [visibleHotspots, showHeatmap, focusHub])

  // Pill-style Places Map markers synced with selection & hover
  React.useEffect(() => {
    const group = markersRef.current
    if (!group) return
    group.clearLayers()

    visibleHotspots.forEach((h) => {
      const isSelected = h.pincode === selectedPin
      const isHovered = h.pincode === hoveredPin
      const bg = isSelected
        ? isDark
          ? "#4f82ff"
          : "#f97316"
        : h.severity === "hotspot"
          ? isDark
            ? "#3a1d28"
            : "#ffe6ea"
          : h.severity === "active"
            ? isDark
              ? "#1a2540"
              : "#fff1e6"
            : isDark
              ? "#122b26"
              : "#e6f7f5"
      const fg = isSelected
        ? "#ffffff"
        : h.severity === "hotspot"
          ? isDark
            ? "#fda4af"
            : "#be123c"
          : h.severity === "active"
            ? isDark
              ? "#93b5ff"
              : "#c2410c"
            : isDark
              ? "#6ee7b7"
              : "#0f766e"
      const dotBg = isSelected
        ? "#ffffff"
        : h.severity === "hotspot"
          ? "#fb7185"
          : h.severity === "active"
            ? isDark
              ? "#5b8cff"
              : "#f97316"
            : isDark
              ? "#34d399"
              : "#0d9488"
      const scale = isSelected ? 1.12 : isHovered ? 1.06 : 1
      const pulse =
        h.severity === "hotspot"
          ? `<span class="hotspot-ring" style="background:rgb(225 29 72 / 0.38);inset:-6px;border-radius:9999px;"></span>`
          : ""
      const label =
        h.fake_count > 0 ? `${h.city} · ${h.fake_count}` : `${h.city}`

      const icon = L.divIcon({
        className: "",
        html: `<div style="position:relative;display:inline-flex;align-items:center;justify-content:center;transform:translate(-50%,-50%) scale(${scale});transition:transform .2s cubic-bezier(.22,1.3,.36,1);cursor:pointer;">
          ${pulse}
          <span style="position:relative;display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:9999px;background:${bg};color:${fg};font-family:'Lato',system-ui,sans-serif;font-size:11.5px;font-weight:700;white-space:nowrap;border:1.5px solid #fff;box-shadow:0 3px 10px rgb(31 25 22 / ${isSelected ? 0.24 : 0.12});">
            <span style="width:6px;height:6px;border-radius:9999px;background:${dotBg};"></span>
            ${label}
          </span>
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      })

      const marker = L.marker([h.lat, h.lon], {
        icon,
        zIndexOffset: isSelected ? 1000 : isHovered ? 500 : 0,
      })
      marker.on("click", () => focusHub(h, false))
      marker.on("mouseover", () => setHoveredPin(h.pincode))
      marker.on("mouseout", () => setHoveredPin(null))
      marker.addTo(group)
    })
  }, [visibleHotspots, selectedPin, hoveredPin, focusHub, isDark])

  const linkedShipments = React.useMemo(() => {
    if (!selected) return []
    return shipments.filter(
      (s) =>
        s.pincode === selected.pincode ||
        selected.awbs.includes(s.awb) ||
        s.city.toLowerCase() === selected.city.toLowerCase()
    )
  }, [selected, shipments])

  const hotspotCount = hotspots.filter((h) => h.severity === "hotspot").length
  const totalFlags = hotspots.reduce((sum, h) => sum + h.fake_count, 0)

  return (
    <BaseLayout fullHeight>
      <div
        data-tour="radar-map"
        className="relative isolate flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {/* Full-Stage Leaflet Map */}
        <div ref={mapContainerRef} className="h-full w-full flex-1" />

        {/* Floating Top Search & Filter Pill Bar (Places Map UX) */}
        <div className="pointer-events-none absolute top-4 right-14 left-4 z-[400] flex flex-wrap items-center gap-2">
          <div className="pointer-events-auto flex items-center gap-2 rounded-full bg-card/95 px-3 py-1.5 shadow-lg backdrop-blur">
            <MapPin className="size-4 text-[#be123c] dark:text-[#fda4af]" />
            <span className="text-sm font-semibold">Live Tracking</span>
            <span className="qz-tag qz-tag-coral">{totalFlags} flags</span>
          </div>

          <div className="pointer-events-auto relative w-48 sm:w-56">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search city or pincode..."
              className="h-9 rounded-full border-transparent bg-card/95 pl-8 text-xs shadow-lg backdrop-blur"
            />
          </div>

          <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-full bg-card/95 p-1 shadow-lg backdrop-blur">
            {(
              [
                { id: "all", label: `All (${hotspots.length})` },
                { id: "hotspot", label: `Flagged (${hotspotCount})` },
                { id: "active", label: "Active" },
                { id: "healthy", label: "Healthy" },
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setFilterMode(btn.id)}
                className={`cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium transition ${
                  filterMode === btn.id
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {btn.label}
              </button>
            ))}
            <button
              type="button"
              data-tour="radar-risk-toggle"
              onClick={() => setShowHeatmap((v) => !v)}
              className={`cursor-pointer rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                showHeatmap
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Risk Layer {showHeatmap ? "ON" : "OFF"}
            </button>
          </div>
          {showHeatmap && (
            <div className="pointer-events-auto flex items-center gap-2.5 rounded-full bg-card/95 px-3 py-1.5 text-[10px] font-medium text-muted-foreground shadow-lg backdrop-blur">
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full bg-teal-600" />
                Low &lt;22%
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full bg-amber-600" />
                Elevated 22–34%
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full bg-red-600" />
                High ≥35% RTO
              </span>
            </div>
          )}
        </div>

        {/* Floating Bottom Horizontal Place-Cards Carousel (synced with map pins) */}
        <div className="pointer-events-none absolute right-0 bottom-4 left-0 z-[400] px-4">
          <div className="pointer-events-auto flex gap-3 overflow-x-auto pb-1">
            {visibleHotspots.map((h) => {
              const isSelected = h.pincode === selectedPin
              const isHovered = h.pincode === hoveredPin
              const tag =
                h.severity === "hotspot"
                  ? { label: "Flagged", cls: "qz-tag-coral" }
                  : h.severity === "active"
                    ? { label: "Active AI", cls: "qz-tag-orange" }
                    : { label: "Healthy", cls: "qz-tag-lime" }
              return (
                <button
                  key={h.pincode}
                  ref={(el) => {
                    cardRefs.current[h.pincode] = el
                  }}
                  type="button"
                  onClick={() => focusHub(h, false)}
                  onMouseEnter={() => setHoveredPin(h.pincode)}
                  onMouseLeave={() => setHoveredPin(null)}
                  className={`flex w-[268px] shrink-0 cursor-pointer flex-col gap-2 rounded-[22px] bg-card/96 p-4 text-left shadow-lg backdrop-blur transition-all duration-200 ${
                    isSelected
                      ? "ring-2 ring-primary -translate-y-1"
                      : isHovered
                        ? "-translate-y-0.5 ring-1 ring-border"
                        : "ring-1 ring-black/5 dark:ring-white/10"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-sm font-semibold">
                          {h.pincode}
                        </span>
                        <span className="truncate text-sm font-medium text-muted-foreground">
                          {h.city}
                        </span>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {h.hub_name}
                      </p>
                    </div>
                    <span className={`qz-tag ${tag.cls}`}>{tag.label}</span>
                  </div>

                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-foreground">
                      {h.healthy_count + h.active_count + h.fake_count} cases
                    </span>
                    <span className="text-muted-foreground">·</span>
                    <span className="font-mono font-semibold text-[#be123c] dark:text-[#fda4af]">
                      {h.fake_count} flags
                    </span>
                    <span className="text-muted-foreground">·</span>
                    <span className="font-mono text-muted-foreground">
                      {h.rto_rate_pct}% RTO
                    </span>
                    <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-semibold text-foreground">
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(e) => {
                          e.stopPropagation()
                          focusHub(h, true)
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.stopPropagation()
                            focusHub(h, true)
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 transition hover:bg-primary hover:text-primary-foreground"
                      >
                        <Maximize2 className="size-3" />
                        Inspect
                      </span>
                    </span>
                  </div>
                </button>
              )
            })}
            {visibleHotspots.length === 0 && (
              <div className="rounded-[22px] bg-card/95 px-5 py-4 text-xs text-muted-foreground shadow-lg">
                No hubs match that search.
              </div>
            )}
          </div>
        </div>

        {/* Stage Detail Overlay (opens cleanly on Inspect — Places Map detail pattern) */}
        {detailOpen && selected && (
          <div className="absolute inset-y-4 right-4 z-[500] flex w-[calc(100%-2rem)] max-w-[390px] flex-col overflow-hidden rounded-[24px] bg-card shadow-2xl ring-1 ring-black/8 dark:ring-white/10">
            <div className="flex items-start justify-between gap-3 bg-gradient-to-br from-[#241b16] to-[#171210] p-5 text-white dark:from-[#171e30] dark:to-[#101420]">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-[#f97316] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white dark:bg-[#4f82ff]">
                    {selected.pincode}
                  </span>
                  <span className="text-xs text-neutral-300">
                    {selected.rto_rate_pct}% RTO rate
                  </span>
                </div>
                <h2 className="mt-2 text-lg font-semibold leading-tight">
                  {selected.hub_name}
                </h2>
                <p className="text-xs text-neutral-400">{selected.city}</p>
              </div>
              <button
                type="button"
                onClick={() => setDetailOpen(false)}
                className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/12 text-white transition hover:bg-white/20"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
              {/* Pastel Breakdown Tiles */}
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-2xl bg-[#ffe6ea] p-3 dark:bg-[#fb7185]/18">
                  <div className="font-mono text-xl font-bold text-[#be123c] dark:text-[#fda4af]">
                    {selected.fake_count}
                  </div>
                  <div className="text-[11px] font-medium text-[#be123c]/85 dark:text-[#fda4af]/90">
                    Flags
                  </div>
                </div>
                <div className="rounded-2xl bg-[#fff1e6] p-3 dark:bg-[#4f82ff]/18">
                  <div className="font-mono text-xl font-bold text-[#c2410c] dark:text-[#93b5ff]">
                    {selected.active_count}
                  </div>
                  <div className="text-[11px] font-medium text-[#c2410c]/85 dark:text-[#93b5ff]/90">
                    Active AI
                  </div>
                </div>
                <div className="rounded-2xl bg-[#e6f7f5] p-3 dark:bg-[#34d399]/18">
                  <div className="font-mono text-xl font-bold text-[#0f766e] dark:text-[#6ee7b7]">
                    {selected.healthy_count}
                  </div>
                  <div className="text-[11px] font-medium text-[#0f766e]/85 dark:text-[#6ee7b7]/90">
                    Healthy
                  </div>
                </div>
              </div>

              {selected.sample_complaint && (
                <div className="rounded-2xl bg-muted p-4">
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold">
                    <AlertTriangle className="size-3.5 text-[#be123c] dark:text-[#fda4af]" />
                    <span>Latest Customer Report</span>
                  </div>
                  <p className="text-xs leading-relaxed text-foreground/90">
                    “{selected.sample_complaint}”
                  </p>
                </div>
              )}

              <div>
                <h3 className="mb-2.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  Shipments at this hub
                </h3>
                {linkedShipments.length === 0 ? (
                  <div className="flex items-center gap-2 rounded-2xl bg-muted/60 p-4 text-xs text-muted-foreground">
                    <CheckCircle2 className="size-4 text-[#0f766e] dark:text-[#5eead4]" />
                    <span>No open escalations tied to this hub right now.</span>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {linkedShipments.map((s) => (
                      <div
                        key={s.awb}
                        className="rounded-2xl border bg-background/70 p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold">
                            {s.awb}
                          </span>
                          <span className="qz-tag">
                            {LANGUAGE_SHORT[s.language]} · {formatInr(s.cod_amount)}
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-medium">
                          {s.customer_alias} · {s.brand} ·{" "}
                          {REASON_LABELS[s.reason_code]}
                        </p>
                        <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                          “{s.last_message_preview}”
                        </p>
                        <div className="mt-3 flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 flex-1 rounded-full text-xs"
                            onClick={() => openVoiceRescue(s)}
                          >
                            <PhoneCall className="size-3" data-icon="inline-start" />
                            Voice Call
                          </Button>
                          <Button
                            size="sm"
                            className="h-8 flex-1 rounded-full bg-primary text-xs text-primary-foreground hover:bg-primary/90"
                            onClick={() => navigate(`/queue?awb=${s.awb}`)}
                          >
                            Open Chat
                            <ArrowRight className="size-3" data-icon="inline-end" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </BaseLayout>
  )
}
