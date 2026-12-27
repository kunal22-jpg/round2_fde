import * as React from "react"
import { GripVertical } from "lucide-react"
import { Avatar } from "@/components/ui/clean-avatar"
import { formatInr, LANGUAGE_SHORT, REASON_LABELS } from "@/lib/format"
import type { ConversationState, ShipmentRecord } from "@/lib/types"

export interface KanbanColumn {
  id: string
  title: string
  states: ConversationState[]
  targetState: ConversationState
  dotClass: string
  pillClass: string
  colClass: string
}

const KANBAN_COLUMNS: KanbanColumn[] = [
  {
    id: "awaiting",
    title: "Awaiting Reply",
    states: ["AWAITING_INTENT"],
    targetState: "AWAITING_INTENT",
    dotClass: "bg-[#f97316]",
    pillClass: "bg-[#f97316] text-white dark:bg-[#ff7a2f]/25 dark:text-[#ffd2ae]",
    colClass: "border-[#f97316]/45 bg-[#ffedd5]/82 dark:border-[#ff9c60]/30 dark:bg-[#ff7a2f]/[0.11]",
  },
  {
    id: "confirming",
    title: "Confirming",
    states: ["AWAITING_CONFIRMATION"],
    targetState: "AWAITING_CONFIRMATION",
    dotClass: "bg-[#3b82f6]",
    pillClass: "bg-[#2563eb] text-white dark:bg-[#5b8cff]/25 dark:text-[#c9dbff]",
    colClass: "border-[#3b82f6]/45 bg-[#dbeafe]/82 dark:border-[#869cff]/30 dark:bg-[#5b8cff]/[0.11]",
  },
  {
    id: "escalated",
    title: "Escalated",
    states: ["HANDED_TO_OPS"],
    targetState: "HANDED_TO_OPS",
    dotClass: "bg-[#e11d64]",
    pillClass: "bg-[#e11d64] text-white dark:bg-[#ff2e7a]/25 dark:text-[#ffc2da]",
    colClass: "border-[#f43f7a]/45 bg-[#ffe4ec]/82 dark:border-[#ff76a8]/30 dark:bg-[#ff2e7a]/[0.11]",
  },
  {
    id: "rescued",
    title: "Rescued",
    states: ["RESOLVED"],
    targetState: "RESOLVED",
    dotClass: "bg-[#059669]",
    pillClass: "bg-[#059669] text-white dark:bg-emerald-500/25 dark:text-emerald-200",
    colClass: "border-[#10b981]/45 bg-[#d1fae5]/82 dark:border-emerald-400/30 dark:bg-emerald-500/[0.11]",
  },
  {
    id: "closed",
    title: "Closed / STOP",
    states: ["OPTED_OUT", "CLOSED_ABUSE"],
    targetState: "OPTED_OUT",
    dotClass: "bg-slate-600 dark:bg-slate-400",
    pillClass: "bg-slate-700 text-white dark:bg-white/15 dark:text-slate-200",
    colClass: "border-slate-400/50 bg-slate-200/78 dark:border-white/18 dark:bg-white/[0.06]",
  },
]

function avatarStatusFor(s: ShipmentRecord): "online" | "away" | "busy" | undefined {
  if (s.fake_attempt_flag || s.state === "HANDED_TO_OPS") return "busy"
  if (s.state === "RESOLVED") return "online"
  if (s.state === "AWAITING_INTENT" || s.state === "AWAITING_CONFIRMATION") return "away"
  return undefined
}

interface QueueBoardViewProps {
  shipments: ShipmentRecord[]
  selectedAwb: string
  drawerOpen: boolean
  cardLimit: number
  onLoadMore: () => void
  onSelectCard: (s: ShipmentRecord) => void
  onMoveCard: (s: ShipmentRecord, targetState: ConversationState, colTitle: string) => Promise<void>
}

