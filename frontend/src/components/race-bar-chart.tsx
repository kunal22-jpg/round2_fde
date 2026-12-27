import * as React from "react"
import { Pause, Play, RotateCcw } from "lucide-react"

export interface RaceBarItem {
  id: string
  label: string
  group?: string
}

export interface RaceBarFrame {
  period: string
  values: Record<string, number>
}

export interface RaceBarGroup {
  id: string
  label: string
  color?: string
}

export interface RaceBarChartProps {
  items: RaceBarItem[]
  frames: RaceBarFrame[]
  label: string
  groups?: RaceBarGroup[]
  formatValue?: (value: number) => string
  formatTick?: (value: number) => string
  bars?: number
  frame?: number
  defaultFrame?: number
  onFrameChange?: (index: number) => void
  playing?: boolean
  defaultPlaying?: boolean
  onPlayingChange?: (playing: boolean) => void
  autoPlay?: boolean
  frameDuration?: number
  loop?: boolean
  highlight?: string
  className?: string
}

const DEFAULT_SERIES_COLORS = [
  "#ff7a2f", // flame orange
  "#3BF08C", // emerald neon
  "#6e8eff", // cobalt electric
  "#E8FF1F", // acid lime
  "#ff4d8d", // berry rose
  "#a78bfa", // soft violet
]

