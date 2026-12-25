import { useEffect, useState, type ComponentType } from "react"
import { ArrowUpRight } from "lucide-react"

export interface StageBarItem {
  id: string
  label: string
  value: number
  displayValue: string
  meta?: string
  barColor: string
  icon?: ComponentType<{ className?: string }>
  onClick?: () => void
}

export function StageBarsCard({
  title,
  subtitle,
  items,
  totalLabel,
  totalDisplay,
  totalBadge,
  actionLabel,
  onAction,
  labelWidthClass = "w-28 sm:w-32",
  className = "",
}: {
  title: string
  subtitle?: string
  items: StageBarItem[]
  totalLabel?: string
  totalDisplay: string
  totalBadge?: string
  actionLabel?: string
  onAction?: () => void
  labelWidthClass?: string
  className?: string
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true))
    return () => cancelAnimationFrame(id)
  }, [])

  const maxValue = Math.max(1, ...items.map((i) => i.value))
  const hovered = hoveredId
    ? items.find((i) => i.id === hoveredId) ?? null
    : null

  const sharePct = hovered
    ? Math.round((hovered.value / maxValue) * 100)
    : 100

  return (
    <section
      className={`flex min-h-[344px] min-w-0 flex-col gap-5 rounded-[24px] border border-border bg-card p-5 shadow-2xs ${className}`}
      onMouseLeave={() => setHoveredId(null)}
    >
      {/* Header with dynamic hover headline */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">
            {hovered ? hovered.label : totalLabel || title}
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-2">
            <h3 className="font-display text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {hovered ? hovered.displayValue : totalDisplay}
            </h3>
            <span
              className="inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold"
              style={
                hovered
                  ? {
                      backgroundColor: hovered.barColor,
                      color: "#111111",
                    }
                  : undefined
              }
            >
              {!hovered ? (
                <span className="rounded-full bg-accent px-2.5 py-0.5 text-accent-foreground -mx-2.5 -my-0.5">
                  {totalBadge || title}
                </span>
              ) : (
                hovered.meta || `${sharePct}% of top`
              )}
            </span>
          </div>
          {subtitle && (
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {hovered
                ? `${sharePct}% relative to top row · click to inspect`
                : subtitle}
            </p>
          )}
        </div>

        {actionLabel && onAction && (
          <button
            type="button"
            onClick={onAction}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-muted px-3 py-1.5 text-[11px] font-semibold text-foreground transition hover:bg-primary hover:text-primary-foreground"
          >
            {actionLabel}
            <ArrowUpRight className="size-3" />
          </button>
        )}
      </div>

      {/* Label | Bright Solid Pill Bar on Track | Value % */}
      <div className="flex flex-1 flex-col justify-center gap-3">
        {items.map((item, idx) => {
          const widthPct = Math.max(8, (item.value / maxValue) * 100)
          const isHovered = hoveredId === item.id
          const isDimmed = hoveredId !== null && !isHovered
          const barShare = Math.round((item.value / maxValue) * 100)
          const Icon = item.icon

          return (
            <button
              key={item.id}
              type="button"
              onMouseEnter={() => setHoveredId(item.id)}
              onFocus={() => setHoveredId(item.id)}
              onBlur={() => setHoveredId(null)}
              onClick={item.onClick}
              className={`flex w-full items-center gap-3 text-left transition-opacity duration-200 ${
                item.onClick ? "cursor-pointer" : "cursor-default"
              } ${isDimmed ? "opacity-35" : "opacity-100"}`}
            >
              {/* Left label outside track */}
              <span
                className={`${labelWidthClass} shrink-0 truncate text-right text-xs font-medium text-muted-foreground`}
              >
                {item.label}
              </span>

              {/* Pill Track + Vivid Solid Fill */}
              <span className="relative flex h-7 min-w-0 flex-1 items-center overflow-hidden rounded-full bg-muted/85">
                <span
                  aria-hidden="true"
                  className={`relative flex h-full items-center rounded-full px-2 transition-[width,filter] duration-500 ease-out ${
                    isHovered ? "brightness-95 saturate-110" : ""
                  }`}
                  style={{
                    width: mounted ? `${widthPct}%` : "0%",
                    minWidth: mounted ? "28px" : "0px",
                    backgroundColor: item.barColor,
                    transitionDelay: mounted ? `${idx * 50}ms` : "0ms",
                  }}
                >
                  {Icon && (
                    <Icon className="size-3.5 shrink-0 text-[#111111]/85" />
                  )}
                </span>
              </span>

              {/* Right Value + Share % outside track */}
              <span className="flex w-[88px] shrink-0 items-baseline justify-end gap-1.5 font-mono text-xs tabular-nums">
                <span className="font-semibold text-foreground">
                  {item.displayValue}
                </span>
                <span className="w-8 text-right text-[11px] text-muted-foreground">
                  {barShare}%
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