export function QueueBoardView({
  shipments,
  selectedAwb,
  drawerOpen,
  cardLimit,
  onLoadMore,
  onSelectCard,
  onMoveCard,
}: QueueBoardViewProps) {
  const [dragAwb, setDragAwb] = React.useState<string | null>(null)
  const [dropCol, setDropCol] = React.useState<string | null>(null)

  const handleDrop = async (col: KanbanColumn) => {
    setDropCol(null)
    if (!dragAwb) return
    const item = shipments.find((s) => s.awb === dragAwb)
    setDragAwb(null)
    if (!item || col.states.includes(item.state)) return
    await onMoveCard(item, col.targetState, col.title)
  }

  return (
    <div className="flex h-full max-h-full min-h-0 flex-1 gap-3 overflow-x-auto p-3 lg:p-4">
      {KANBAN_COLUMNS.map((col) => {
        const items = shipments.filter((s) => col.states.includes(s.state))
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
              void handleDrop(col)
            }}
            className={`flex h-full min-h-0 w-[268px] shrink-0 flex-col rounded-[22px] border p-2.5 backdrop-blur-md transition lg:w-auto lg:min-w-[232px] lg:flex-1 ${
              isDropTarget
                ? "border-primary bg-primary/14 ring-2 ring-primary/35"
                : col.colClass
            }`}
          >
            {/* Column Header */}
            <div className="mb-2.5 flex shrink-0 items-center justify-between px-1.5 pt-0.5">
              <div className="flex items-center gap-2">
                <span className={`size-2 rounded-full ${col.dotClass}`} />
                <h2 className="font-display text-[13px] font-semibold tracking-tight text-foreground">
                  {col.title}
                </h2>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${col.pillClass}`}
              >
                {items.length}
              </span>
            </div>

            {/* Scrollable Luminous Kanban Cards — each wrapped in cursor-target! */}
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
                    onClick={() => onSelectCard(s)}
                    data-cursor-label="Inspect"
                    className={`cursor-target glass-card group flex cursor-pointer flex-col gap-2 rounded-2xl p-3 transition ${
                      isDragging
                        ? "scale-[0.97] opacity-45"
                        : isSelected
                          ? "border-primary ring-2 ring-primary/40"
                          : "hover:border-primary/45"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Avatar
                        name={s.customer_alias}
                        seed={s.awb}
                        size={24}
                        status={avatarStatusFor(s)}
                      />
                      <span className="truncate text-xs font-semibold text-foreground">
                        {s.customer_alias}
                      </span>
                      <GripVertical className="ml-auto size-3.5 shrink-0 text-muted-foreground/50 opacity-0 transition group-hover:opacity-100" />
                    </div>

                    <p className="line-clamp-2 text-[11.5px] leading-snug text-muted-foreground">
                      {s.last_message_preview}
                    </p>

                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate font-mono text-[10px] text-muted-foreground">
                        {s.awb.slice(-6)} · {s.brand}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] font-semibold text-foreground">
                        {formatInr(s.cod_amount)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <span className="rounded-full bg-foreground/[0.08] px-2 py-0.5 text-[10px] font-medium text-foreground/80">
                        {LANGUAGE_SHORT[s.language]}
                      </span>
                      <span className="truncate rounded-full bg-foreground/[0.06] px-2 py-0.5 text-[10px] text-muted-foreground">
                        {REASON_LABELS[s.reason_code]}
                      </span>
                      {s.fake_attempt_flag && (
                        <span className="rounded-full bg-[#ff2e7a]/18 px-2 py-0.5 text-[10px] font-semibold text-[#be123c] dark:text-[#ff9bc2]">
                          Flagged
                        </span>
                      )}
                      {s.human_takeover && (
                        <span className="rounded-full bg-[#ff7a2f]/18 px-2 py-0.5 text-[10px] font-semibold text-[#c2410c] dark:text-[#ffb47a]">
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
                  onClick={onLoadMore}
                  className="cursor-pointer rounded-xl border border-dashed border-primary/45 bg-card px-2 py-2 text-center font-mono text-[10px] font-semibold text-primary transition hover:bg-accent"
                >
                  Load +100 more ({items.length - cardLimit} remaining)
                </button>
              )}

              {items.length === 0 && (
                <div className="flex min-h-24 flex-1 items-center justify-center rounded-xl border border-dashed border-border/80 px-3 text-center text-[11px] text-muted-foreground">
                  Drop case here
                </div>
              )}
            </div>
          </section>
        )
      })}
    </div>
  )
}
