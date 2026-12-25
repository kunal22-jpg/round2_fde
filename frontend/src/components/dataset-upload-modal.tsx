import * as React from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Loader2,
  MessageSquare,
  Trash2,
  Upload,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import {
  autoMapConvo,
  autoMapNdr,
  buildDatasetBundle,
  type ConvoFieldMap,
  type NdrFieldMap,
} from "@/lib/dataset-engine"
import { parseUploadedFile, type ParsedFileResult } from "@/lib/file-parsers"
import { useOpsStore } from "@/lib/ops-store"

const ACCEPTED = ".jsonl,.ndjson,.json,.csv,.tsv,.xlsx,.xls,.pdf"
const NONE_VAL = "__none__"

export function DatasetUploadModal() {
  const open = useOpsStore((s) => s.uploadModalOpen)
  const close = useOpsStore((s) => s.closeUploadModal)
  const dataSource = useOpsStore((s) => s.dataSource)
  const uploadedMeta = useOpsStore((s) => s.uploadedMeta)
  const freightCostInr = useOpsStore((s) => s.freightCostInr)
  const applyUploadedBundle = useOpsStore((s) => s.applyUploadedBundle)
  const setDataSource = useOpsStore((s) => s.setDataSource)
  const clearUploaded = useOpsStore((s) => s.clearUploaded)
  const updateFreightCost = useOpsStore((s) => s.updateFreightCost)

  const [ndrFile, setNdrFile] = React.useState<File | null>(null)
  const [convoFile, setConvoFile] = React.useState<File | null>(null)
  const [ndrParsed, setNdrParsed] = React.useState<ParsedFileResult | null>(null)
  const [convoParsed, setConvoParsed] = React.useState<ParsedFileResult | null>(null)
  const [ndrMap, setNdrMap] = React.useState<NdrFieldMap>({})
  const [convoMap, setConvoMap] = React.useState<ConvoFieldMap>({})
  const [previewTab, setPreviewTab] = React.useState<"ndr" | "convo">("ndr")
  const [parsing, setParsing] = React.useState(false)
  const [applying, setApplying] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [freightInput, setFreightInput] = React.useState(String(freightCostInr))

  React.useEffect(() => {
    setFreightInput(String(freightCostInr))
  }, [freightCostInr, open])

  const handleFilePick = async (
    kind: "ndr" | "convo",
    file: File | undefined,
    sheet?: string
  ) => {
    if (!file) return
    setError(null)
    setParsing(true)
    try {
      const parsed = await parseUploadedFile(file, sheet)
      if (kind === "ndr") {
        setNdrFile(file)
        setNdrParsed(parsed)
        setNdrMap(autoMapNdr(parsed.columns))
        setPreviewTab("ndr")
      } else {
        setConvoFile(file)
        setConvoParsed(parsed)
        setConvoMap(autoMapConvo(parsed.columns))
        setPreviewTab("convo")
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to parse file.")
    } finally {
      setParsing(false)
    }
  }

  const joinPreviewCount = React.useMemo(() => {
    if (!ndrParsed || !convoParsed || !ndrMap.awb || !convoMap.awb) return 0
    const ndrSet = new Set(
      ndrParsed.rows.map((r) => String(r[ndrMap.awb!] ?? "").trim().toUpperCase()).filter(Boolean)
    )
    let matched = 0
    convoParsed.rows.forEach((r) => {
      const key = String(r[convoMap.awb!] ?? "").trim().toUpperCase()
      if (key && ndrSet.has(key)) matched++
    })
    return matched
  }, [ndrParsed, convoParsed, ndrMap.awb, convoMap.awb])

  const handleApply = async () => {
    if (!ndrParsed && !convoParsed) return
    setApplying(true)
    // Yield one frame so the loading spinner renders immediately before parsing large files
    await new Promise((r) => setTimeout(r, 16))
    try {
      const parsedFreight = Number(freightInput)
      if (Number.isFinite(parsedFreight) && parsedFreight >= 1) {
        await updateFreightCost(parsedFreight)
      }
      const warnings = [
        ...(ndrParsed?.warnings || []),
        ...(convoParsed?.warnings || []),
      ]
      const bundle = buildDatasetBundle({
        ndrRows: ndrParsed?.rows,
        ndrMap,
        ndrFileName: ndrParsed?.fileName,
        convoRows: convoParsed?.rows,
        convoMap,
        convoFileName: convoParsed?.fileName,
        warnings,
      })
      await applyUploadedBundle(bundle)
      toast.add({
        type: "success",
        title: "Real dataset loaded",
        description: `${bundle.totalNdrs} cases computed & saved locally in IndexedDB (${bundle.counts.joinedByAwb} joined by AWB).`,
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not process dataset.")
    } finally {
      setApplying(false)
    }
  }

  const handleSaveFreightOnly = async () => {
    const val = Number(freightInput)
    if (!Number.isFinite(val) || val < 1) return
    await updateFreightCost(val)
    toast.add({
      type: "success",
      title: `Freight cost updated to ₹${Math.round(val)}/RTO`,
      description: "Savings & ROI recalculated across all screens.",
    })
  }

  const activeParsed = previewTab === "ndr" ? ndrParsed : convoParsed
  const previewRows = activeParsed?.rows.slice(0, 5) ?? []
  const previewCols = activeParsed?.columns.slice(0, 6) ?? []

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto rounded-[24px] p-6 sm:max-w-3xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                <Database className="size-4.5" />
              </div>
              <div>
                <DialogTitle className="text-lg">Dataset Studio</DialogTitle>
                <DialogDescription className="text-xs">
                  Upload JSONL, JSON, CSV, Excel, or PDF — parsed 100% locally in
                  your browser and persisted in IndexedDB.
                </DialogDescription>
              </div>
            </div>
            <Badge
              variant="outline"
              className={
                dataSource === "uploaded"
                  ? "border-[#0d9488]/30 bg-[#e6f7f5] text-[#0f766e] dark:bg-[#34d399]/18 dark:text-[#6ee7b7]"
                  : "border-primary/25 bg-accent text-accent-foreground"
              }
            >
              Active: {dataSource === "uploaded" ? "Uploaded Dataset" : "Demo Data"}
            </Badge>
          </div>
        </DialogHeader>

        {/* Editable Freight Cost Assumption */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-muted/40 px-4 py-3">
          <div className="flex items-center gap-2 text-xs">
            <IndianRupee className="size-4 text-primary" />
            <div>
              <div className="font-semibold">Avg Two-Way RTO Freight Cost</div>
              <div className="text-[11px] text-muted-foreground">
                Used dynamically for Freight Saved &amp; ROI across Home and
                Overview (never hardcoded).
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Input
              type="number"
              min={1}
              value={freightInput}
              onChange={(e) => setFreightInput(e.target.value)}
              className="h-8 w-24 rounded-full bg-card text-center font-mono text-xs"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 rounded-full text-xs"
              onClick={() => void handleSaveFreightOnly()}
            >
              Update ₹
            </Button>
          </div>
        </div>

        {/* Two Drop Zones */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {/* NDR Report Drop Zone */}
          <label className="group flex cursor-pointer flex-col gap-2 rounded-2xl border-2 border-dashed border-border bg-background p-4 transition hover:border-primary/50 hover:bg-accent/35">
            <input
              type="file"
              accept={ACCEPTED}
              className="hidden"
              onChange={(e) =>
                void handleFilePick("ndr", e.target.files?.[0])
              }
            />
            <div className="flex items-center justify-between">
              <span className="flex size-9 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                <FileSpreadsheet className="size-4.5" />
              </span>
              {ndrParsed ? (
                <Badge className="bg-[#e6f7f5] text-[#0f766e] hover:bg-[#e6f7f5] dark:bg-[#34d399]/20 dark:text-[#6ee7b7]">
                  <CheckCircle2 className="size-3" data-icon="inline-start" />
                  {ndrParsed.rows.length} rows
                </Badge>
              ) : (
                <span className="font-mono text-[10px] text-muted-foreground uppercase">
                  JSONL · CSV · XLSX · PDF
                </span>
              )}
            </div>
            <div>
              <div className="text-sm font-semibold">NDR Report</div>
              <p className="truncate text-xs text-muted-foreground">
                {ndrParsed
                  ? ndrParsed.fileName
                  : "Drives Brands, Freight Saved, Live Tracking & Hub stats"}
              </p>
            </div>
          </label>

          {/* Sample Conversations Drop Zone */}
          <label className="group flex cursor-pointer flex-col gap-2 rounded-2xl border-2 border-dashed border-border bg-background p-4 transition hover:border-primary/50 hover:bg-accent/35">
            <input
              type="file"
              accept={ACCEPTED}
              className="hidden"
              onChange={(e) =>
                void handleFilePick("convo", e.target.files?.[0])
              }
            />
            <div className="flex items-center justify-between">
              <span className="flex size-9 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                <MessageSquare className="size-4.5" />
              </span>
              {convoParsed ? (
                <Badge className="bg-[#e6f7f5] text-[#0f766e] hover:bg-[#e6f7f5] dark:bg-[#34d399]/20 dark:text-[#6ee7b7]">
                  <CheckCircle2 className="size-3" data-icon="inline-start" />
                  {convoParsed.rows.length} chats
                </Badge>
              ) : (
                <span className="font-mono text-[10px] text-muted-foreground uppercase">
                  JSONL · CSV · XLSX · PDF
                </span>
              )}
            </div>
            <div>
              <div className="text-sm font-semibold">Sample Conversations</div>
              <p className="truncate text-xs text-muted-foreground">
                {convoParsed
                  ? convoParsed.fileName
                  : "Drives Rescue Queue, Languages, Eval Lab & Complaints"}
              </p>
            </div>
          </label>
        </div>

        {/* Excel Sheet Picker */}
        {(ndrParsed?.sheetNames?.length ?? 0) > 1 && ndrFile && (
          <div className="flex items-center gap-2 text-xs">
            <span className="font-medium text-muted-foreground">NDR Excel sheet:</span>
            <Select
              value={ndrParsed?.activeSheet}
              onValueChange={(sheet) =>
                sheet && void handleFilePick("ndr", ndrFile, sheet)
              }
            >
              <SelectTrigger className="h-8 w-44 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ndrParsed?.sheetNames?.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {(convoParsed?.sheetNames?.length ?? 0) > 1 && convoFile && (
          <div className="flex items-center gap-2 text-xs">
            <span className="font-medium text-muted-foreground">Conversations Excel sheet:</span>
            <Select
              value={convoParsed?.activeSheet}
              onValueChange={(sheet) =>
                sheet && void handleFilePick("convo", convoFile, sheet)
              }
            >
              <SelectTrigger className="h-8 w-44 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {convoParsed?.sheetNames?.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {parsing && (
          <div className="flex items-center justify-center gap-2 rounded-xl bg-muted/50 py-6 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            <span>Parsing file locally…</span>
          </div>
        )}

        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            <AlertTriangle className="size-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Warnings */}
        {((ndrParsed?.warnings.length ?? 0) > 0 ||
          (convoParsed?.warnings.length ?? 0) > 0) && (
          <div className="flex flex-col gap-1 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
            {[...(ndrParsed?.warnings || []), ...(convoParsed?.warnings || [])].map(
              (w, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <FileText className="size-3 shrink-0" />
                  <span>{w}</span>
                </div>
              )
            )}
          </div>
        )}

        {/* Auto-Detected Column Mapping + 5-Row Preview */}
        {(ndrParsed || convoParsed) && (
          <div className="flex flex-col gap-3 rounded-2xl border bg-background p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-full bg-muted p-1">
                {ndrParsed && (
                  <button
                    type="button"
                    onClick={() => setPreviewTab("ndr")}
                    className={`cursor-pointer rounded-full px-3 py-1 text-xs font-semibold ${
                      previewTab === "ndr"
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    NDR Columns ({ndrParsed.rows.length})
                  </button>
                )}
                {convoParsed && (
                  <button
                    type="button"
                    onClick={() => setPreviewTab("convo")}
                    className={`cursor-pointer rounded-full px-3 py-1 text-xs font-semibold ${
                      previewTab === "convo"
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    Conversations ({convoParsed.rows.length})
                  </button>
                )}
              </div>
              {ndrParsed && convoParsed && (
                <span className="font-mono text-[11px] text-muted-foreground">
                  <strong className="text-foreground">{joinPreviewCount}</strong>{" "}
                  matched by AWB
                </span>
              )}
            </div>

            {previewTab === "ndr" && ndrParsed && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {(
                  [
                    ["awb", "AWB"],
                    ["brand", "Brand"],
                    ["reason_code", "Reason"],
                    ["remark", "Courier Remark"],
                    ["cod_amount", "COD ₹"],
                    ["pincode", "Pincode"],
                    ["city", "City"],
                    ["status", "Status"],
                    ["created_at", "Date"],
                  ] as [keyof NdrFieldMap, string][]
                ).map(([field, label]) => (
                  <div key={field} className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-medium text-muted-foreground">
                      {label}
                    </span>
                    <Select
                      value={ndrMap[field] || NONE_VAL}
                      onValueChange={(val) =>
                        setNdrMap((prev) => ({
                          ...prev,
                          [field]: val === NONE_VAL ? undefined : (val ?? undefined),
                        }))
                      }
                    >
                      <SelectTrigger className="h-7 text-[11px]">
                        <SelectValue>
                          {ndrMap[field] || "— unmapped —"}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE_VAL}>— unmapped —</SelectItem>
                        {ndrParsed.columns.map((c) => (
                          <SelectItem key={c} value={c}>
                            {c}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
            )}

            {previewTab === "convo" && convoParsed && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {(
                  [
                    ["awb", "AWB"],
                    ["messages", "Messages Array"],
                    ["customer_text", "Customer Text"],
                    ["language", "Language"],
                    ["gold_action", "Gold Action"],
                    ["predicted_action", "Predicted Action"],
                  ] as [keyof ConvoFieldMap, string][]
                ).map(([field, label]) => (
                  <div key={field} className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-medium text-muted-foreground">
                      {label}
                    </span>
                    <Select
                      value={convoMap[field] || NONE_VAL}
                      onValueChange={(val) =>
                        setConvoMap((prev) => ({
                          ...prev,
                          [field]: val === NONE_VAL ? undefined : (val ?? undefined),
                        }))
                      }
                    >
                      <SelectTrigger className="h-7 text-[11px]">
                        <SelectValue>
                          {convoMap[field] || "— unmapped —"}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE_VAL}>— unmapped —</SelectItem>
                        {convoParsed.columns.map((c) => (
                          <SelectItem key={c} value={c}>
                            {c}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
            )}

            {/* 5-row Preview */}
            {previewRows.length > 0 && (
              <div className="overflow-x-auto rounded-xl border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {previewCols.map((c) => (
                        <TableHead key={c} className="h-8 text-[11px]">
                          {c}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {previewRows.map((row, rIdx) => (
                      <TableRow key={rIdx}>
                        {previewCols.map((c) => {
                          const raw = row[c]
                          const text =
                            raw && typeof raw === "object"
                              ? JSON.stringify(raw)
                              : String(raw ?? "")
                          return (
                            <TableCell
                              key={c}
                              className="max-w-[160px] truncate py-1.5 font-mono text-[10px]"
                              title={text}
                            >
                              {text || "—"}
                            </TableCell>
                          )
                        })}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
        )}

        {/* Footer Actions: Demo toggle, Delete uploaded, Apply */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <div className="flex flex-wrap items-center gap-2">
            {uploadedMeta && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 rounded-full text-xs"
                  onClick={() => {
                    void setDataSource(
                      dataSource === "demo" ? "uploaded" : "demo"
                    )
                    toast.add({
                      type: "info",
                      title:
                        dataSource === "demo"
                          ? "Switched to Uploaded Dataset"
                          : "Switched back to Demo Data",
                    })
                  }}
                >
                  {dataSource === "demo"
                    ? "Use Uploaded Data"
                    : "Switch to Demo Data"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-9 rounded-full text-xs text-rose-600 hover:bg-rose-500/10 hover:text-rose-700"
                  onClick={() => {
                    void clearUploaded()
                    setNdrFile(null)
                    setConvoFile(null)
                    setNdrParsed(null)
                    setConvoParsed(null)
                    toast.add({
                      type: "info",
                      title: "Cleared uploaded dataset",
                      description: "Reverted cleanly to demo data.",
                    })
                  }}
                >
                  <Trash2 className="size-3.5" data-icon="inline-start" />
                  Clear Upload
                </Button>
              </>
            )}
          </div>

          <Button
            type="button"
            disabled={(!ndrParsed && !convoParsed) || applying || parsing}
            onClick={() => void handleApply()}
            className="h-9 rounded-full px-5 text-xs font-semibold"
          >
            {applying ? (
              <>
                <Loader2 className="size-3.5 animate-spin" data-icon="inline-start" />
                Computing…
              </>
            ) : (
              <>
                <Upload className="size-3.5" data-icon="inline-start" />
                Apply Dataset
              </>
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
