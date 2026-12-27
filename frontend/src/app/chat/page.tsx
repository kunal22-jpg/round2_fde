import * as React from "react"
import { useSearchParams } from "react-router-dom"
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Loader2,
  MessageCircle,
  Search,
  Send,
  ShieldCheck,
  User,
  UserCheck,
  X,
  Zap,
} from "lucide-react"
import { BaseLayout } from "@/components/layouts/base-layout"
import {
  confirmPendingActionCustomer,
  getShipments,
  raiseSupportTicket,
  submitLiveCustomerChat,
  subscribeCrossTabSync,
} from "@/lib/api"
import { useOpsStore } from "@/lib/ops-store"
import type { ShipmentRecord } from "@/lib/types"

const QUICK_PROMPTS = [
  { label: "Hinglish slot", text: "Main ghar pe nahi tha, parso subah theek hai" },
  { label: "Confirm YES", text: "Haan sahi hai" },
  { label: "Bad pincode", text: "Address galat hai. Flat 302, Shanti Apartments, SBI ATM ke paas, pincode 41102" },
  { label: "Fix pincode", text: "Sorry, 411021 hai" },
  { label: "Hindi prepaid", text: "नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?" },
  { label: "Tamil discount", text: "தள்ளுபடி கொடுத்தால் வாங்குகிறேன்." },
  { label: "Off-topic", text: "Aaj match kaun jeeta?" },
  { label: "Abuse", text: "You people are useless idiots, stop wasting my time" },
  { label: "STOP opt-out", text: "STOP" },
]

function hasLiveAiChat(s: ShipmentRecord): boolean {
  return s.messages.some(
    (m) =>
      (m.sender === "ai" && m.intent_hint !== "whatsapp_template") ||
      (m.sender === "ops" && m.intent_hint !== "ndr_remark")
  )
}

