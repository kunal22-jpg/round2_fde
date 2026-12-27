import { useEffect, useId, useState } from "react"
import {
  Area,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

export interface RtoPoint {
  label: string
  fullLabel: string
  current: number
  previous: number
}

const DEFAULT_RTO_DATA: RtoPoint[] = [
  { label: "W0", fullLabel: "Baseline (Pre-Pilot)", current: 31.0, previous: 31.0 },
  { label: "W1", fullLabel: "Pilot Week 1", current: 28.9, previous: 31.2 },
  { label: "W2", fullLabel: "Pilot Week 2", current: 27.1, previous: 30.8 },
  { label: "W3", fullLabel: "Pilot Week 3", current: 25.4, previous: 31.4 },
  { label: "W4", fullLabel: "Pilot Week 4", current: 23.8, previous: 31.1 },
  { label: "W5", fullLabel: "Week 5 (Proj)", current: 22.6, previous: 30.9 },
  { label: "W6", fullLabel: "Week 6 (Proj)", current: 21.8, previous: 31.0 },
]

function useAnimatedNumber(target: number, duration = 420) {
  const [val, setVal] = useState(target)
  useEffect(() => {
    let raf = 0
    const start = performance.now()
    const from = val
    const delta = target - from
    if (Math.abs(delta) < 0.01) {
      setVal(target)
      return
    }
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      setVal(from + delta * eased)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, duration])
  return val
}

function ActiveDot({ cx: x, cy: y }: { cx?: number; cy?: number }) {
  if (x === undefined || y === undefined) return null
  return (
    <g>
      <circle cx={x} cy={y} r={8} fill="var(--primary)" opacity={0.22} />
      <circle
        cx={x}
        cy={y}
        r={4.5}
        fill="var(--primary)"
        stroke="var(--card)"
        strokeWidth={2}
      />
    </g>
  )
}

export function RtoTrajectoryCard({
  data,
  title = "RTO Rate Reduction",
}: {
  data?: RtoPoint[]
  title?: string
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const gradientId = useId()
  const series = data && data.length > 0 ? data : DEFAULT_RTO_DATA
  const latest = series[series.length - 1]
  const point =
    activeIndex !== null && activeIndex >= 0 && activeIndex < series.length
      ? series[activeIndex]
      : null

  const headlineValue = point ? point.current : latest.current
  const comparison = point ? point.previous : latest.previous
  const ppDiff = +(headlineValue - comparison).toFixed(1)
  const label = point ? point.fullLabel : title
  const display = useAnimatedNumber(headlineValue)

  const yMax = Math.max(...series.map((d) => Math.max(d.current, d.previous)))
  const yMin = Math.min(...series.map((d) => Math.min(d.current, d.previous)))

  return (
    <section className="flex h-[344px] min-w-0 flex-1 flex-col gap-5 rounded-[24px] border border-border bg-card p-5 shadow-2xs">
      {/* Header matching BoardUI RevenueChartCard */}
      <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <div className="flex items-center gap-2.5">
            <p className="font-display text-3xl font-semibold tracking-tight whitespace-nowrap text-foreground tabular-nums">
              {display.toFixed(1)}%
            </p>
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                ppDiff < 0
                  ? "bg-[#e6f7f5] text-[#0f766e] dark:bg-[#34d399]/18 dark:text-[#6ee7b7]"
                  : ppDiff > 0
                    ? "bg-[#ffe6ea] text-[#be123c] dark:bg-[#fb7185]/18 dark:text-[#fda4af]"
                    : "bg-muted text-muted-foreground"
              }`}
            >
              {ppDiff > 0 ? `+${ppDiff}` : ppDiff} pp
            </span>
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {comparison.toFixed(1)}% manual baseline{" "}
            {point ? "that week" : "(target < 24%)"}
          </p>
        </div>

        <dl className="flex shrink-0 items-center gap-4 text-xs font-medium text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-primary" aria-hidden />
            <dt>AI Pilot</dt>
          </div>
          <div className="flex items-center gap-1.5">
            <span
              className="size-2 rounded-full bg-muted-foreground/45"
              aria-hidden
            />
            <dt>Manual Baseline</dt>
          </div>
        </dl>
      </div>

      {/* Chart */}
      <div className="min-h-0 w-full flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={series}
            margin={{ top: 6, right: 8, bottom: 0, left: 0 }}
            onMouseMove={(state) => {
              const index = Number(state?.activeTooltipIndex)
              if (state?.isTooltipActive && Number.isFinite(index)) {
                setActiveIndex(index)
              }
            }}
            onMouseLeave={() => setActiveIndex(null)}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop
                  offset="0%"
                  stopColor="var(--primary)"
                  stopOpacity={0.28}
                />
                <stop
                  offset="100%"
                  stopColor="var(--primary)"
                  stopOpacity={0}
                />
              </linearGradient>
            </defs>
            <YAxis
              width={42}
              domain={[Math.floor(yMin - 3), Math.ceil(yMax + 2)]}
              tickCount={4}
              tickFormatter={(v) => `${v}%`}
              tickLine={false}
              axisLine={false}
              tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
            />
            <XAxis
              dataKey="label"
              tickLine={false}
              axisLine={false}
              tickMargin={10}
              interval="preserveStartEnd"
              tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
            />
            <Tooltip
              content={() => null}
              cursor={{
                stroke: "var(--border)",
                strokeWidth: 1,
                strokeDasharray: "4 4",
              }}
            />
            <Line
              type="monotone"
              dataKey="previous"
              stroke="var(--muted-foreground)"
              strokeOpacity={0.5}
              strokeWidth={2}
              strokeDasharray="5 5"
              dot={false}
              activeDot={false}
              isAnimationActive
              animationDuration={450}
            />
            <Area
              type="monotone"
              dataKey="current"
              stroke="none"
              fill={`url(#${gradientId})`}
              isAnimationActive
              animationDuration={450}
            />
            <Line
              type="monotone"
              dataKey="current"
              stroke="var(--primary)"
              strokeWidth={2.5}
              dot={false}
              activeDot={<ActiveDot />}
              isAnimationActive
              animationDuration={450}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}
