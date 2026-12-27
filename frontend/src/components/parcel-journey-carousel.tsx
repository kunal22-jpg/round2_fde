import * as React from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MessageCircle,
  Navigation,
  ShieldAlert,
} from "lucide-react"
import DepthCarousel, { type DepthCarouselItem } from "@/components/depth-carousel"
import { useTheme } from "@/hooks/use-theme"
import { formatInr, LANGUAGE_SHORT, REASON_LABELS, STATE_META } from "@/lib/format"
import type { ShipmentRecord } from "@/lib/types"

interface ParcelJourneyCarouselProps {
  shipments: ShipmentRecord[]
  onSelectIndex?: (idx: number) => void
}

/** Pick up to 8 shipments spanning diverse states, brands, reasons & languages. */
function pickDiverseShipments(list: ShipmentRecord[], max = 8): ShipmentRecord[] {
  if (list.length <= max) return list
  const picked: ShipmentRecord[] = []
  const used = new Set<string>()
  const seenBrands = new Set<string>()
  const seenStates = new Set<string>()
  const seenLangs = new Set<string>()

  // Pass 1: maximize unique state + language + brand combinations
  for (const s of list) {
    if (picked.length >= max) break
    if (
      !seenStates.has(s.state) ||
      !seenLangs.has(s.language) ||
      !seenBrands.has(s.brand)
    ) {
      picked.push(s)
      used.add(s.awb)
      seenStates.add(s.state)
      seenLangs.add(s.language)
      seenBrands.add(s.brand)
    }
  }
  // Pass 2: fill remaining slots with distinct reasons / fake attempts
  for (const s of list) {
    if (picked.length >= max) break
    if (!used.has(s.awb) && s.fake_attempt_flag) {
      picked.push(s)
      used.add(s.awb)
    }
  }
  for (const s of list) {
    if (picked.length >= max) break
    if (!used.has(s.awb)) {
      picked.push(s)
      used.add(s.awb)
    }
  }
  return picked
}

const ACCENT_BY_STATE: Record<
  ShipmentRecord["state"],
  { glow: string; badge: string }
> = {
  RESOLVED: {
    glow: "from-emerald-500/18 via-[var(--popover)] to-[var(--background)]",
    badge: "text-emerald-700 border-emerald-500/35 bg-emerald-500/12 dark:text-emerald-300",
  },
  AWAITING_INTENT: {
    glow: "from-amber-500/18 via-[var(--popover)] to-[var(--background)]",
    badge: "text-amber-800 border-amber-500/35 bg-amber-500/14 dark:text-amber-300",
  },
  AWAITING_CONFIRMATION: {
    glow: "from-sky-500/18 via-[var(--popover)] to-[var(--background)]",
    badge: "text-sky-800 border-sky-500/35 bg-sky-500/14 dark:text-sky-300",
  },
  HANDED_TO_OPS: {
    glow: "from-rose-500/20 via-[var(--popover)] to-[var(--background)]",
    badge: "text-rose-800 border-rose-500/35 bg-rose-500/14 dark:text-rose-300",
  },
  OPTED_OUT: {
    glow: "from-slate-500/18 via-[var(--popover)] to-[var(--background)]",
    badge: "text-slate-700 border-slate-500/35 bg-slate-500/14 dark:text-slate-300",
  },
  CLOSED_ABUSE: {
    glow: "from-zinc-500/20 via-[var(--popover)] to-[var(--background)]",
    badge: "text-zinc-700 border-zinc-500/35 bg-zinc-500/14 dark:text-zinc-300",
  },
}

