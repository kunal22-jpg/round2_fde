import * as React from "react"
import { motion } from "framer-motion"
import StatsCounter from "@/components/stats-counter"
import { getOverviewAnalytics } from "@/lib/api"
import { useOpsStore } from "@/lib/ops-store"
import type { OverviewAnalytics } from "@/lib/types"

const P2 = (r: number, a: number): [number, number] => [
  r * Math.cos((a * Math.PI) / 180),
  r * Math.sin((a * Math.PI) / 180),
]

const BAR_COLORS = ["#ff7a2f", "#E8FF1F", "#5b8cff", "#3BF08C", "#ff4d8d", "#c084fc"]

export function RescuePulseCard() {
  const kpis = useOpsStore((s) => s.kpis)
  const datasetVersion = useOpsStore((s) => s.datasetVersion)
  const dataSource = useOpsStore((s) => s.dataSource)
  const [data, setData] = React.useState<OverviewAnalytics | null>(null)

  React.useEffect(() => {
    void getOverviewAnalytics().then(setData).catch(() => {})
  }, [datasetVersion, dataSource])

  const rescuedPct = kpis?.rescued_pct ?? 76.2
  const contactedPct = kpis?.contacted_pct ?? 98.5
  const totalNdrs = kpis?.total_ndrs ?? 968

  const mix = React.useMemo(() => {
    if (data?.resolution_mix && data.resolution_mix.length > 0) {
      return data.resolution_mix.slice(0, 6)
    }
    return [
      { label: "Re-attempt", count: 342, pct: 35, avgMins: "18m", cost: "₹0.02" },
      { label: "Address Fix", count: 186, pct: 19, avgMins: "22m", cost: "₹0.03" },
      { label: "UPI Switch", count: 140, pct: 15, avgMins: "14m", cost: "₹0.02" },
      { label: "Clean RTO", count: 138, pct: 14, avgMins: "11m", cost: "₹0.02" },
      { label: "Voice Call", count: 96, pct: 10, avgMins: "41m", cost: "₹1.31" },
      { label: "STOP Guard", count: 66, pct: 7, avgMins: "6m", cost: "₹0.01" },
    ]
  }, [data])

  const maxCount = Math.max(1, ...mix.map((m) => m.count))
  const ticks = 46
  const rescuedRatio = Math.min(1, Math.max(0, rescuedPct / 100))

  return (
    <div className="flex min-h-0 flex-1 flex-col justify-between gap-3 overflow-hidden">
      {/* Top: BIG Half-Circle Radial Tick Gauge */}
      <div className="flex shrink-0 items-center justify-between gap-4 rounded-2xl border border-current/12 bg-current/[0.045] px-4 py-3">
        <div className="w-[215px] max-w-[60%] shrink-0 sm:w-[230px]">
          <svg
            viewBox="-132 -128 264 140"
            className="w-full"
            aria-label={`Rescued ${rescuedPct.toFixed(1)}%`}
          >
            {Array.from({ length: ticks + 1 }).map((_, i) => {
              const f = i / ticks
              const a = 180 + f * 180
              const [x1, y1] = P2(120, a)
              const [x2, y2] = P2(i % 6 === 0 ? 94 : 103, a)
              const color =
                f <= rescuedRatio
                  ? f < 0.45
                    ? "#ff7a2f"
                    : "#a8e61e"
                  : "currentColor"
              return (
                <line
                  key={i}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={color}
                  strokeOpacity={f <= rescuedRatio ? 1 : 0.18}
                  strokeWidth={3.8}
                  strokeLinecap="round"
                />
              )
            })}
            <text
              y="-22"
              textAnchor="middle"
              fontSize="44"
              fontWeight="500"
              fill="currentColor"
              style={{ fontFamily: "var(--font-mono-stack)" }}
            >
              {rescuedPct.toFixed(0)}
              <tspan fontSize="17" dy="-17" opacity="0.7">
                %
              </tspan>
            </text>
            <text
              y="0"
              textAnchor="middle"
              fontSize="11"
              fontWeight="500"
              fill="currentColor"
              opacity="0.65"
            >
              auto-rescued
            </text>
          </svg>
        </div>

        <div className="flex flex-1 flex-col gap-3 text-right">
          <div>
            <div className="text-[10.5px] font-medium uppercase tracking-wider opacity-65">
              First-Contact Reach
            </div>
            <div className="font-mono text-2xl font-bold leading-tight text-[#ff7a2f] dark:text-[#ff9c5e]">
              <StatsCounter value={contactedPct} decimals={1} suffix="%" />
            </div>
          </div>
          <div>
            <div className="text-[10.5px] font-medium uppercase tracking-wider opacity-65">
              Total Cases
            </div>
            <div className="font-mono text-2xl font-semibold leading-tight">
              <StatsCounter value={totalNdrs} />
            </div>
          </div>
        </div>
      </div>

      {/* Bottom: BIG Capsule Outcome Bars */}
      <div className="flex min-h-0 flex-1 flex-col justify-between rounded-2xl border border-current/12 bg-current/[0.045] px-4 py-3">
        <div className="flex shrink-0 items-center justify-between text-[10.5px] font-semibold uppercase tracking-wider opacity-70">
          <span>Outcome Mix</span>
          <span className="font-mono">{mix.length} channels</span>
        </div>
        <div className="mt-2 flex min-h-[125px] flex-1 items-end justify-between gap-2.5">
          {mix.map((m, idx) => {
            const hPct = Math.max(14, Math.round((m.count / maxCount) * 100))
            return (
              <div
                key={m.label}
                className="flex h-full flex-1 flex-col items-center justify-end gap-1.5"
              >
                <span className="font-mono text-[11px] font-bold opacity-95">
                  {m.pct}%
                </span>
                <div className="relative flex w-full max-w-[36px] flex-1 items-end overflow-hidden rounded-full bg-current/14">
                  <motion.div
                    initial={{ height: 0 }}
                    animate={{ height: `${hPct}%` }}
                    transition={{
                      duration: 0.78,
                      delay: 0.08 + idx * 0.07,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                    className="w-full rounded-full"
                    style={{
                      background: BAR_COLORS[idx % BAR_COLORS.length],
                    }}
                  />
                </div>
                <span className="w-full truncate text-center font-mono text-[10px] font-medium opacity-75">
                  {m.label.split(" ")[0]}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
