import * as React from "react"
import { motion } from "framer-motion"
import {
  CheckCircle2,
  FlaskConical,
  IndianRupee,
  Loader2,
  Play,
  ShieldCheck,
  XCircle,
} from "lucide-react"
import { BaseLayout } from "@/components/layouts/base-layout"
import StatsCounter from "@/components/stats-counter"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import { getEvalSummary, runEvalHarness } from "@/lib/api"
import { useOpsStore } from "@/lib/ops-store"
import {
  ACTION_LABELS,
  formatDateTimeIst,
  formatInr,
  LANGUAGE_SHORT,
} from "@/lib/format"
import type { EvalSummary } from "@/lib/types"

const P2 = (r: number, a: number): [number, number] => [
  r * Math.cos((a * Math.PI) / 180),
  r * Math.sin((a * Math.PI) / 180),
]

function RadialTickGauge({
  passPct,
  edgePct,
}: {
  passPct: number
  edgePct: number
}) {
  const ticks = 48
  const passRatio = Math.min(1, Math.max(0, passPct / 100))
  const edgeRatio = Math.min(1, Math.max(0, edgePct / 100))
  return (
    <svg
      viewBox="-140 -140 280 156"
      className="mx-auto w-full max-w-[270px]"
      aria-label={`Overall accuracy ${passPct.toFixed(1)}%`}
    >
      {Array.from({ length: ticks + 1 }).map((_, i) => {
        const f = i / ticks
        const a = 180 + f * 180
        const [x1, y1] = P2(124, a)
        const [x2, y2] = P2(i % 6 === 0 ? 100 : 108, a)
        const color =
          f <= passRatio
            ? "#8be000"
            : f <= Math.min(1, passRatio + (1 - passRatio) * edgeRatio)
              ? "#ff9b54"
              : "currentColor"
        return (
          <line
            key={i}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke={color}
            strokeWidth={3.2}
            strokeLinecap="round"
            style={
              f <= passRatio || f <= Math.min(1, passRatio + (1 - passRatio) * edgeRatio)
                ? undefined
                : { stroke: "currentColor", opacity: 0.18 }
            }
          />
        )
      })}
      <text
        y="-24"
        textAnchor="middle"
        fontSize="44"
        fontWeight="300"
        fill="currentColor"
        style={{ fontFamily: "var(--font-mono-stack)" }}
      >
        {passPct.toFixed(0)}
        <tspan fontSize="16" dy="-18" fill="currentColor" opacity="0.65">
          %
        </tspan>
      </text>
      <text
        y="-2"
        textAnchor="middle"
        fontSize="11"
        fontWeight="500"
        fill="currentColor"
        opacity="0.6"
      >
        outcome accuracy
      </text>
    </svg>
  )
}

function TickProgress({ pct, accent = "#E8FF1F" }: { pct: number; accent?: string }) {
  const n = 34
  const ratio = Math.min(1, Math.max(0, pct / 100))
  return (
    <div className="mt-3 flex items-end gap-[2.5px]">
      {Array.from({ length: n }).map((_, i) => {
        const on = i / (n - 1) <= ratio
        const tall = i % 6 === 0
        return (
          <span
            key={i}
            className={`flex-1 rounded-full transition-colors ${on ? "" : "bg-foreground/15"}`}
            style={{
              height: tall ? 14 : 9,
              background: on ? accent : undefined,
            }}
          />
        )
      })}
    </div>
  )
}

