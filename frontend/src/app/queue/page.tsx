import * as React from "react"
import { useSearchParams } from "react-router-dom"
import { VoiceBeam, useMicrophone } from "voice-glow"
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Columns3,
  GripVertical,
  Lock,
  Maximize2,
  MessageSquare,
  Mic,
  PhoneCall,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  X,
} from "lucide-react"
import { BaseLayout } from "@/components/layouts/base-layout"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Avatar } from "@/components/ui/clean-avatar"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { useTheme } from "@/hooks/use-theme"
import {
  confirmShipmentAction,
  getShipments,
  moveShipmentStage,
  runAiOnShipment,
  sendOpsMessage,
  spawnSandboxNdr,
  subscribeCrossTabSync,
  syncLiveTms,
  toggleFakeFlag,
  toggleTakeover,
} from "@/lib/api"
import {
  ACTION_LABELS,
  formatDateTimeIst,
  formatInr,
  formatTimeIst,
  GUARDRAIL_META,
  LANGUAGE_LABELS,
  LANGUAGE_SHORT,
  REASON_LABELS,
  STATE_META,
} from "@/lib/format"
import { useOpsStore } from "@/lib/ops-store"
import type {
  ConversationState,
  LanguageCode,
  NdrReasonCode,
  ShipmentRecord,
} from "@/lib/types"

const BRANDS = ["Wakefit", "boAt", "Mamaearth", "Plum", "Snitch", "Bewakoof"]

type QueueView = "board" | "inbox"

interface KanbanColumn {
  id: string
  title: string
  states: ConversationState[]
  targetState: ConversationState
  dotClass: string
  pillClass: string
}

const KANBAN_COLUMNS: KanbanColumn[] = [
  {
    id: "awaiting",
    title: "Awaiting Reply",
    states: ["AWAITING_INTENT"],
    targetState: "AWAITING_INTENT",
    dotClass: "bg-amber-500",
    pillClass: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
  },
  {
    id: "confirming",
    title: "Confirming",
    states: ["AWAITING_CONFIRMATION"],
    targetState: "AWAITING_CONFIRMATION",
    dotClass: "bg-sky-500",
    pillClass: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
  },
  {
    id: "escalated",
    title: "Escalated",
    states: ["HANDED_TO_OPS"],
    targetState: "HANDED_TO_OPS",
    dotClass: "bg-rose-500",
    pillClass: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
  },
  {
    id: "rescued",
    title: "Rescued",
    states: ["RESOLVED"],
    targetState: "RESOLVED",
    dotClass: "bg-emerald-500",
    pillClass: "bg-[#e6f7f5] text-[#0f766e] dark:bg-[#34d399]/18 dark:text-[#6ee7b7]",
  },
  {
    id: "closed",
    title: "Closed / STOP",
    states: ["OPTED_OUT", "CLOSED_ABUSE"],
    targetState: "OPTED_OUT",
    dotClass: "bg-slate-400",
    pillClass: "bg-muted text-muted-foreground",
  },
]

function avatarStatusFor(
  s: ShipmentRecord
): "online" | "away" | "busy" | undefined {
  if (s.fake_attempt_flag || s.state === "HANDED_TO_OPS") return "busy"
  if (s.state === "RESOLVED") return "online"
  if (s.state === "AWAITING_INTENT" || s.state === "AWAITING_CONFIRMATION")
    return "away"
  return undefined
}