export function ParcelJourneyCarousel({
  shipments,
  onSelectIndex,
}: ParcelJourneyCarouselProps) {
  const { theme } = useTheme()
  const isDark =
    theme === "dark" ||
    (theme === "system" &&
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches)

  const diverse = React.useMemo(
    () => pickDiverseShipments(shipments, 8),
    [shipments]
  )

  const items = React.useMemo<DepthCarouselItem[]>(() => {
    return diverse.map((record) => {
      const style = ACCENT_BY_STATE[record.state]
      const totalCost = record.llm_cost_inr + record.voice_cost_inr
      const snippet =
        record.last_message_preview ||
        record.messages[record.messages.length - 1]?.text_masked ||
        "Outbound WhatsApp message queued for customer."

      return {
        key: record.awb,
        alt: `#${record.awb}`,
        content: (
          <div
            className={`flex h-full w-full flex-col gap-3 bg-gradient-to-br ${style.glow} p-4 text-foreground`}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-2 border-b border-border/60 pb-2.5">
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-primary">
                  {record.brand}
                </div>
                <div className="font-mono text-[18px] leading-tight font-bold tracking-tight text-foreground">
                  #{record.awb}
                </div>
              </div>
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${style.badge}`}
              >
                <span
                  className={`size-1.5 rounded-full ${STATE_META[record.state].dotClass}`}
                />
                {STATE_META[record.state].label}
              </span>
            </div>

            {/* Real customer / AI message preview */}
            <div className="rounded-xl border border-border/60 bg-background/50 p-3">
              <div className="mb-1 flex items-center justify-between text-[10px] text-muted-foreground">
                <span className="inline-flex items-center gap-1 font-medium">
                  <MessageCircle className="size-3 text-primary" />
                  Latest {LANGUAGE_SHORT[record.language]} reply
                </span>
                <span className="font-mono">{record.messages.length} turns</span>
              </div>
              <p className="line-clamp-2 text-[11px] leading-snug text-foreground/90">
                “{snippet}”
              </p>
            </div>

            {/* Rescue Step Pills */}
            <div className="grid grid-cols-1 gap-2 rounded-xl border border-border/50 bg-background/40 p-3">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <Navigation className="size-3.5 text-primary" />
                  NDR Reason
                </span>
                <span className="truncate font-semibold text-foreground">
                  {REASON_LABELS[record.reason_code]}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <Clock className="size-3.5 text-primary" />
                  {record.resolution_mins ? "Resolved in" : "First contact"}
                </span>
                <span className="font-mono font-semibold text-foreground">
                  {record.resolution_mins ?? record.first_contact_mins} mins
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  {record.fake_attempt_flag ? (
                    <AlertTriangle className="size-3.5 text-destructive" />
                  ) : (
                    <CheckCircle2 className="size-3.5 text-primary" />
                  )}
                  Audit Check
                </span>
                <span
                  className={`font-semibold ${
                    record.fake_attempt_flag ? "text-destructive" : "text-foreground"
                  }`}
                >
                  {record.fake_attempt_flag ? (
                    <span className="inline-flex items-center gap-1">
                      <ShieldAlert className="size-3" />
                      Fake Flagged
                    </span>
                  ) : (
                    `Verified · Att #${record.attempt_no}`
                  )}
                </span>
              </div>
            </div>

            {/* Bottom Unique Metadata */}
            <div className="mt-auto grid grid-cols-2 gap-2 text-[10px]">
              <div className="rounded-xl border border-border/50 bg-background/45 px-2.5 py-2">
                <div className="text-muted-foreground">Customer · Hub</div>
                <div className="truncate font-semibold text-foreground">
                  {record.customer_alias} · {record.pincode}
                </div>
              </div>
              <div className="rounded-xl border border-border/50 bg-background/45 px-2.5 py-2 text-right">
                <div className="text-muted-foreground">COD · AI Cost</div>
                <div className="font-mono font-semibold text-foreground">
                  {formatInr(record.cod_amount)} · {formatInr(totalCost, 2)}
                </div>
              </div>
            </div>
          </div>
        ),
      }
    })
  }, [diverse])

  if (items.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center text-xs text-foreground/65">
        Loading shipments...
      </div>
    )
  }

  return (
    <DepthCarousel
      items={items}
      depth={150}
      spread={60}
      tilt={20}
      tiltDirection="right"
      perspective={1400}
      visibleCards={4}
      falloff={0.2}
      blur={4}
      autoplay={true}
      autoplayDelay={3000}
      loop={true}
      cardWidth={310}
      cardHeight={340}
      radius={20}
      tint={isDark ? "#05060a" : "#c6cee3"}
      duration={700}
      ease="power3.out"
      showControls={false}
      showIndicators={true}
      onChange={(idx) => {
        const rec = diverse[idx]
        if (!rec) return
        const origIdx = shipments.findIndex((s) => s.awb === rec.awb)
        onSelectIndex?.(origIdx >= 0 ? origIdx : idx)
      }}
    />
  )
}