const defaultCompact = (v: number) => {
  const abs = Math.abs(v)
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`
  if (abs >= 1_000) return `${(v / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}K`
  return Math.round(v).toLocaleString("en-IN")
}

function niceTicks(maxVal: number, count = 4): number[] {
  if (maxVal <= 0) return [0]
  const raw = maxVal / count
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw
  const out: number[] = []
  for (let v = 0; v <= maxVal * 1.02; v += step) out.push(Math.round(v))
  return out.length > 1 ? out : [0, Math.round(maxVal)]
}

export function RaceBarChart({
  items,
  frames,
  label,
  groups,
  formatValue = defaultCompact,
  formatTick = defaultCompact,
  bars = 6,
  frame: controlledFrame,
  defaultFrame = 0,
  onFrameChange,
  playing: controlledPlaying,
  defaultPlaying = false,
  onPlayingChange,
  autoPlay = true,
  frameDuration = 1500,
  loop = true,
  highlight,
  className = "",
}: RaceBarChartProps) {
  const rootRef = React.useRef<HTMLElement | null>(null)
  const plotRef = React.useRef<HTMLDivElement | null>(null)
  const [inView, setInView] = React.useState(false)
  const [hasAutoStarted, setHasAutoStarted] = React.useState(false)
  const [reduceMotion, setReduceMotion] = React.useState(false)
  const [plotWidth, setPlotWidth] = React.useState(520)
  const [focusedRank, setFocusedRank] = React.useState<number | null>(null)

  const [uncontrolledFrame, setUncontrolledFrame] = React.useState(
    Math.min(Math.max(0, defaultFrame), Math.max(0, frames.length - 1))
  )
  const [uncontrolledPlaying, setUncontrolledPlaying] = React.useState(defaultPlaying)

  const isFrameControlled = controlledFrame !== undefined
  const isPlayingControlled = controlledPlaying !== undefined

  const activeFrame = isFrameControlled ? controlledFrame : uncontrolledFrame
  const isPlaying = isPlayingControlled ? controlledPlaying : uncontrolledPlaying

  const setFrameSafe = React.useCallback(
    (next: number) => {
      const clamped = Math.min(Math.max(0, next), Math.max(0, frames.length - 1))
      if (!isFrameControlled) setUncontrolledFrame(clamped)
      onFrameChange?.(clamped)
    },
    [frames.length, isFrameControlled, onFrameChange]
  )

  const setPlayingSafe = React.useCallback(
    (next: boolean) => {
      if (!isPlayingControlled) setUncontrolledPlaying(next)
      onPlayingChange?.(next)
    },
    [isPlayingControlled, onPlayingChange]
  )

  // Continuous playhead position for smooth interpolation between frames
  const [pos, setPos] = React.useState(activeFrame)
  const targetPosRef = React.useRef(activeFrame)
  const currentPosRef = React.useRef(activeFrame)
  const isDraggingRef = React.useRef(false)
  const [hoverInfo, setHoverInfo] = React.useState<{
    id: string
    label: string
    group?: string
    value: number
    rank: number
    color: string
    x: number
    y: number
  } | null>(null)

  React.useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)")
    setReduceMotion(mq.matches)
    const onChange = () => setReduceMotion(mq.matches)
    mq.addEventListener("change", onChange)
    return () => mq.removeEventListener("change", onChange)
  }, [])

  // Observe visibility to autoplay once & pause when offscreen
  React.useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const io = new IntersectionObserver(
      ([entry]) => {
        setInView(entry.isIntersecting)
        if (entry.isIntersecting && autoPlay && !hasAutoStarted && !reduceMotion && frames.length > 1) {
          setHasAutoStarted(true)
          setPlayingSafe(true)
        }
      },
      { threshold: 0.25 }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [autoPlay, hasAutoStarted, reduceMotion, frames.length, setPlayingSafe])

  // Track responsive plot width
  React.useEffect(() => {
    const el = plotRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      setPlotWidth(Math.round(e.contentRect.width))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Keep target synced when external/discrete frame changes
  React.useEffect(() => {
    targetPosRef.current = activeFrame
    if (reduceMotion) {
      currentPosRef.current = activeFrame
      setPos(activeFrame)
    }
  }, [activeFrame, reduceMotion])

  // Advance period while playing & visible
  React.useEffect(() => {
    if (!isPlaying || !inView || frames.length < 2) return
    const timer = window.setInterval(() => {
      if (isDraggingRef.current) return
      const next = activeFrame + 1
      if (next >= frames.length) {
        if (loop) {
          setFrameSafe(0)
        } else {
          setPlayingSafe(false)
        }
      } else {
        setFrameSafe(next)
      }
    }, Math.max(450, frameDuration))
    return () => window.clearInterval(timer)
  }, [isPlaying, inView, frames.length, activeFrame, frameDuration, loop, setFrameSafe, setPlayingSafe])

  // Critically damped spring animation loop for smooth continuous interpolation
  React.useEffect(() => {
    if (reduceMotion) return
    let raf = 0
    let lastTime = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000)
      lastTime = now
      const diff = targetPosRef.current - currentPosRef.current
      if (Math.abs(diff) > 0.001) {
        const speed = Math.abs(diff) > 1.5 ? 3.2 : 2.1
        currentPosRef.current += diff * Math.min(1, dt * speed)
        setPos(currentPosRef.current)
        raf = requestAnimationFrame(tick)
      } else if (currentPosRef.current !== targetPosRef.current) {
        currentPosRef.current = targetPosRef.current
        setPos(currentPosRef.current)
      }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [activeFrame, reduceMotion])

  // Group color map
  const groupColorMap = React.useMemo(() => {
    const map = new Map<string, string>()
    if (groups && groups.length > 0) {
      groups.forEach((g, idx) => {
        map.set(g.id, g.color ?? DEFAULT_SERIES_COLORS[idx % DEFAULT_SERIES_COLORS.length])
      })
    }
    return map
  }, [groups])

  const getColor = (item: RaceBarItem, idx: number) => {
    if (item.group && groupColorMap.has(item.group)) {
      return groupColorMap.get(item.group)!
    }
    return DEFAULT_SERIES_COLORS[idx % DEFAULT_SERIES_COLORS.length]
  }

  // Interpolated rows at continuous playhead `pos`
  const frameCount = frames.length
  const i0 = Math.max(0, Math.min(frameCount - 1, Math.floor(pos)))
  const i1 = Math.max(0, Math.min(frameCount - 1, i0 + 1))
  const t = Math.max(0, Math.min(1, pos - i0))

  const rows = React.useMemo(() => {
    if (frameCount === 0) return []
    const f0 = frames[i0]?.values ?? {}
    const f1 = frames[i1]?.values ?? {}
    return items.map((item, idx) => {
      const v0 = f0[item.id] ?? 0
      const v1 = f1[item.id] ?? 0
      const value = v0 + (v1 - v0) * t
      return {
        ...item,
        color: getColor(item, idx),
        value,
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, frames, i0, i1, t, groupColorMap, frameCount])

  const ranked = React.useMemo(() => {
    return [...rows].sort((a, b) => b.value - a.value)
  }, [rows])

  const rankById = React.useMemo(() => {
    const m = new Map<string, number>()
    ranked.forEach((r, idx) => m.set(r.id, idx))
    return m
  }, [ranked])

  const visibleCount = Math.min(bars, ranked.length)
  const maxVal = Math.max(1, ranked[0]?.value ?? 1) * 1.08
  const ticks = niceTicks(maxVal, plotWidth < 380 ? 3 : 4)
  const rowH = 38
  const rowGap = 10
  const stride = rowH + rowGap
  const plotH = Math.max(180, visibleCount * stride - rowGap + 24)
  const compact = plotWidth < 400
  const labelColW = compact ? 0 : 108

  const currentPeriod = frames[activeFrame]?.period ?? ""
  const leader = ranked[0]

  const togglePlay = () => {
    if (activeFrame >= frames.length - 1 && !isPlaying) {
      setFrameSafe(0)
      setPlayingSafe(true)
    } else {
      setPlayingSafe(!isPlaying)
    }
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault()
      togglePlay()
    } else if (e.key === "ArrowRight") {
      e.preventDefault()
      setPlayingSafe(false)
      setFrameSafe(activeFrame + 1)
    } else if (e.key === "ArrowLeft") {
      e.preventDefault()
      setPlayingSafe(false)
      setFrameSafe(activeFrame - 1)
    } else if (e.key === "Home") {
      e.preventDefault()
      setPlayingSafe(false)
      setFrameSafe(0)
    } else if (e.key === "End") {
      e.preventDefault()
      setPlayingSafe(false)
      setFrameSafe(frames.length - 1)
    } else if (e.key === "ArrowDown") {
      e.preventDefault()
      setFocusedRank((r) => (r === null ? 0 : Math.min(visibleCount - 1, r + 1)))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setFocusedRank((r) => (r === null ? 0 : Math.max(0, r - 1)))
    } else if (e.key === "Escape") {
      setFocusedRank(null)
      setHoverInfo(null)
    }
  }

  const handleScrub = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value)
    setPlayingSafe(false)
    setFrameSafe(val)
    currentPosRef.current = val
    targetPosRef.current = val
    setPos(val)
  }

  return (
    <figure
      ref={rootRef}
      aria-label={label}
      className={`flex h-full min-h-0 flex-col gap-3 ${className}`}
    >
      {/* Header row with title, rolling period & play button */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-foreground">
            {label}
          </h2>
          {groups && groups.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              {groups.slice(0, 5).map((g, idx) => (
                <span key={g.id} className="inline-flex items-center gap-1.5">
                  <i
                    className="size-2 rounded-full"
                    style={{
                      background:
                        g.color ?? DEFAULT_SERIES_COLORS[idx % DEFAULT_SERIES_COLORS.length],
                    }}
                  />
                  {g.label}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <div className="text-right">
            <div className="font-mono text-[22px] leading-none font-bold tracking-tight text-foreground tabular-nums transition-all">
              {currentPeriod}
            </div>
            {leader && (
              <div className="mt-0.5 truncate text-[10.5px] font-medium text-muted-foreground">
                #1 {leader.label}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={togglePlay}
            aria-label={
              isPlaying
                ? "Pause race chart"
                : activeFrame >= frames.length - 1
                  ? "Replay race chart"
                  : "Play race chart"
            }
            className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground shadow-md transition hover:scale-105 active:scale-95"
          >
            {isPlaying ? (
              <Pause className="size-3.5" />
            ) : activeFrame >= frames.length - 1 ? (
              <RotateCcw className="size-3.5" />
            ) : (
              <Play className="size-3.5 translate-x-[0.5px]" />
            )}
          </button>
        </div>
      </div>

      {/* Interactive animated bar plot */}
      <div
        ref={plotRef}
        role="group"
        tabIndex={0}
        aria-label={`${label}. Use Left and Right arrows to step periods, Space to play or pause.`}
        onKeyDown={onKeyDown}
        className="relative flex-1 overflow-hidden rounded-2xl border border-border/70 bg-background/45 px-3 pt-3 pb-6 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ minHeight: plotH }}
      >
        {/* Value axis vertical gridlines */}
        <div
          className="pointer-events-none absolute inset-y-2 right-3"
          style={{ left: compact ? 12 : labelColW + 16 }}
        >
          {ticks.map((tick) => {
            const pct = Math.min(100, (tick / maxVal) * 100)
            return (
              <div
                key={tick}
                className="absolute inset-y-0 border-l border-border/55"
                style={{ left: `${pct}%` }}
              >
                <span className="absolute -bottom-0.5 left-1 -translate-x-1/2 font-mono text-[9.5px] text-muted-foreground">
                  {formatTick(tick)}
                </span>
              </div>
            )
          })}
        </div>

        {/* Racing bars */}
        <div className="relative" style={{ height: visibleCount * stride - rowGap }}>
          {rows.map((row) => {
            const rank = rankById.get(row.id) ?? ranked.length
            const visible = rank < visibleCount
            const isHighlighted = highlight === row.id || focusedRank === rank
            const y = visible ? rank * stride : visibleCount * stride + 18
            const widthPct = Math.max(4, Math.min(100, (row.value / maxVal) * 100))

            return (
              <div
                key={row.id}
                onPointerEnter={(e) =>
                  setHoverInfo({
                    id: row.id,
                    label: row.label,
                    group: row.group,
                    value: row.value,
                    rank: rank + 1,
                    color: row.color,
                    x: e.clientX,
                    y: e.clientY,
                  })
                }
                onPointerMove={(e) =>
                  setHoverInfo((prev) =>
                    prev ? { ...prev, x: e.clientX, y: e.clientY } : null
                  )
                }
                onPointerLeave={() => setHoverInfo(null)}
                className="absolute inset-x-0 flex items-center"
                style={{
                  height: rowH,
                  transform: `translate3d(0, ${y}px, 0)`,
                  opacity: visible ? 1 : 0,
                  pointerEvents: visible ? "auto" : "none",
                  transition: reduceMotion
                    ? "none"
                    : "transform 850ms cubic-bezier(0.22, 1.12, 0.36, 1), opacity 350ms ease",
                }}
              >
                {!compact && (
                  <div
                    className={`flex shrink-0 items-center justify-end gap-1.5 pr-2.5 text-right text-xs ${
                      isHighlighted
                        ? "font-bold text-foreground"
                        : "font-medium text-foreground/85"
                    }`}
                    style={{ width: labelColW }}
                  >
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {rank + 1}
                    </span>
                    <span className="truncate">{row.label}</span>
                  </div>
                )}

                <div className="relative flex h-full flex-1 items-center">
                  <div
                    className={`relative flex h-[30px] items-center rounded-xl px-2.5 shadow-sm transition-shadow ${
                      isHighlighted ? "ring-2 ring-foreground/60 shadow-md" : ""
                    }`}
                    style={{
                      width: `${widthPct}%`,
                      background: `linear-gradient(90deg, ${row.color} 0%, ${row.color}dd 100%)`,
                      boxShadow: `0 6px 18px -8px ${row.color}aa`,
                    }}
                  >
                    {compact && (
                      <span className="truncate text-[11px] font-bold text-[#0c0e12]">
                        {row.label}
                      </span>
                    )}
                    {widthPct > 32 && (
                      <span
                        className={`ml-auto font-mono text-[11px] font-bold whitespace-nowrap ${
                          row.color === "#E8FF1F" || row.color === "#3BF08C"
                            ? "text-[#0c1204]"
                            : "text-white"
                        }`}
                      >
                        {formatValue(row.value)}
                      </span>
                    )}
                  </div>
                  {widthPct <= 32 && (
                    <span className="ml-2 font-mono text-[11px] font-semibold text-foreground whitespace-nowrap">
                      {formatValue(row.value)}
                    </span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Interactive Timeline Scrubber */}
      {frames.length > 1 && (
        <div className="flex items-center gap-3 px-0.5">
          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
            {frames[0]?.period}
          </span>
          <input
            type="range"
            role="slider"
            aria-label="Timeline period"
            aria-valuemin={0}
            aria-valuemax={frames.length - 1}
            aria-valuenow={activeFrame}
            aria-valuetext={currentPeriod}
            min={0}
            max={frames.length - 1}
            step={1}
            value={activeFrame}
            onPointerDown={() => {
              isDraggingRef.current = true
            }}
            onPointerUp={() => {
              isDraggingRef.current = false
            }}
            onChange={handleScrub}
            className="h-2 w-full cursor-pointer appearance-none rounded-full bg-foreground/15 accent-primary"
          />
          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
            {frames[frames.length - 1]?.period}
          </span>
        </div>
      )}

      {/* Hover Tooltip */}
      {hoverInfo && (
        <div
          role="tooltip"
          className="pointer-events-none fixed z-50 rounded-xl border border-border bg-popover/95 px-3 py-2 text-xs text-popover-foreground shadow-xl backdrop-blur-md"
          style={{
            left: Math.min(hoverInfo.x + 14, window.innerWidth - 190),
            top: Math.max(8, hoverInfo.y - 68),
          }}
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <i
              className="size-2 rounded-full"
              style={{ background: hoverInfo.color }}
            />
            #{hoverInfo.rank} {hoverInfo.label}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            {currentPeriod} ·{" "}
            <strong className="text-foreground">
              {formatValue(hoverInfo.value)}
            </strong>
          </div>
        </div>
      )}

      {/* Polite live region + accessible table */}
      <div className="sr-only" aria-live="polite">
        {currentPeriod}: leader is {leader?.label ?? "none"} with{" "}
        {leader ? formatValue(leader.value) : "0"}.
      </div>
      <table className="sr-only">
        <caption>{label}</caption>
        <thead>
          <tr>
            <th>Item</th>
            {frames.map((f) => (
              <th key={f.period}>{f.period}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((it) => (
            <tr key={it.id}>
              <td>{it.label}</td>
              {frames.map((f) => (
                <td key={f.period}>{formatValue(f.values[it.id] ?? 0)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

export default RaceBarChart
