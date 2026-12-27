import * as React from "react"
import { motion } from "framer-motion"
import { Globe2 } from "lucide-react"

export interface LanguageItem {
  label: string
  count: number
  pct: number
}

interface LanguageRadialCardProps {
  title: string
  items: LanguageItem[]
}

const LANG_META: Record<
  string,
  { color: string; greeting: string; script: string; tag: string }
> = {
  Hinglish: {
    color: "#ff8c38",
    greeting: "Namaste!",
    script: "Latin + Hindi",
    tag: "HI-EN",
  },
  Hindi: {
    color: "#E8FF1F",
    greeting: "नमस्ते",
    script: "Devanagari",
    tag: "HI",
  },
  English: {
    color: "#3BF08C",
    greeting: "Hello!",
    script: "Latin",
    tag: "EN",
  },
  Tamil: {
    color: "#ff66a8",
    greeting: "வணக்கம்",
    script: "Tamil",
    tag: "TA",
  },
}

const FALLBACK_COLORS = ["#ff8c38", "#E8FF1F", "#3BF08C", "#ff66a8", "#9cb4ff"]

export function LanguageRadialCard({ title, items }: LanguageRadialCardProps) {
  const sorted = React.useMemo(
    () => [...items].sort((a, b) => b.pct - a.pct).slice(0, 4),
    [items]
  )
  const totalCount = React.useMemo(
    () => sorted.reduce((s, it) => s + it.count, 0),
    [sorted]
  )
  const [activeIdx, setActiveIdx] = React.useState<number>(0)

  const focused = sorted[activeIdx] ?? sorted[0]
  const focusedMeta = focused
    ? LANG_META[focused.label] ?? {
        color: FALLBACK_COLORS[activeIdx % FALLBACK_COLORS.length],
        greeting: focused.label,
        script: "Auto-detect",
        tag: focused.label.slice(0, 2).toUpperCase(),
      }
    : null

  const size = 216
  const cx = size / 2
  const cy = size / 2
  const strokeW = 11

  return (
    <div className="flex h-full min-h-0 flex-col justify-between gap-3 text-white">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-full bg-white/15 backdrop-blur-sm">
            <Globe2 className="size-3.5 text-[#E8FF1F]" />
          </span>
          <h2 className="font-display text-[16px] font-semibold tracking-[-0.02em] text-white">
            {title}
          </h2>
        </div>
        <span className="rounded-full bg-black/35 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-white/90">
          {sorted.length} active
        </span>
      </div>

      {/* Concentric Luminous Radial Rings */}
      <div className="relative mx-auto my-0.5 flex items-center justify-center">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="block overflow-visible"
          role="img"
          aria-label={`${title} distribution`}
        >
          {sorted.map((item, idx) => {
            const meta = LANG_META[item.label]
            const color = meta?.color ?? FALLBACK_COLORS[idx % FALLBACK_COLORS.length]
            const r = 92 - idx * 17
            const circumference = 2 * Math.PI * r
            // Fill proportional to share, visually scaled so smaller slices (e.g. 8% Tamil) remain crisp
            const visibleShare = Math.min(0.95, Math.max(0.1, (item.pct / 100) * 1.18))
            const targetOffset = circumference * (1 - visibleShare)
            const isSelected = activeIdx === idx

            return (
              <g
                key={item.label}
                transform={`rotate(-90 ${cx} ${cy})`}
                className="cursor-pointer"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => setActiveIdx(idx)}
              >
                <circle
                  cx={cx}
                  cy={cy}
                  r={r}
                  fill="none"
                  stroke="rgba(255,255,255,0.14)"
                  strokeWidth={strokeW}
                />
                <motion.circle
                  cx={cx}
                  cy={cy}
                  r={r}
                  fill="none"
                  stroke={color}
                  strokeWidth={isSelected ? strokeW + 2 : strokeW}
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  initial={{ strokeDashoffset: circumference }}
                  animate={{
                    strokeDashoffset: targetOffset,
                    opacity: activeIdx === idx ? 1 : 0.48,
                  }}
                  transition={{
                    strokeDashoffset: {
                      duration: 0.95,
                      delay: 0.1 + idx * 0.1,
                      ease: [0.22, 1, 0.36, 1],
                    },
                    opacity: { duration: 0.2 },
                  }}
                  style={{
                    filter: isSelected
                      ? `drop-shadow(0 0 8px ${color})`
                      : "none",
                  }}
                />
              </g>
            )
          })}
        </svg>

        {/* Center Live Greeting & Readout */}
        {focused && focusedMeta && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span
              className="font-mono text-[10px] font-bold uppercase tracking-wider"
              style={{ color: focusedMeta.color }}
            >
              {focused.label}
            </span>
            <span className="mt-0.5 font-mono text-[26px] leading-none font-bold text-white tabular-nums">
              {focused.pct}%
            </span>
            <span className="mt-1 text-[11px] font-medium text-white/80">
              {focusedMeta.greeting}
            </span>
          </div>
        )}
      </div>

      {/* 2x2 Interactive Script Selector Tiles */}
      <div className="grid grid-cols-2 gap-2">
        {sorted.map((item, idx) => {
          const meta = LANG_META[item.label] ?? {
            color: FALLBACK_COLORS[idx % FALLBACK_COLORS.length],
            greeting: item.label,
            script: "Auto",
            tag: item.label.slice(0, 2).toUpperCase(),
          }
          const isSelected = activeIdx === idx
          return (
            <button
              key={item.label}
              type="button"
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => setActiveIdx(idx)}
              className={`cursor-pointer rounded-2xl border px-3 py-2 text-left transition ${
                isSelected
                  ? "border-white/45 bg-white/18 shadow-md"
                  : "border-white/15 bg-black/22 hover:bg-white/12"
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-white">
                  <i
                    className="size-2 rounded-full"
                    style={{ background: meta.color }}
                  />
                  {item.label}
                </span>
                <span className="rounded bg-black/35 px-1.5 py-0.5 font-mono text-[9px] font-bold text-white/85">
                  {meta.tag}
                </span>
              </div>
              <div className="mt-1 flex items-baseline justify-between font-mono text-[11px]">
                <span className="font-bold text-white">{item.pct}%</span>
                <span className="text-white/70">
                  {item.count.toLocaleString("en-IN")}
                </span>
              </div>
              {/* Mini animated tick meter */}
              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/15">
                <motion.div
                  className="h-full rounded-full"
                  style={{ background: meta.color }}
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.min(100, item.pct)}%` }}
                  transition={{ duration: 0.75, delay: 0.12 + idx * 0.06 }}
                />
              </div>
            </button>
          )
        })}
      </div>

      {/* Footer note */}
      <div className="flex items-center justify-between border-t border-white/15 pt-2 text-[10.5px] text-white/75">
        <span>Sarvam 105B auto-detection</span>
        <span className="font-mono font-semibold text-white">
          {totalCount.toLocaleString("en-IN")} chats
        </span>
      </div>
    </div>
  )
}

export default LanguageRadialCard
