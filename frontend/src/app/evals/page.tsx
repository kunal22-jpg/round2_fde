import * as React from "react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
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
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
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
        description: err instanceof Error ? err.message : "Check Sarvam API server.",
      })
    } finally {
      setRunning(false)
    }
  }

  return (
    <BaseLayout
      title="Eval Lab (G1)"
      description="Live Sarvam 105B accuracy scorecard on sample_conversations.jsonl (runs 30 live chats by default to protect API credits)."
      headerAction={
        <Button size="sm" disabled={running} onClick={() => void handleRunEval()}>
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
      }
    >
      {evalData && (
        <>
          {evalData.run_id === "none" && (
            <div className="rounded-2xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs text-sky-900 dark:text-sky-200">
              <strong>No live eval run saved yet.</strong> Click{" "}
              <strong>Run 300-Chat Eval</strong> above to execute real predictions
              against <span className="font-mono">sample_conversations.jsonl</span>{" "}
              and persist genuine accuracy metrics in Supabase.
            </div>
          )}
          {evalData.model_stack.includes("Uploaded Eval") && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
              <strong>Note:</strong> Showing client-side deterministic rule check on your uploaded file. Click{" "}
              <strong>Run Live Eval (20 chats)</strong> above for real Sarvam 105B LLM predictions, cost, and mismatches.
            </div>
          )}
          {evalData.is_unlabeled && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
              <strong>Unlabeled Upload Detected:</strong> No{" "}
              <span className="font-mono">gold_action</span> column was found in
              your uploaded file — showing predicted action distribution below
              instead of fabricated accuracy.
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="shadow-2xs">
              <CardHeader className="flex flex-row items-center justify-between pb-1">
                <CardDescription className="text-xs font-medium">
                  Outcome Accuracy
                </CardDescription>
                <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
              </CardHeader>
              <CardContent>
                <div className="font-mono text-2xl font-bold">
                  {evalData.overall_accuracy_pct.toFixed(1)}%
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {evalData.passed_chats} / {evalData.total_chats} chats matched
                  gold label
                </p>
              </CardContent>
            </Card>

            <Card className="shadow-2xs">
              <CardHeader className="flex flex-row items-center justify-between pb-1">
                <CardDescription className="text-xs font-medium">
                  Edge-Case Pass Rate
                </CardDescription>
                <ShieldCheck className="size-4 text-primary" />
              </CardHeader>
              <CardContent>
                <div className="font-mono text-2xl font-bold">
                  {evalData.edge_case_pass_pct.toFixed(1)}%
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Pincode trap, Sunday skip, STOP &amp; abuse
                </p>
              </CardContent>
            </Card>

            <Card className="shadow-2xs">
              <CardHeader className="flex flex-row items-center justify-between pb-1">
                <CardDescription className="text-xs font-medium">
                  Avg Cost / Rescue
                </CardDescription>
                <IndianRupee className="size-4 text-sky-600 dark:text-sky-400" />
              </CardHeader>
              <CardContent>
                <div className="font-mono text-2xl font-bold">
                  {formatInr(evalData.avg_cost_per_rescue_inr, 2)}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Total 300-chat run: {formatInr(evalData.total_run_cost_inr, 2)}
                </p>
              </CardContent>
            </Card>

            <Card className="shadow-2xs">
              <CardHeader className="flex flex-row items-center justify-between pb-1">
                <CardDescription className="text-xs font-medium">
                  Latest Run
                </CardDescription>
                <FlaskConical className="size-4 text-amber-600 dark:text-amber-400" />
              </CardHeader>
              <CardContent>
                <div className="truncate font-mono text-sm font-semibold">
                  {evalData.run_id}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatDateTimeIst(evalData.ran_at)} IST
                </p>
              </CardContent>
            </Card>
          </div>

          <Card data-tour="evals-chart" className="shadow-2xs">
            <CardHeader>
              <CardTitle className="text-sm font-semibold">
                Accuracy by Gold Action Class (8 Outcomes)
              </CardTitle>
              <CardDescription className="text-xs">
                Stack: {evalData.model_stack}
              </CardDescription>
            </CardHeader>
            <CardContent className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={evalData.action_metrics}
                  layout="vertical"
                  margin={{ left: 24, right: 20 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    horizontal={false}
                    className="stroke-border"
                  />
                  <XAxis type="number" domain={[0, 100]} unit="%" tick={{ fontSize: 11 }} />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={120}
                    tick={{ fontSize: 11 }}
                  />
                  <Tooltip
                    formatter={(val) => [`${val}%`, "Accuracy"]}
                    contentStyle={{
                      backgroundColor: "var(--popover)",
                      borderColor: "var(--border)",
                      borderRadius: "8px",
                      fontSize: "12px",
                    }}
                  />
                  <Bar dataKey="accuracy_pct" radius={[0, 4, 4, 0]}>
                    {evalData.action_metrics.map((entry) => (
                      <Cell
                        key={entry.action}
                        fill={
                          entry.accuracy_pct >= 93
                            ? "var(--chart-2)"
                            : entry.accuracy_pct >= 88
                              ? "var(--chart-1)"
                              : "var(--chart-3)"
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <Card className="shadow-2xs">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                    <XCircle className="size-4 text-rose-600 dark:text-rose-400" />
                    Sample Failed Test Cases
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Transparent diff of mismatches to tune deterministic rules
                    before Dec 27 grading.
                  </CardDescription>
                </div>
                <Badge variant="outline" className="font-mono text-xs">
                  {evalData.failures.length} highlighted
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table className="w-full table-fixed">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[92px]">AWB</TableHead>
                    <TableHead className="w-[74px]">Lang</TableHead>
                    <TableHead className="w-[126px]">Expected</TableHead>
                    <TableHead className="w-[130px]">Predicted</TableHead>
                    <TableHead className="w-[34%]">Customer Snippet</TableHead>
                    <TableHead>Diagnosis</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {evalData.failures.map((fail) => (
                    <TableRow key={fail.id}>
                      <TableCell className="truncate font-mono text-xs font-medium">
                        {fail.awb}
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary" className="text-[10px]">
                          {LANGUAGE_SHORT[fail.language]}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className="border-emerald-500/30 bg-emerald-500/10 text-[10px] text-emerald-700 dark:text-emerald-300"
                        >
                          {ACTION_LABELS[fail.expected_action]}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className="border-rose-500/30 bg-rose-500/10 text-[10px] text-rose-700 dark:text-rose-300"
                        >
                          {ACTION_LABELS[fail.predicted_action]}
                        </Badge>
                      </TableCell>
                      <TableCell className="overflow-hidden whitespace-normal break-words pr-4 text-xs leading-relaxed">
                        “{fail.customer_snippet}”
                      </TableCell>
                      <TableCell className="overflow-hidden whitespace-normal break-words text-xs leading-relaxed text-muted-foreground">
                        {fail.reason}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </BaseLayout>
  )
}