export default function QueuePage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const filters = useOpsStore((s) => s.filters)
  const setFilters = useOpsStore((s) => s.setFilters)
  const resetFilters = useOpsStore((s) => s.resetFilters)
  const refreshKpis = useOpsStore((s) => s.refreshKpis)
  const bumpVersion = useOpsStore((s) => s.bumpVersion)
  const openVoiceRescue = useOpsStore((s) => s.openVoiceRescue)
  const voiceTarget = useOpsStore((s) => s.voiceTarget)
  const dataSource = useOpsStore((s) => s.dataSource)
  const datasetVersion = useOpsStore((s) => s.datasetVersion)
  const tourQueueView = useOpsStore((s) => s.tourQueueView)

  const { theme } = useTheme()
  const mic = useMicrophone()
  const [simListening, setSimListening] = React.useState(false)

  // Default to Board (Kanban) unless deep-linked straight to a specific ?awb=...
  const [view, setView] = React.useState<QueueView>(() =>
    searchParams.get("awb") ? "inbox" : "board"
  )
  const [drawerOpen, setDrawerOpen] = React.useState(false)
  const [dragAwb, setDragAwb] = React.useState<string | null>(null)
  const [dropCol, setDropCol] = React.useState<string | null>(null)
  const [cardLimit, setCardLimit] = React.useState(60)

  const [shipments, setShipments] = React.useState<ShipmentRecord[]>([])
  const [loading, setLoading] = React.useState(true)
  const [selectedAwb, setSelectedAwb] = React.useState<string | null>(
    searchParams.get("awb")
  )
  const [replyText, setReplyText] = React.useState("")
  const [actionBusy, setActionBusy] = React.useState(false)
  const [tmsBusy, setTmsBusy] = React.useState(false)
  const endRef = React.useRef<HTMLDivElement | null>(null)

  const isDark = React.useMemo(() => {
    if (theme === "dark") return true
    if (theme === "light") return false
    if (typeof window !== "undefined") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches
    }
    return false
  }, [theme])

  const isBeamLive = mic.state === "live" || simListening

  const toggleVoiceListen = async () => {
    if (mic.state === "live" || simListening) {
      mic.stop()
      setSimListening(false)
      return
    }
    const W = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string
        interimResults: boolean
        onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null
        onerror: (() => void) | null
        onend: (() => void) | null
        start: () => void
      }
      webkitSpeechRecognition?: new () => {
        lang: string
        interimResults: boolean
        onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null
        onerror: (() => void) | null
        onend: (() => void) | null
        start: () => void
      }
    }
    const SR = W.SpeechRecognition || W.webkitSpeechRecognition
    if (SR) {
      setSimListening(true)
      const rec = new SR()
      rec.lang = "en-IN"
      rec.interimResults = false
      rec.onresult = (e) => {
        const spoken = e.results[0]?.[0]?.transcript?.trim() || ""
        if (spoken) {
          setReplyText((prev) => (prev ? `${prev} ${spoken}` : spoken))
        }
      }
      rec.onerror = () => setSimListening(false)
      rec.onend = () => setSimListening(false)
      rec.start()
      return
    }
    toast.add({
      type: "info",
      title: "Dictation unavailable in this browser",
      description: "Use Chrome/Edge to dictate Ops replies directly into the box.",
    })
  }

  // Instant cross-tab sync (e.g., /queue in Tab 1 <-> /chat in Tab 2!)
  React.useEffect(() => {
    return subscribeCrossTabSync(() => {
      bumpVersion()
      void refreshKpis()
    })
  }, [bumpVersion, refreshKpis])

  const loadList = React.useCallback(async () => {
    setLoading(true)
    try {
      const rows = await getShipments(filters)
      setShipments(rows)
      const queryAwb = searchParams.get("awb")
      if (queryAwb && rows.some((r) => r.awb === queryAwb)) {
        setSelectedAwb(queryAwb)
      } else if (!selectedAwb || !rows.some((r) => r.awb === selectedAwb)) {
        setSelectedAwb(rows[0]?.awb ?? null)
      }
    } finally {
      setLoading(false)
    }
  }, [filters, searchParams, selectedAwb])

  React.useEffect(() => {
    void loadList()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    filters.status,
    filters.brand,
    filters.reason,
    filters.language,
    filters.fake_attempt,
    filters.q,
    voiceTarget,
    datasetVersion,
  ])

  React.useEffect(() => {
    const queryAwb = searchParams.get("awb")
    if (queryAwb) setSelectedAwb(queryAwb)
  }, [searchParams])

  // Sync Board / Inbox view when driven by the Demo Walkthrough
  React.useEffect(() => {
    if (tourQueueView) {
      setDrawerOpen(false)
      setView(tourQueueView)
    }
  }, [tourQueueView])

  const active = React.useMemo(
    () => shipments.find((s) => s.awb === selectedAwb) ?? null,
    [shipments, selectedAwb]
  )

  React.useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [active?.awb, active?.messages.length, drawerOpen, view])

  // J / K navigation in Inbox view
  React.useEffect(() => {
    if (view !== "inbox") return
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === "INPUT" || tag === "TEXTAREA" || shipments.length === 0) return
      const idx = shipments.findIndex((s) => s.awb === selectedAwb)
      if (e.key === "j" && idx < shipments.length - 1) {
        setSelectedAwb(shipments[idx + 1].awb)
      } else if (e.key === "k" && idx > 0) {
        setSelectedAwb(shipments[idx - 1].awb)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [shipments, selectedAwb, view])

  const replaceShipment = (updated: ShipmentRecord) => {
    setShipments((prev) =>
      prev.map((s) => (s.awb === updated.awb ? updated : s))
    )
    bumpVersion()
    void refreshKpis()
  }

  const handleToggleTakeover = async () => {
    if (!active || actionBusy) return
    setActionBusy(true)
    try {
      const next = !active.human_takeover
      const updated = await toggleTakeover(active.awb, next)
      replaceShipment(updated)
      toast.add({
        type: "info",
        title: next ? "Human takeover enabled" : "AI automation resumed",
        description: next
          ? `Bot paused on ${active.awb}. You can now reply directly.`
          : `Sarvam 105B will handle the next customer message on ${active.awb}.`,
      })
    } finally {
      setActionBusy(false)
    }
  }

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!active || !replyText.trim() || actionBusy) return
    setActionBusy(true)
    try {
      const updated = await sendOpsMessage(active.awb, replyText.trim())
      replaceShipment(updated)
      setReplyText("")
    } finally {
      setActionBusy(false)
    }
  }

  const handleRunAi = async () => {
    if (!active || actionBusy) return
    setActionBusy(true)
    try {
      const res = await runAiOnShipment(active.awb)
      replaceShipment(res.shipment)
      toast.add({
        type: "success",
        title: `${res.provider} replied (${res.latency_ms}ms)`,
        description: res.guardrails.length
          ? `Guardrails: ${res.guardrails.join(", ")}`
          : `State: ${res.shipment.state}`,
      })
    } catch (e) {
      toast.add({
        type: "error",
        title: "Live AI failed",
        description: e instanceof Error ? e.message : "Could not reach /api/chat/live-turn",
      })
    } finally {
      setActionBusy(false)
    }
  }

  const handleConfirmSync = async () => {
    if (!active || actionBusy) return
    setActionBusy(true)
    try {
      const updated = await confirmShipmentAction(active.awb)
      replaceShipment(updated)
      toast.add({
        type: "success",
        title: "Synced to TMS via outbox",
        description: `${active.awb} marked resolved with idempotency protection.`,
      })
    } finally {
      setActionBusy(false)
    }
  }

  const handleDropToColumn = async (col: KanbanColumn) => {
    setDropCol(null)
    if (!dragAwb) return
    const item = shipments.find((s) => s.awb === dragAwb)
    setDragAwb(null)
    if (!item || col.states.includes(item.state)) return
    const updated = await moveShipmentStage(item.awb, col.targetState)
    replaceShipment(updated)
    toast.add({
      type: "success",
      title: `Moved ${item.awb} → ${col.title}`,
      description: "Recorded in shipment audit timeline.",
    })
  }

  const activeFilterCount = [
    filters.status && filters.status !== "ALL",
    filters.brand && filters.brand !== "ALL",
    filters.reason && filters.reason !== "ALL",
    filters.language && filters.language !== "ALL",
    Boolean(filters.fake_attempt),
  ].filter(Boolean).length

  const isLocked =
    active?.state === "OPTED_OUT" || active?.state === "CLOSED_ABUSE"

  /* ============ Reusable Filter Dropdown Menu ============ */
  const filterPopover = (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 rounded-full bg-card px-3.5 text-xs font-medium hover:bg-accent"
          />
        }
      >
        <SlidersHorizontal className="size-3.5" />
        <span>Filter</span>
        {activeFilterCount > 0 && (
          <span className="inline-flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
            {activeFilterCount}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 rounded-2xl p-4">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-xs font-semibold">Filter Shipments</span>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={() => {
                resetFilters()
                setSearchParams({})
              }}
              className="cursor-pointer text-[11px] font-medium text-primary hover:underline"
            >
              Reset all
            </button>
          )}
        </div>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label className="text-[11px] font-medium text-muted-foreground">
              Stage / Status
            </label>
            <Select
              value={filters.status || "ALL"}
              onValueChange={(v) =>
                setFilters({
                  status: (v ?? "ALL") as ConversationState | "ALL",
                })
              }
            >
              <SelectTrigger className="h-8 w-full text-xs">
                <SelectValue>
                  {filters.status && filters.status !== "ALL"
                    ? STATE_META[filters.status].label
                    : "All Statuses"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Statuses</SelectItem>
                <SelectItem value="AWAITING_INTENT">Awaiting Reply</SelectItem>
                <SelectItem value="AWAITING_CONFIRMATION">Confirming</SelectItem>
                <SelectItem value="HANDED_TO_OPS">Escalated</SelectItem>
                <SelectItem value="RESOLVED">Rescued</SelectItem>
                <SelectItem value="OPTED_OUT">Opted Out</SelectItem>
                <SelectItem value="CLOSED_ABUSE">Closed (Abuse)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[11px] font-medium text-muted-foreground">
              Brand
            </label>
            <Select
              value={filters.brand || "ALL"}
              onValueChange={(v) => setFilters({ brand: v ?? "ALL" })}
            >
              <SelectTrigger className="h-8 w-full text-xs">
                <SelectValue>
                  {filters.brand && filters.brand !== "ALL"
                    ? filters.brand
                    : "All Brands"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Brands</SelectItem>
                {BRANDS.map((b) => (
                  <SelectItem key={b} value={b}>
                    {b}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[11px] font-medium text-muted-foreground">
              NDR Reason
            </label>
            <Select
              value={filters.reason || "ALL"}
              onValueChange={(v) =>
                setFilters({
                  reason: (v ?? "ALL") as NdrReasonCode | "ALL",
                })
              }
            >
              <SelectTrigger className="h-8 w-full text-xs">
                <SelectValue>
                  {filters.reason && filters.reason !== "ALL"
                    ? REASON_LABELS[filters.reason]
                    : "All Reasons"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Reasons</SelectItem>
                {(Object.keys(REASON_LABELS) as NdrReasonCode[]).map((code) => (
                  <SelectItem key={code} value={code}>
                    {REASON_LABELS[code]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[11px] font-medium text-muted-foreground">
              Language
            </label>
            <Select
              value={filters.language || "ALL"}
              onValueChange={(v) =>
                setFilters({
                  language: (v ?? "ALL") as LanguageCode | "ALL",
                })
              }
            >
              <SelectTrigger className="h-8 w-full text-xs">
                <SelectValue>
                  {filters.language && filters.language !== "ALL"
                    ? LANGUAGE_LABELS[filters.language]
                    : "All Languages"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Languages</SelectItem>
                {(Object.keys(LANGUAGE_LABELS) as LanguageCode[]).map((code) => (
                  <SelectItem key={code} value={code}>
                    {LANGUAGE_LABELS[code]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Separator />

          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium">
              <AlertTriangle className="size-3.5 text-[#be123c] dark:text-[#fda4af]" />
              Flagged only
            </span>
            <Switch
              checked={Boolean(filters.fake_attempt)}
              onCheckedChange={(checked) =>
                setFilters({ fake_attempt: Boolean(checked) })
              }
            />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )

  /* ============ Slim Header Controls (replaces top KPI pills) ============ */
  const headerControls = (
    <div data-tour="queue-controls" className="flex w-full items-center gap-2">
      <div className="inline-flex items-center rounded-full bg-card p-1 ring-1 ring-border/70">
        <button
          type="button"
          onClick={() => setView("board")}
          className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition ${
            view === "board"
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Columns3 className="size-3.5" />
          <span>Board</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setDrawerOpen(false)
            setView("inbox")
          }}
          className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition ${
            view === "inbox"
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <MessageSquare className="size-3.5" />
          <span>Inbox</span>
        </button>
      </div>

      <span className="hidden rounded-full bg-muted px-2.5 py-1 font-mono text-[11px] font-semibold text-muted-foreground sm:inline-flex">
        {shipments.length} cases
      </span>

      <div className="ml-auto flex items-center gap-2">
        <div className="relative hidden w-44 sm:block md:w-56">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={filters.q || ""}
            onChange={(e) => setFilters({ q: e.target.value })}
            placeholder="Search AWB, city..."
            className="h-9 rounded-full border-border bg-card pl-8 text-xs"
          />
        </div>
        {filterPopover}
        {dataSource !== "uploaded" && (
          <>
            <Button
              variant="outline"
              size="sm"
              className="hidden h-9 rounded-full bg-card text-xs md:inline-flex"
              disabled={tmsBusy}
              onClick={async () => {
                setTmsBusy(true)
                try {
                  const res = await syncLiveTms(2)
                  await loadList()
                  void refreshKpis()
                  toast.add({
                    type: "success",
                    title: `Synced ${res.fetched} NDRs from TMS`,
                    description: `${res.ingested_awbs.length} checked/ingested via paginated GET /v1/ndr.`,
                  })
                } catch (err) {
                  toast.add({
                    type: "error",
                    title: "TMS sync failed",
                    description: err instanceof Error ? err.message : "Check TMS_API_KEY.",
                  })
                } finally {
                  setTmsBusy(false)
                }
              }}
            >
              {tmsBusy ? "Syncing…" : "Sync TMS"}
            </Button>
            <Button
              variant="default"
              size="sm"
              className="hidden h-9 rounded-full text-xs lg:inline-flex"
              disabled={tmsBusy}
              onClick={async () => {
                setTmsBusy(true)
                try {
                  const created = await spawnSandboxNdr({
                    reason_code: "CUSTOMER_NOT_REACHABLE",
                    language: "hinglish",
                  })
                  await loadList()
                  setSelectedAwb(created.awb)
                  setDrawerOpen(true)
                  void refreshKpis()
                  toast.add({
                    type: "success",
                    title: `Live TMS NDR ${created.awb} created`,
                    description: "Spawned via POST /v1/sandbox/ndr & synced to Supabase.",
                  })
                } catch (err) {
                  toast.add({
                    type: "error",
                    title: "Could not spawn sandbox NDR",
                    description: err instanceof Error ? err.message : "Check TMS_API_KEY.",
                  })
                } finally {
                  setTmsBusy(false)
                }
              }}
            >
              {tmsBusy ? "Creating…" : "+ Test NDR"}
            </Button>
          </>
        )}
        <Button
          variant="outline"
          size="icon-sm"
          className="size-9 rounded-full bg-card"
          onClick={() => void loadList()}
          title="Refresh queue"
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
        </Button>
      </div>
    </div>
  )

  /* ============ Reusable Thread + VoiceBeam Composer ============ */
  const renderChatPane = (inDrawer = false) => {
    if (!active) {
      return (
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
          Select a shipment to inspect its rescue thread.
        </div>
      )
    }
    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-card px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar
              name={active.customer_alias}
              seed={active.awb}
              size={inDrawer ? 32 : 40}
              status={avatarStatusFor(active)}
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="truncate text-sm font-semibold">
                  {active.customer_alias}
                </h2>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {active.awb}
                </span>
                <Badge
                  variant="outline"
                  className={`h-5 text-[10px] ${STATE_META[active.state].badgeClass}`}
                >
                  {STATE_META[active.state].label}
                </Badge>
              </div>
              <p className="truncate text-[11px] text-muted-foreground">
                {active.brand} · {formatInr(active.cod_amount)} · {active.city} (
                {active.pincode}) · {LANGUAGE_LABELS[active.language]}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              variant="default"
              size="sm"
              className="h-8 gap-1.5 rounded-full text-xs"
              disabled={
                actionBusy ||
                isLocked ||
                active.human_takeover ||
                active.state === "RESOLVED"
              }
              title={
                active.state === "RESOLVED"
                  ? "Already confirmed — click Take Over to edit manually"
                  : "Send opening greeting / run live Sarvam AI"
              }
              onClick={() => void handleRunAi()}
            >
              <Bot className="size-3.5" />
              <span>
                {actionBusy
                  ? "Running…"
                  : active.state === "RESOLVED"
                    ? "Confirmed"
                    : "Run AI"}
              </span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 rounded-full text-xs"
              disabled={isLocked}
              onClick={() => openVoiceRescue(active)}
            >
              <PhoneCall className="size-3.5 text-primary" />
              <span className="hidden sm:inline">Voice Call</span>
            </Button>
            <Button
              variant={active.fake_attempt_flag ? "destructive" : "outline"}
              size="sm"
              className="h-8 gap-1.5 rounded-full text-xs"
              disabled={actionBusy}
              title="Flag suspected fake/unattempted delivery (updates Radar & Flags KPI)"
              onClick={async () => {
                if (actionBusy) return
                setActionBusy(true)
                try {
                  const next = !active.fake_attempt_flag
                  const updated = await toggleFakeFlag(active.awb, next)
                  replaceShipment(updated)
                  toast.add({
                    type: next ? "warning" : "info",
                    title: next ? `Flagged ${active.awb}` : `Unflagged ${active.awb}`,
                    description: next
                      ? "Marked as suspected fake attempt — shows in Flagged & Live Tracking Radar."
                      : "Removed fake-attempt flag.",
                  })
                } finally {
                  setActionBusy(false)
                }
              }}
            >
              <AlertTriangle className="size-3.5" />
              <span className="hidden md:inline">
                {active.fake_attempt_flag ? "Flagged" : "Flag"}
              </span>
            </Button>
            {active.state !== "RESOLVED" && !isLocked && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 rounded-full border-emerald-500/40 bg-emerald-50 text-xs text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-200"
                disabled={actionBusy}
                title="Confirm outcome & move directly to Rescued (writes to TMS in Live mode)"
                onClick={async () => {
                  if (actionBusy) return
                  setActionBusy(true)
                  try {
                    const updated = active.pending_action
                      ? await confirmShipmentAction(active.awb)
                      : await moveShipmentStage(active.awb, "RESOLVED")
                    replaceShipment(updated)
                    toast.add({
                      type: "success",
                      title: `${active.awb} marked Rescued`,
                      description: "Moved to Rescued and synced.",
                    })
                  } catch (err) {
                    toast.add({
                      type: "error",
                      title: "Could not confirm",
                      description: err instanceof Error ? err.message : "Collect slot/address first.",
                    })
                  } finally {
                    setActionBusy(false)
                  }
                }}
              >
                <CheckCircle2 className="size-3.5" />
                <span className="hidden md:inline">Mark Rescued</span>
              </Button>
            )}
            <Button
              variant={active.human_takeover ? "default" : "outline"}
              size="sm"
              className="h-8 gap-1.5 rounded-full text-xs"
              disabled={actionBusy || isLocked}
              onClick={() => void handleToggleTakeover()}
            >
              {active.human_takeover ? (
                <>
                  <Bot className="size-3.5" />
                  <span>Resume AI</span>
                </>
              ) : (
                <>
                  <UserCheck className="size-3.5" />
                  <span>Take Over</span>
                </>
              )}
            </Button>
            {inDrawer && (
              <>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-8 rounded-full"
                  title="Expand to full Inbox"
                  onClick={() => {
                    setDrawerOpen(false)
                    setView("inbox")
                    setSearchParams({ awb: active.awb })
                  }}
                >
                  <Maximize2 className="size-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-8 rounded-full"
                  onClick={() => setDrawerOpen(false)}
                >
                  <X className="size-4" />
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
          {active.state === "HANDED_TO_OPS" && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2 font-medium text-amber-900 dark:text-amber-200">
                <AlertTriangle className="size-4 shrink-0" />
                <span>Escalated to Ops — AI paused. Accept call or reply below.</span>
              </div>
              <Button
                type="button"
                size="sm"
                className="h-7 gap-1 rounded-full bg-amber-600 text-[11px] text-white hover:bg-amber-700"
                onClick={() => openVoiceRescue(active)}
              >
                <PhoneCall className="size-3" />
                Accept Call
              </Button>
            </div>
          )}
          {active.fake_attempt_flag && (
            <div className="flex items-start gap-2 rounded-2xl border border-rose-500/25 bg-rose-500/10 p-3 text-xs">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#be123c] dark:text-[#fda4af]" />
              <div>
                <span className="font-semibold text-[#be123c] dark:text-[#fda4af]">
                  Live Tracking Flag:{" "}
                </span>
                <span className="text-foreground/90">
                  {active.fake_attempt_reason}
                </span>
              </div>
            </div>
          )}

          {active.messages.map((msg) => {
            if (msg.intent_hint === "ndr_remark") {
              return (
                <div key={msg.id} className="flex justify-center py-0.5">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/80 px-3 py-1 text-[10px] font-medium text-muted-foreground">
                    Courier NDR remark: {msg.text_masked}
                  </span>
                </div>
              )
            }
            const isCustomer = msg.sender === "customer"
            const isOps = msg.sender === "ops"
            const isTemplate = msg.intent_hint === "whatsapp_template"
            return (
              <div
                key={msg.id}
                className={`flex flex-col gap-1 ${
                  isCustomer ? "items-start" : "items-end"
                }`}
              >
                <div className="flex items-center gap-1.5 px-1 text-[10px] text-muted-foreground">
                  {isCustomer ? (
                    <span className="font-medium text-foreground/80">
                      {active.customer_alias}
                    </span>
                  ) : isOps ? (
                    <span className="inline-flex items-center gap-1 font-medium text-[#0f766e] dark:text-[#6ee7b7]">
                      <UserCheck className="size-3" />
                      Ops (Fatima)
                    </span>
                  ) : isTemplate ? (
                    <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-300">
                      <ShieldCheck className="size-3" />
                      WhatsApp Template
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 font-medium text-primary">
                      <Avatar kind="agent" name="Sarvam 105B" size={20} />
                      Sarvam 105B
                    </span>
                  )}
                  {msg.channel === "voice" && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-muted px-1 py-0.5 font-mono text-[9px]">
                      <Mic className="size-2.5" />
                      voice
                    </span>
                  )}
                  <span className="font-mono">
                    {formatTimeIst(msg.created_at)}
                  </span>
                </div>

                <div
                  className={`max-w-[82%] min-w-0 break-words rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed shadow-2xs ${
                    isCustomer
                      ? "rounded-tl-sm border border-border bg-card text-foreground"
                      : isOps
                        ? "rounded-tr-sm border border-[#0d9488]/25 bg-[#e6f7f5] text-foreground dark:bg-[#34d399]/16"
                        : "rounded-tr-sm bg-primary text-primary-foreground"
                  }`}
                >
                  {msg.text_masked}
                </div>

                {(msg.intent_hint ||
                  (msg.guardrails && msg.guardrails.length > 0)) && (
                  <div
                    className={`flex max-w-[84%] flex-wrap items-center gap-1 px-1 ${
                      isCustomer ? "justify-start" : "justify-end"
                    }`}
                  >
                    {msg.intent_hint && (
                      <span className="inline-flex items-center gap-1 rounded border border-border/80 bg-muted/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {msg.intent_hint}
                      </span>
                    )}
                    {msg.guardrails?.map((tag) => (
                      <span
                        key={tag}
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${GUARDRAIL_META[tag].className}`}
                      >
                        <ShieldCheck className="size-2.5" />
                        {GUARDRAIL_META[tag].label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
          <div ref={endRef} />
        </div>

        {/* Clean VoiceBeam Composer */}
        <div className="bg-card px-4 pt-2 pb-3">
          {isLocked ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-dashed bg-muted/40 py-2.5 text-xs text-muted-foreground">
              <Lock className="size-3.5" />
              <span>
                {active.state === "OPTED_OUT"
                  ? "Customer opted out (STOP locked)."
                  : "Closed politely due to abusive language."}
              </span>
            </div>
          ) : (
            <VoiceBeam
              stream={mic.stream}
              level={simListening ? 0.58 : 0}
              active={isBeamLive}
              theme={isDark ? "dark" : "light"}
              borderRadius={20}
              className="w-full"
            >
              <form
                onSubmit={(e) => void handleSendReply(e)}
                className="flex items-center gap-2 rounded-[20px] border bg-background px-3 py-1.5 shadow-2xs"
              >
                {active.human_takeover ? (
                  <Input
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={
                      isBeamLive
                        ? "Listening… speak or type reply..."
                        : `Reply to ${active.customer_alias}...`
                    }
                    className="h-8 flex-1 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0"
                    disabled={actionBusy}
                  />
                ) : (
                  <div className="flex min-w-0 flex-1 items-center gap-2.5 px-1">
                    <Avatar kind="agent" name="Sarvam 105B" size={24} working={isBeamLive} />
                    <span className="truncate text-xs text-muted-foreground">
                      {isBeamLive
                        ? "Listening via microphone…"
                        : "AI active · Click Take Over to reply manually"}
                    </span>
                  </div>
                )}

                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    variant={isBeamLive ? "default" : "ghost"}
                    size="sm"
                    onClick={() => void toggleVoiceListen()}
                    className={`h-8 gap-1.5 rounded-full px-3 text-xs ${
                      isBeamLive
                        ? "bg-primary text-primary-foreground hover:bg-primary/90"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    <Mic className="size-3.5" />
                    <span>{isBeamLive ? "Listening…" : "Dictate"}</span>
                  </Button>

                  {active.human_takeover ? (
                    <Button
                      type="submit"
                      size="sm"
                      disabled={actionBusy || !replyText.trim()}
                      className="h-8 rounded-full px-3.5 text-xs"
                    >
                      <Send className="size-3.5" data-icon="inline-start" />
                      Send
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 rounded-full px-3 text-xs"
                      onClick={() => void handleToggleTakeover()}
                    >
                      Take Over
                    </Button>
                  )}
                </div>
              </form>
            </VoiceBeam>
          )}
        </div>
      </>
    )
  }

  return (
    <BaseLayout fullHeight minimalHeader headerSlot={headerControls}>
      {view === "board" ? (
        /* ============ KANBAN BOARD VIEW (5 Stages, Drag & Drop) ============ */
        <div
          data-tour="queue-board"
          className="relative flex h-full min-h-0 flex-1 overflow-hidden"
        >
          <div className="flex h-full min-h-0 flex-1 gap-3 overflow-x-auto p-3 lg:p-4">
            {KANBAN_COLUMNS.map((col) => {
              const items = shipments.filter((s) =>
                col.states.includes(s.state)
              )
              const isDropTarget = dropCol === col.id
              return (
                <section
                  key={col.id}
                  onDragOver={(e) => {
                    e.preventDefault()
                    if (dropCol !== col.id) setDropCol(col.id)
                  }}
                  onDragLeave={() => {
                    if (dropCol === col.id) setDropCol(null)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    void handleDropToColumn(col)
                  }}
                  className={`flex h-full min-h-0 w-[268px] shrink-0 flex-col rounded-2xl border p-2.5 transition lg:w-auto lg:min-w-[235px] lg:flex-1 ${
                    isDropTarget
                      ? "border-primary bg-accent/60 ring-2 ring-primary/30"
                      : "border-border/70 bg-muted/45"
                  }`}
                >
                  {/* Column Header */}
                  <div className="mb-2.5 flex items-center justify-between px-1.5 pt-0.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`size-2 rounded-full ${col.dotClass}`}
                      />
                      <h2 className="font-display text-[13px] font-semibold tracking-tight">
                        {col.title}
                      </h2>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${col.pillClass}`}
                    >
                      {items.length}
                    </span>
                  </div>

                  {/* Scrollable Column Cards with Load More button */}
                  <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-0.5">
                    {items.slice(0, cardLimit).map((s) => {
                      const isDragging = dragAwb === s.awb
                      const isSelected = drawerOpen && selectedAwb === s.awb
                      return (
                        <article
                          key={s.awb}
                          draggable
                          onDragStart={(e) => {
                            setDragAwb(s.awb)
                            e.dataTransfer.effectAllowed = "move"
                          }}
                          onDragEnd={() => {
                            setDragAwb(null)
                            setDropCol(null)
                          }}
                          onClick={() => {
                            setSelectedAwb(s.awb)
                            setDrawerOpen(true)
                          }}
                          className={`group flex cursor-pointer flex-col gap-2 rounded-2xl border bg-card p-3 shadow-2xs transition hover:border-primary/40 ${
                            isDragging
                              ? "opacity-45 scale-[0.98]"
                              : isSelected
                                ? "border-primary ring-1 ring-primary/30"
                                : "border-border/80"
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <Avatar
                              name={s.customer_alias}
                              seed={s.awb}
                              size={24}
                              status={avatarStatusFor(s)}
                            />
                            <span className="truncate text-xs font-semibold">
                              {s.customer_alias}
                            </span>
                            <GripVertical className="ml-auto size-3.5 shrink-0 text-muted-foreground/40 opacity-0 transition group-hover:opacity-100" />
                          </div>

                          <p className="line-clamp-2 text-[11.5px] leading-snug text-muted-foreground">
                            {s.last_message_preview}
                          </p>

                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate font-mono text-[10px] text-muted-foreground">
                              {s.awb.slice(-6)} · {s.brand}
                            </span>
                            <span className="shrink-0 font-mono text-[11px] font-semibold">
                              {formatInr(s.cod_amount)}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1 pt-0.5">
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                              {LANGUAGE_SHORT[s.language]}
                            </span>
                            <span className="truncate rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                              {REASON_LABELS[s.reason_code]}
                            </span>
                            {s.fake_attempt_flag && (
                              <span className="rounded-full bg-[#ffe6ea] px-2 py-0.5 text-[10px] font-semibold text-[#be123c] dark:bg-[#fb7185]/20 dark:text-[#fda4af]">
                                Flagged
                              </span>
                            )}
                            {s.human_takeover && (
                              <span className="rounded-full bg-[#fff1e6] px-2 py-0.5 text-[10px] font-semibold text-[#c2410c] dark:bg-[#4f82ff]/20 dark:text-[#93b5ff]">
                                Human
                              </span>
                            )}
                          </div>
                        </article>
                      )
                    })}

                    {items.length > cardLimit && (
                      <button
                        type="button"
                        onClick={() => setCardLimit((n) => n + 100)}
                        className="cursor-pointer rounded-xl border border-dashed border-primary/40 bg-card/80 px-2 py-2 text-center font-mono text-[10px] font-semibold text-primary transition hover:bg-accent"
                      >
                        Load +100 more ({items.length - cardLimit} remaining)
                      </button>
                    )}
                    {items.length === 0 && (
                      <div className="flex flex-1 min-h-24 items-center justify-center rounded-xl border border-dashed border-border/80 px-3 text-center text-[11px] text-muted-foreground">
                        Drop case here
                      </div>
                    )}
                  </div>
                </section>
              )
            })}
          </div>

          {/* Slide-Over Detail Panel (BoardUI project-board pattern — wider & clip-free) */}
          {drawerOpen && active && (
            <aside className="absolute inset-y-2 right-2 z-30 flex w-[calc(100%-1rem)] max-w-[540px] min-w-0 flex-col overflow-hidden rounded-[22px] border bg-background shadow-2xl">
              {renderChatPane(true)}
            </aside>
          )}
        </div>
      ) : (
        /* ============ INBOX (CHAT) VIEW — Full Viewport 3-Pane ============ */
        <div className="grid h-full min-h-0 flex-1 grid-cols-1 divide-y overflow-hidden lg:grid-cols-[300px_minmax(0,1fr)] lg:divide-x lg:divide-y-0 xl:grid-cols-[310px_minmax(0,1fr)_315px]">
          {/* LEFT PANE: Clean Avatar Customer List */}
          <section className="flex h-full min-h-0 flex-col overflow-hidden bg-card">
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {shipments.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 p-8 text-center text-xs text-muted-foreground">
                  <Search className="size-5 opacity-50" />
                  <span>No shipments match those filters.</span>
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  {shipments.slice(0, 80).map((s) => {
                    const isSelected = s.awb === selectedAwb
                    const pill = s.fake_attempt_flag
                      ? {
                          label: "Flagged",
                          cls: "bg-[#ffe6ea] text-[#be123c] dark:bg-[#fb7185]/20 dark:text-[#fda4af]",
                        }
                      : s.human_takeover
                        ? {
                            label: "Human",
                            cls: "bg-[#fff1e6] text-[#c2410c] dark:bg-[#4f82ff]/20 dark:text-[#93b5ff]",
                          }
                        : s.state === "OPTED_OUT"
                          ? {
                              label: "STOP",
                              cls: "bg-muted text-muted-foreground",
                            }
                          : s.state === "RESOLVED"
                            ? {
                                label: "Rescued",
                                cls: "bg-[#e6f7f5] text-[#0f766e] dark:bg-[#34d399]/18 dark:text-[#6ee7b7]",
                              }
                            : null
                    return (
                      <button
                        key={s.awb}
                        type="button"
                        onClick={() => {
                          setSelectedAwb(s.awb)
                          setSearchParams({ awb: s.awb })
                        }}
                        className={`flex w-full cursor-pointer items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition ${
                          isSelected
                            ? "bg-muted shadow-2xs ring-1 ring-border/80"
                            : "hover:bg-muted/55"
                        }`}
                      >
                        <Avatar
                          name={s.customer_alias}
                          seed={s.awb}
                          size={32}
                          status={avatarStatusFor(s)}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[13px] font-semibold">
                              {s.customer_alias}
                            </span>
                            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                              {formatTimeIst(s.updated_at)}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            {s.last_message_preview}
                          </p>
                          <div className="mt-1 flex items-center justify-between gap-2">
                            <span className="truncate text-[11px] text-muted-foreground">
                              {s.brand} · {LANGUAGE_SHORT[s.language]}
                            </span>
                            {pill && (
                              <span
                                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold leading-none ${pill.cls}`}
                              >
                                {pill.label}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    )
                  })}
                  {shipments.length > 80 && (
                    <div className="py-2 text-center font-mono text-[10px] text-muted-foreground">
                      Showing first 80 of {shipments.length} — narrow via Filter or search
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="hidden items-center justify-between border-t bg-muted/30 px-3 py-1.5 text-[10px] text-muted-foreground lg:flex">
              <span>
                <kbd className="rounded border px-1 font-mono">J</kbd>/
                <kbd className="rounded border px-1 font-mono">K</kbd> navigate
              </span>
              <span>IST</span>
            </div>
          </section>

          {/* CENTER PANE: Full Chat Thread + VoiceBeam */}
          <section
            data-tour="queue-chat"
            className="flex h-full min-h-0 flex-col overflow-hidden bg-background"
          >
            {renderChatPane(false)}
          </section>

          {/* RIGHT PANE: Context & Audit Timeline */}
          <aside className="hidden h-full min-h-0 flex-col overflow-y-auto bg-card xl:flex">
            {active && (
              <div className="flex flex-col gap-4 p-4">
                {active.pending_action && (
                  <div className="rounded-2xl border bg-background p-3 shadow-2xs">
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                        Resolution Action
                      </span>
                      <Badge
                        variant="outline"
                        className={
                          active.pending_action.confirmed
                            ? "border-[#0d9488]/30 bg-[#e6f7f5] text-[10px] text-[#0f766e] dark:bg-[#34d399]/18 dark:text-[#6ee7b7]"
                            : "border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-300"
                        }
                      >
                        {active.pending_action.confirmed ? "Synced" : "Pending"}
                      </Badge>
                    </div>
                    <div className="text-xs font-semibold">
                      {ACTION_LABELS[active.pending_action.action]}
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      {active.pending_action.summary}
                    </p>
                    {!active.pending_action.confirmed && !isLocked && (
                      <Button
                        size="sm"
                        className="mt-2.5 h-8 w-full rounded-full text-xs"
                        disabled={actionBusy}
                        onClick={() => void handleConfirmSync()}
                      >
                        <CheckCircle2
                          className="size-3.5"
                          data-icon="inline-start"
                        />
                        Confirm &amp; Sync to TMS
                      </Button>
                    )}
                  </div>
                )}

                <div>
                  <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                    Shipment Details
                  </h3>
                  <dl className="grid grid-cols-2 gap-x-2 gap-y-2 rounded-2xl border bg-background p-3 text-xs">
                    <div>
                      <dt className="text-[10px] text-muted-foreground">
                        NDR ID
                      </dt>
                      <dd className="font-mono text-[11px] font-medium">
                        {active.ndr_id}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] text-muted-foreground">
                        COD Value
                      </dt>
                      <dd className="font-mono font-semibold">
                        {formatInr(active.cod_amount)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] text-muted-foreground">
                        Reason
                      </dt>
                      <dd className="font-medium">
                        {REASON_LABELS[active.reason_code]}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] text-muted-foreground">
                        Pincode
                      </dt>
                      <dd className="font-mono font-medium">
                        {active.pincode && active.pincode !== "000000" ? active.pincode : "Not in file"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] text-muted-foreground">
                        1st Contact SLA
                      </dt>
                      <dd className="inline-flex items-center gap-1 font-mono font-medium text-[#0f766e] dark:text-[#34d399]">
                        <Clock className="size-3" />
                        {active.first_contact_mins} min
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[10px] text-muted-foreground">
                        AI + Voice Cost
                      </dt>
                      <dd className="font-mono font-semibold">
                        {formatInr(
                          active.llm_cost_inr + active.voice_cost_inr,
                          2
                        )}
                      </dd>
                    </div>
                  </dl>
                </div>

                <Separator />

                <div>
                  <h3 className="mb-2.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                    Audit Timeline
                  </h3>
                  <ol className="relative flex flex-col gap-3 border-l border-border pl-4">
                    {active.timeline.map((ev) => {
                      const dotColor =
                        ev.status === "error"
                          ? "bg-rose-500"
                          : ev.status === "warn"
                            ? "bg-amber-500"
                            : "bg-emerald-500"
                      return (
                        <li key={ev.id} className="relative">
                          <span
                            className={`absolute top-1 -left-[20.5px] size-2 rounded-full ring-2 ring-card ${dotColor}`}
                          />
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-medium leading-snug">
                              {ev.title}
                            </span>
                            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                              {formatTimeIst(ev.created_at)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                            {ev.detail}
                          </p>
                          {ev.idempotency_key && (
                            <span className="mt-1 inline-block rounded bg-muted px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">
                              key: {ev.idempotency_key}
                            </span>
                          )}
                        </li>
                      )
                    })}
                  </ol>
                  <p className="mt-3 text-[10px] text-muted-foreground">
                    Updated {formatDateTimeIst(active.updated_at)} IST
                  </p>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </BaseLayout>
  )
}