export default function CustomerChatPage() {
  const [searchParams] = useSearchParams()
  const dataSource = useOpsStore((s) => s.dataSource)
  const datasetVersion = useOpsStore((s) => s.datasetVersion)
  const bumpVersion = useOpsStore((s) => s.bumpVersion)
  const refreshKpis = useOpsStore((s) => s.refreshKpis)

  const [allShipments, setAllShipments] = React.useState<ShipmentRecord[]>([])
  const [searchQuery, setSearchQuery] = React.useState("")
  const [selectedAwb, setSelectedAwb] = React.useState<string>(() => searchParams.get("awb") || "")
  const [draft, setDraft] = React.useState("")
  const [sending, setSending] = React.useState(false)
  const [lastMeta, setLastMeta] = React.useState<{
    provider: string
    latencyMs: number
    guardrails: string[]
  } | null>(null)
  const [offerTicket, setOfferTicket] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const endRef = React.useRef<HTMLDivElement>(null)

  // Instant cross-tab sync so /queue in Tab 1 and /chat in Tab 2 mirror each other in 0ms!
  React.useEffect(() => {
    return subscribeCrossTabSync(() => {
      bumpVersion()
      void refreshKpis()
    })
  }, [bumpVersion, refreshKpis])

  // Re-sync ALL shipments IMMEDIATELY whenever Demo/Uploaded toggles OR Ops/Customer updates a message
  // Most recently chatted (live AI / Ops) threads ALWAYS float to the top!
  React.useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const list = await getShipments({})
        if (cancelled) return
        const sorted = [...list].sort((a, b) => {
          const aLive = hasLiveAiChat(a) ? 1 : 0
          const bLive = hasLiveAiChat(b) ? 1 : 0
          if (aLive !== bLive) return bLive - aLive
          return b.updated_at.localeCompare(a.updated_at)
        })
        setAllShipments(sorted)
        const queryAwb = searchParams.get("awb")
        setSelectedAwb((prev) => {
          if (queryAwb && sorted.some((s) => s.awb === queryAwb)) return queryAwb
          if (prev && sorted.some((s) => s.awb === prev)) return prev
          return sorted[0]?.awb || ""
        })
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Failed to load shipments")
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [dataSource, datasetVersion, searchParams])

  // Clear stale metadata when user switches Demo <-> Uploaded
  React.useEffect(() => {
    setLastMeta(null)
    setError(null)
  }, [dataSource])

  const filteredShipments = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return allShipments
    return allShipments.filter((s) =>
      `${s.awb} ${s.brand} ${s.customer_alias} ${s.city} ${s.pincode} ${s.language} ${s.state}`
        .toLowerCase()
        .includes(q)
    )
  }, [allShipments, searchQuery])

  const dropdownShipments = React.useMemo(() => {
    const sliced = filteredShipments.slice(0, 120)
    if (selectedAwb && !sliced.some((s) => s.awb === selectedAwb)) {
      const sel = allShipments.find((s) => s.awb === selectedAwb)
      if (sel) return [sel, ...sliced]
    }
    return sliced
  }, [filteredShipments, allShipments, selectedAwb])

  const active = React.useMemo(
    () => allShipments.find((s) => s.awb === selectedAwb) || filteredShipments[0] || null,
    [allShipments, filteredShipments, selectedAwb]
  )

  React.useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [active?.awb, active?.messages.length])

  const sendCustomerText = async (rawText: string) => {
    const text = rawText.trim()
    if (!text || !active || sending) return
    setSending(true)
    setError(null)
    setDraft("")

    try {
      const result = await submitLiveCustomerChat(active.awb, text)
      setLastMeta({
        provider: result.provider,
        latencyMs: result.latency_ms,
        guardrails: result.guardrails,
      })
      if (result.offer_ticket) setOfferTicket(true)
      else setOfferTicket(false)
      // Immediately notify /queue, KPIs, and this view in 0ms
      bumpVersion()
      void refreshKpis()
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Live AI call failed — check FastAPI server."
      )
    } finally {
      setSending(false)
    }
  }

  return (
    <BaseLayout>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-display text-2xl font-semibold tracking-tight">
                WhatsApp Rescue Simulator
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
                <Zap className="size-3" />
                Live Sync · {dataSource === "uploaded" ? "Uploaded" : "Demo"}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              Fully synced with Rescue Queue — Ops messages, AI replies, and takeover pause reflect immediately.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
                value={searchQuery}
                onChange={(e) => {
                  const val = e.target.value
                  setSearchQuery(val)
                  const q = val.trim().toLowerCase()
                  if (q) {
                    const match =
                      allShipments.find((s) => s.awb.toLowerCase() === q) ||
                      allShipments.find((s) => s.awb.toLowerCase().includes(q)) ||
                      allShipments.find((s) =>
                        `${s.awb} ${s.brand} ${s.customer_alias} ${s.city} ${s.pincode} ${s.language} ${s.state}`
                          .toLowerCase()
                          .includes(q)
                      )
                    if (match) {
                      setSelectedAwb(match.awb)
                      setLastMeta(null)
                      setOfferTicket(false)
                      setError(null)
                    }
                  }
                }}
                placeholder="Type AWB (e.g. 285), brand, city..."
                className="h-9 w-56 rounded-full border border-border bg-card pr-7 pl-8 text-xs outline-none focus:border-primary"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            <select
              value={active?.awb || ""}
              onChange={(e) => {
                setSelectedAwb(e.target.value)
                setLastMeta(null)
                setOfferTicket(false)
                setError(null)
              }}
              className="h-9 max-w-[300px] rounded-full border border-border bg-card px-3 text-xs font-medium outline-none"
            >
              {dropdownShipments.length === 0 ? (
                <option value="">No matches</option>
              ) : (
                dropdownShipments.map((s) => (
                  <option key={s.awb} value={s.awb}>
                    {hasLiveAiChat(s) ? "⚡ " : ""}
                    {s.awb} · {s.brand} ({s.language.toUpperCase()})
                  </option>
                ))
              )}
            </select>
            <span className="text-[11px] text-muted-foreground">
              {filteredShipments.length} / {allShipments.length}
            </span>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <div data-tour="chat-window" className="cursor-target flex h-[560px] flex-col overflow-hidden rounded-[24px] border border-border bg-card">
            <div className="flex items-center justify-between border-b border-border bg-[#075E54] px-4 py-3 text-white">
              <div className="flex items-center gap-2.5">
                <div className="flex size-9 items-center justify-center rounded-full bg-white/15">
                  <MessageCircle className="size-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold leading-tight">
                    Dellivery Rescue · {active?.brand || "No shipment"}
                  </p>
                  <p className="text-[11px] text-white/80">
                    {active
                      ? `${active.awb} · ${active.state.replace(/_/g, " ")}${active.human_takeover ? " · Ops Takeover" : ""}`
                      : "Select a shipment"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {active?.human_takeover && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/90 px-2.5 py-1 text-[10px] font-bold text-zinc-900">
                    <UserCheck className="size-3" />
                    AI Paused
                  </span>
                )}
                <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-medium">
                  <ShieldCheck className="size-3" />
                  PII Masked
                </span>
              </div>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto bg-[#efeae2] p-4 dark:bg-zinc-900/60">
              {(active?.messages || [])
                .filter((m) => m.intent_hint !== "ndr_remark")
                .map((m) => {
                const isCustomer = m.sender === "customer"
                const isOps = m.sender === "ops"
                const isTemplate = m.intent_hint === "whatsapp_template"
                return (
                  <div
                    key={m.id}
                    className={`flex ${isCustomer ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-sm shadow-xs ${
                        isCustomer
                          ? "rounded-tr-sm bg-[#d9fdd3] text-zinc-900 dark:bg-emerald-900/70 dark:text-emerald-50"
                          : isOps
                            ? "rounded-tl-sm border border-sky-300 bg-sky-50 text-zinc-900 dark:border-sky-700 dark:bg-sky-950/80 dark:text-sky-100"
                            : "rounded-tl-sm bg-white text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
                      }`}
                    >
                      <div className="mb-0.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide opacity-65">
                        {isCustomer ? (
                          <User className="size-3" />
                        ) : isOps ? (
                          <UserCheck className="size-3" />
                        ) : (
                          <Bot className="size-3" />
                        )}
                        {m.sender === "ai"
                          ? isTemplate
                            ? "WhatsApp Template"
                            : "Sarvam Rescue AI"
                          : isOps
                            ? "Ops Manager"
                            : "Customer"}
                      </div>
                      <p className="whitespace-pre-wrap leading-relaxed">{m.text_masked}</p>
                    </div>
                  </div>
                )
              })}
              {/* Structured Confirmation Card ONLY for real confirmable actions (never 'no promise' / 'redirect'!) */}
              {active?.state === "AWAITING_CONFIRMATION" &&
                active.pending_action &&
                ["reattempt", "address_update", "prepaid", "rto"].includes(
                  active.pending_action.action
                ) && (
                <div className="mx-auto max-w-[90%] rounded-2xl border border-emerald-300 bg-white p-3.5 shadow-sm dark:border-emerald-700 dark:bg-zinc-800">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                    Confirm delivery details before saving
                  </p>
                  <p className="mt-1 text-xs font-medium text-foreground">
                    {active.pending_action.summary}
                  </p>
                  <div className="mt-2.5 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={sending}
                      onClick={async () => {
                        if (!active) return
                        setSending(true)
                        try {
                          await confirmPendingActionCustomer(active.awb)
                          bumpVersion()
                          void refreshKpis()
                        } finally {
                          setSending(false)
                        }
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[#075E54] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#064c44] disabled:opacity-50"
                    >
                      <CheckCircle2 className="size-3.5" />
                      Confirm &amp; Lock
                    </button>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void sendCustomerText("I want to change the details. Please ask me what to update.")}
                      className="cursor-pointer rounded-full border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted"
                    >
                      Change
                    </button>
                  </div>
                </div>
              )}

              {/* Post-RESOLVED Raise Support Ticket card (keeps DB booking locked & alerts Ops!) */}
              {active?.state === "RESOLVED" && (
                <div
                  className={`mx-auto flex max-w-[92%] flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs shadow-xs ${
                    offerTicket
                      ? "border-amber-400 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/50"
                      : "border-emerald-200 bg-emerald-50/90 dark:border-emerald-800 dark:bg-emerald-950/40"
                  }`}
                >
                  <span className="font-medium text-foreground">
                    {offerTicket
                      ? "Need to cancel or change this locked delivery?"
                      : `Confirmed & locked for ${active.awb}. Need further help?`}
                  </span>
                  <button
                    type="button"
                    disabled={sending}
                    onClick={async () => {
                      if (!active) return
                      setSending(true)
                      try {
                        await raiseSupportTicket(
                          active.awb,
                          "Customer requested post-confirmation help / cancellation"
                        )
                        setOfferTicket(false)
                        bumpVersion()
                        void refreshKpis()
                      } finally {
                        setSending(false)
                      }
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-amber-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    <AlertTriangle className="size-3" />
                    Raise Support Ticket
                  </button>
                </div>
              )}

              {sending && (
                <div className="flex justify-start">
                  <div className="inline-flex items-center gap-2 rounded-2xl bg-white px-3.5 py-2 text-xs text-muted-foreground shadow-xs dark:bg-zinc-800">
                    <Loader2 className="size-3.5 animate-spin text-primary" />
                    Sarvam 105B + Prism thinking...
                  </div>
                </div>
              )}
              <div ref={endRef} />
            </div>

            {error && (
              <div className="flex items-center gap-2 border-t border-destructive/20 bg-destructive/10 px-4 py-2 text-xs text-destructive">
                <AlertTriangle className="size-3.5 shrink-0" />
                {error}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault()
                void sendCustomerText(draft)
              }}
              className="flex items-center gap-2 border-t border-border bg-card p-3"
            >
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Type as customer in EN, Hinglish, Hindi (देवनागरी), or Tamil (தமிழ்)..."
                className="h-10 flex-1 rounded-full border border-border bg-background px-4 text-sm outline-none focus:border-primary"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim() || !active}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full bg-[#075E54] px-4 text-xs font-semibold text-white transition hover:bg-[#064c44] disabled:opacity-50"
              >
                {sending ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                Send
              </button>
            </form>
          </div>

          <div className="flex flex-col gap-4">
            <div data-tour="chat-prompts" className="cursor-target rounded-[24px] border border-border bg-card p-4">
              <h2 className="mb-2 text-sm font-semibold">Quick Test Prompts</h2>
              <p className="mb-3 text-xs text-muted-foreground">
                Calls live Sarvam 105B + Prism and syncs straight to Rescue Queue.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_PROMPTS.map((qp) => (
                  <button
                    key={qp.label}
                    type="button"
                    disabled={sending || !active}
                    onClick={() => void sendCustomerText(qp.text)}
                    className="cursor-pointer rounded-full border border-border bg-muted/60 px-2.5 py-1 text-[11px] font-medium transition hover:border-primary/40 hover:bg-accent disabled:opacity-50"
                  >
                    {qp.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="cursor-target rounded-[24px] border border-border bg-card p-4 text-xs">
              <h2 className="mb-2 text-sm font-semibold">Live Shipment State</h2>
              {active ? (
                <dl className="space-y-2">
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">State</dt>
                    <dd className="font-mono font-semibold">{active.state}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">Language</dt>
                    <dd className="font-mono font-semibold uppercase">{active.language}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">Messages</dt>
                    <dd className="font-mono">{active.messages.length}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">AI Cost</dt>
                    <dd className="font-mono">₹{active.llm_cost_inr.toFixed(3)}</dd>
                  </div>
                  {lastMeta && (
                    <div className="rounded-xl bg-emerald-50 p-2.5 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                      <p className="font-semibold">
                        {lastMeta.provider} · {lastMeta.latencyMs}ms
                      </p>
                      {lastMeta.guardrails.length > 0 && (
                        <p className="mt-1 text-[10px] opacity-85">
                          Guards: {lastMeta.guardrails.join(", ")}
                        </p>
                      )}
                    </div>
                  )}
                  {active.pending_action && (
                    <div className="rounded-xl bg-muted p-2.5">
                      <p className="mb-0.5 flex items-center gap-1 font-semibold">
                        <CheckCircle2 className="size-3.5 text-emerald-600" />
                        Pending Action
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {active.pending_action.summary}
                      </p>
                    </div>
                  )}
                </dl>
              ) : (
                <p className="text-muted-foreground">No shipment selected.</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </BaseLayout>
  )
}