export default function EvalsPage() {
  const datasetVersion = useOpsStore((s) => s.datasetVersion)
  const [evalData, setEvalData] = React.useState<EvalSummary | null>(null)
  const [running, setRunning] = React.useState(false)

  React.useEffect(() => {
    void getEvalSummary().then(setEvalData)
  }, [datasetVersion])

  const handleRunEval = async () => {
    if (running) return
    setRunning(true)
    try {
      const result = await runEvalHarness(20)
      setEvalData(result)
      toast.add({
        type: "success",
        title: `Live Sarvam eval finished (${result.total_chats} chats)`,
        description: `Outcome accuracy ${result.overall_accuracy_pct}% (${result.passed_chats}/${result.total_chats} passed) · ${formatInr(result.total_run_cost_inr, 2)} total cost.`,
      })
    } catch (err) {
      toast.add({
        type: "error",
        title: "Live eval failed",
        description:
          err instanceof Error ? err.message : "Check Sarvam API server.",
      })
    } finally {
      setRunning(false)
    }
  }

  const failedCount = evalData
    ? Math.max(0, evalData.total_chats - evalData.passed_chats)
    : 0

  return (
    <BaseLayout
      title="Eval Lab (G1)"
      description="Accuracy scorecard across the 300 gold conversations in sample_conversations.jsonl, plus live Sarvam 105B re-runs."
      headerAction={
        <div data-tour="evals-run-live">
          <Button
            size="sm"
            disabled={running}
            onClick={() => void handleRunEval()}
            className="rounded-full bg-gradient-to-r from-[#ff7a2f] to-[#ff4d8d] px-4 text-white shadow-md hover:opacity-95"
          >
            {running ? (
              <>
                <Loader2 className="size-3.5 animate-spin" data-icon="inline-start" />
                Running live eval...
              </>
            ) : (
              <>
                <Play className="size-3.5" data-icon="inline-start" />
                Run Live Eval (20 chats)
              </>
            )}
          </Button>
        </div>
      }
    >
      {evalData && (
        <div data-tour="evals-bento" className="flex flex-col gap-4">
          {evalData.run_id === "none" && (
            <div className="rounded-2xl border border-sky-400/35 bg-sky-500/12 px-4 py-3 text-xs text-sky-900 dark:text-sky-200">
              <strong>No live eval run saved yet.</strong> Click{" "}
              <strong>Run Live Eval</strong> above to execute real predictions
              against <span className="font-mono">sample_conversations.jsonl</span>.
            </div>
          )}
          {evalData.model_stack.includes("Uploaded Eval") && (
            <div className="rounded-2xl border border-amber-400/35 bg-amber-500/12 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
              <strong>Note:</strong> Showing client-side rule check on your uploaded file. Click{" "}
              <strong>Run Live Eval (20 chats)</strong> for real Sarvam 105B predictions.
            </div>
          )}
          {evalData.is_unlabeled && (
            <div className="rounded-2xl border border-amber-400/35 bg-amber-500/12 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
              <strong>Unlabeled Upload Detected:</strong> No{" "}
              <span className="font-mono">gold_action</span> column found — showing predicted action distribution below.
            </div>
          )}

          {/* ROW 1: Finance-Bento Glowing Electric-Blue Hero + Half-Circle Tick Gauge */}
          <div className="grid grid-cols-12 gap-4">
            <motion.section
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45 }}
              className="cursor-target glow-card-cobalt relative col-span-12 overflow-hidden rounded-[26px] p-6 lg:col-span-8"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <FlaskConical className="size-4 text-[#E8FF1F]" />
                  Model Accuracy Overview
                </div>
                <span className="rounded-full bg-current/[0.1] px-3 py-1 font-mono text-[11px] backdrop-blur-sm">
                  {evalData.model_stack}
                </span>
              </div>

              <div className="mt-5 flex flex-wrap items-end gap-4">
                <div className="font-mono text-[46px] leading-none font-light tracking-tight sm:text-[58px]">
                  <StatsCounter
                    value={evalData.overall_accuracy_pct}
                    decimals={1}
                    suffix="%"
                  />
                </div>
                <div className="pb-2">
                  <div className="font-mono text-sm font-semibold text-[#E8FF1F]">
                    ↑ {evalData.passed_chats} / {evalData.total_chats} passed
                  </div>
                  <div className="text-xs opacity-65">
                    Last run {formatDateTimeIst(evalData.ran_at)} IST
                  </div>
                </div>
              </div>

              {/* Action accuracy ribbon bars */}
              <div className="mt-6 flex flex-wrap gap-2">
                {evalData.action_metrics.slice(0, 6).map((m) => (
                  <div
                    key={m.action}
                    className="min-w-[100px] flex-1 rounded-2xl border border-current/15 bg-current/[0.06] p-3 backdrop-blur-sm"
                  >
                    <div className="truncate text-[10px] font-medium uppercase tracking-wide opacity-70">
                      {m.label}
                    </div>
                    <div className="mt-1 font-mono text-lg font-semibold">
                      {m.accuracy_pct.toFixed(0)}%
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-current/15">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.min(100, m.accuracy_pct)}%`,
                          background:
                            m.accuracy_pct >= 90
                              ? "#E8FF1F"
                              : m.accuracy_pct >= 75
                                ? "#FFB37A"
                                : "#ff6ea6",
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </motion.section>

            {/* Right: Graphite Allocation-style Tick Gauge Card */}
            <motion.section
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.06 }}
              className="cursor-target glow-card-graphite relative col-span-12 flex flex-col justify-between overflow-hidden rounded-[26px] p-5 lg:col-span-4"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">Pass Split</span>
                <span className="rounded-full bg-current/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold">
                  Target 90%+
                </span>
              </div>

              <div className="my-2">
                <RadialTickGauge
                  passPct={evalData.overall_accuracy_pct}
                  edgePct={evalData.edge_case_pass_pct}
                />
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="flex items-center justify-between border-t border-current/12 pt-2">
                  <span className="inline-flex items-center gap-2 opacity-80">
                    <i className="size-2 rounded-full bg-[#8be000]" />
                    Passed
                  </span>
                  <span className="font-mono font-semibold">{evalData.passed_chats}</span>
                </div>
                <div className="flex items-center justify-between border-t border-current/12 pt-2">
                  <span className="inline-flex items-center gap-2 opacity-80">
                    <i className="size-2 rounded-full bg-[#ff9b54]" />
                    Edge-Case Pass
                  </span>
                  <span className="font-mono font-semibold">
                    {evalData.edge_case_pass_pct.toFixed(1)}%
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-current/12 pt-2">
                  <span className="inline-flex items-center gap-2 opacity-80">
                    <i className="size-2 rounded-full bg-current/35" />
                    Mismatches
                  </span>
                  <span className="font-mono font-semibold">{failedCount}</span>
                </div>
              </div>
            </motion.section>
          </div>

          {/* ROW 2: 4 Vibrant Finance-Bento KPI Tiles (Solid Acid-Lime + Smoked Glass) */}
          <div className="grid grid-cols-12 gap-4">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: 0.1 }}
              className="cursor-target glow-card-lime col-span-12 rounded-[24px] p-5 sm:col-span-6 lg:col-span-3"
            >
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider opacity-65">
                <span>Passed Chats</span>
                <span className="rounded-full bg-black/85 px-2 py-0.5 font-mono text-[10px] text-white">
                  {evalData.total_chats} total
                </span>
              </div>
              <div className="mt-4 flex items-center gap-2 font-mono text-[40px] leading-none font-light">
                <CheckCircle2 className="size-7 opacity-80" />
                <StatsCounter value={evalData.passed_chats} />
              </div>
              <div className="mt-2 text-[11px] font-medium opacity-70">
                Matched gold eval label
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: 0.14 }}
              className="cursor-target glass-card col-span-12 rounded-[24px] p-5 sm:col-span-6 lg:col-span-3"
            >
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <span>Edge-Case Pass</span>
                <ShieldCheck className="size-4 text-[#E8FF1F]" />
              </div>
              <div className="mt-4 font-mono text-[34px] leading-none font-light text-foreground">
                <StatsCounter
                  value={evalData.edge_case_pass_pct}
                  decimals={1}
                  suffix="%"
                />
              </div>
              <TickProgress pct={evalData.edge_case_pass_pct} accent="#E8FF1F" />
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: 0.18 }}
              className="cursor-target glass-card col-span-12 rounded-[24px] p-5 sm:col-span-6 lg:col-span-3"
            >
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <span>Avg Cost / Rescue</span>
                <IndianRupee className="size-4 text-[#ff8f4d]" />
              </div>
              <div className="mt-4 font-mono text-[34px] leading-none font-light text-foreground">
                <StatsCounter
                  value={evalData.avg_cost_per_rescue_inr}
                  decimals={2}
                  format={(v) => formatInr(v, 2)}
                />
              </div>
              <TickProgress pct={Math.min(100, evalData.avg_cost_per_rescue_inr * 40)} accent="#ff7a2f" />
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: 0.22 }}
              className="cursor-target glass-card col-span-12 rounded-[24px] p-5 sm:col-span-6 lg:col-span-3"
            >
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <span>Total Run Cost</span>
                <span className="font-mono text-[10px] text-foreground/60">
                  {failedCount} miss
                </span>
              </div>
              <div className="mt-4 font-mono text-[34px] leading-none font-light text-foreground">
                <StatsCounter
                  value={evalData.total_run_cost_inr}
                  decimals={2}
                  format={(v) => formatInr(v, 2)}
                />
              </div>
              <TickProgress pct={Math.max(8, 100 - failedCount * 4)} accent="#3BF08C" />
            </motion.div>
          </div>

          {/* ROW 3: Glowing Emerald Capsule Bars + Glowing Copper/Rose Failures Inspector */}
          <div className="grid grid-cols-12 gap-4">
            <motion.section
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.2 }}
              className="cursor-target glow-card-emerald relative col-span-12 overflow-hidden rounded-[26px] p-5 lg:col-span-5"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold">Action Accuracy</h2>
                <span className="font-mono text-xs opacity-70">
                  {evalData.action_metrics.length} intents
                </span>
              </div>

              <div className="mt-5 flex h-[210px] items-end justify-between gap-2.5 px-1">
                {evalData.action_metrics.slice(0, 7).map((m, idx) => {
                  const isTop = idx === 0
                  return (
                    <div
                      key={m.action}
                      className="flex h-full flex-1 flex-col items-center justify-end gap-2"
                    >
                      <span className="font-mono text-[10px] font-semibold opacity-90">
                        {m.accuracy_pct.toFixed(0)}%
                      </span>
                      <div className="relative flex h-[150px] w-full max-w-[30px] items-end overflow-hidden rounded-full bg-current/12">
                        <motion.div
                          initial={{ height: 0 }}
                          animate={{ height: `${Math.max(8, m.accuracy_pct)}%` }}
                          transition={{ duration: 0.8, delay: 0.1 + idx * 0.06 }}
                          className={`w-full rounded-full ${
                            isTop ? "bg-[#E8FF1F]" : "bg-white"
                          }`}
                        />
                      </div>
                      <span className="w-full truncate text-center font-mono text-[9.5px] opacity-70">
                        {m.label.slice(0, 6)}
                      </span>
                    </div>
                  )
                })}
              </div>
            </motion.section>

            <motion.section
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.24 }}
              className="cursor-target glow-card-rose relative col-span-12 overflow-hidden rounded-[26px] p-5 lg:col-span-7"
            >
              <div className="mb-3 flex items-center justify-between">
                <h2 className="inline-flex items-center gap-2 text-base font-semibold">
                  <XCircle className="size-4 text-[#ffc2da]" />
                  Recent Mismatches &amp; Failures
                </h2>
                <span className="rounded-full bg-current/10 px-2.5 py-0.5 font-mono text-[10px] opacity-85">
                  {evalData.failures.length} shown
                </span>
              </div>

              {evalData.failures.length === 0 ? (
                <div className="flex h-[180px] items-center justify-center rounded-2xl border border-current/12 bg-current/[0.05] text-xs opacity-75">
                  Zero mismatches in this eval run — all gold labels passed.
                </div>
              ) : (
                <div className="max-h-[220px] space-y-2 overflow-y-auto pr-1">
                  {evalData.failures.map((f) => (
                    <div
                      key={f.id}
                      className="rounded-2xl border border-current/15 bg-current/[0.06] p-3 text-xs backdrop-blur-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold">
                            #{f.awb}
                          </span>
                          <span className="rounded bg-current/12 px-1.5 py-0.5 font-mono text-[10px] opacity-90">
                            {LANGUAGE_SHORT[f.language]}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 font-mono text-[10px]">
                          <span className="rounded-full bg-emerald-400/25 px-2 py-0.5 text-emerald-100">
                            Gold: {ACTION_LABELS[f.expected_action]}
                          </span>
                          <span className="rounded-full bg-rose-400/30 px-2 py-0.5 text-rose-100">
                            Got: {ACTION_LABELS[f.predicted_action]}
                          </span>
                        </div>
                      </div>
                      <p className="mt-1.5 truncate text-[11px] opacity-85">
                        “{f.customer_snippet}”
                      </p>
                      <p className="mt-0.5 text-[10.5px] opacity-65">
                        {f.reason}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </motion.section>
          </div>
        </div>
      )}
    </BaseLayout>
  )
}
