import * as React from "react"
import { Link, useNavigate } from "react-router-dom"
import { AlertTriangle, Menu, MessageCircle, Mic, Search } from "lucide-react"
import { CommandSearch } from "@/components/command-search"
import { ModeToggle } from "@/components/mode-toggle"
import { getShipments } from "@/lib/api"
import { useOpsStore } from "@/lib/ops-store"

export function SiteHeader({
  minimal = false,
  centerSlot,
  onOpenMobileMenu,
}: {
  minimal?: boolean
  centerSlot?: React.ReactNode
  onOpenMobileMenu?: () => void
}) {
  const [searchOpen, setSearchOpen] = React.useState(false)
  const navigate = useNavigate()
  const kpis = useOpsStore((s) => s.kpis)
  const setFilters = useOpsStore((s) => s.setFilters)
  const openVoiceRescue = useOpsStore((s) => s.openVoiceRescue)

  React.useEffect(() => {
    if (minimal) return
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setSearchOpen((open) => !open)
      }
    }
    document.addEventListener("keydown", down)
    return () => document.removeEventListener("keydown", down)
  }, [minimal])

  const jumpToQueueFilter = (fakeOnly = false) => {
    setFilters({ status: "ALL", fake_attempt: fakeOnly })
    navigate("/queue")
  }

  const handleQuickVoice = async () => {
    try {
      const list = await getShipments()
      if (list.length > 0) openVoiceRescue(list[0])
    } catch {
      // ignore if empty
    }
  }

  return (
    <>
      <header className="sticky top-0 z-30 flex h-[64px] shrink-0 items-center px-3 pt-2 lg:px-4">
        <div className="flex w-full items-center gap-2.5">
          {/* Brand identity kept as Dellivery / NDR Rescue */}
          <div className="flex shrink-0 items-center gap-2">
            {onOpenMobileMenu && (
              <button
                type="button"
                onClick={onOpenMobileMenu}
                aria-label="Open navigation menu"
                className="glass-pill inline-flex size-10 cursor-pointer items-center justify-center rounded-full text-foreground lg:hidden"
              >
                <Menu className="size-[18px]" />
              </button>
            )}
            <Link
              to="/home"
              className="glass-pill inline-flex h-10 items-center gap-2.5 rounded-full pr-4 pl-1.5 transition hover:scale-[1.01]"
            >
              <span className="flex size-7 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs">
                <svg
                  viewBox="0 0 24 24"
                  width="15"
                  height="15"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M5 7l6 11 5-10" />
                  <circle cx="19.5" cy="4.5" r="1.4" opacity="0.7" />
                </svg>
              </span>
              <span className="font-display text-[17px] font-semibold tracking-tight text-foreground">
                Dellivery
              </span>
              <span className="hidden text-[11px] font-medium text-foreground/65 sm:inline">
                NDR Rescue
              </span>
            </Link>
          </div>

          {/* Centered Floating Pill Search Bar */}
          {minimal ? (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {centerSlot}
            </div>
          ) : (
            <div className="mx-auto hidden max-w-[440px] flex-1 items-center justify-center md:flex">
              <div className="glass-pill flex h-10 w-full items-center gap-2 rounded-full pr-1.5 pl-1.5">
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  className="flex flex-1 cursor-pointer items-center gap-2.5 rounded-full px-1 text-left text-xs text-foreground/65 transition hover:text-foreground"
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/16 text-primary">
                    <Search className="size-3.5" />
                  </span>
                  <span className="truncate">Search AWBs, hubs, brands...</span>
                  <kbd className="ml-auto hidden rounded-full bg-foreground/10 px-2 py-0.5 font-mono text-[10px] font-medium text-foreground/70 xl:inline">
                    ⌘K
                  </kbd>
                </button>
                <button
                  type="button"
                  onClick={() => void handleQuickVoice()}
                  title="Quick AI Voice Rescue"
                  aria-label="Open Voice Rescue"
                  className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground/75 transition hover:bg-foreground/10 hover:text-foreground"
                >
                  <Mic className="size-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Right Utility Cluster (clean — palette switcher removed) */}
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <ModeToggle variant="segmented" />

            {kpis && (
              <button
                type="button"
                onClick={() => jumpToQueueFilter(true)}
                title="Jump to flagged fake attempts"
                className="glass-pill hidden h-10 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium text-destructive transition hover:scale-[1.02] xl:inline-flex"
              >
                <AlertTriangle className="size-3.5" />
                <span className="font-mono font-semibold tabular-nums">
                  {kpis.fake_attempt_count}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => navigate("/chat")}
              title="Open Customer Chat"
              aria-label="Customer Chat"
              className="glass-pill hidden size-10 cursor-pointer items-center justify-center rounded-full text-foreground/80 transition hover:text-foreground md:inline-flex"
            >
              <MessageCircle className="size-4" />
            </button>

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Search"
              className="glass-pill inline-flex size-10 cursor-pointer items-center justify-center rounded-full text-foreground/80 md:hidden"
            >
              <Search className="size-4" />
            </button>

            <button
              type="button"
              onClick={() => navigate("/overview")}
              title="Fatima · Desk Lead (Gurugram NDR Desk)"
              className="glass-pill hidden h-10 cursor-pointer items-center gap-2.5 rounded-full pr-3.5 pl-1.5 transition hover:scale-[1.01] lg:inline-flex"
            >
              <span className="flex size-7 items-center justify-center rounded-full bg-primary/18 text-[11px] font-bold text-primary">
                FM
              </span>
              <span className="hidden flex-col text-left leading-tight 2xl:flex">
                <span className="text-[11px] font-semibold text-foreground">Fatima</span>
                <span className="text-[10px] text-foreground/65">Desk Lead</span>
              </span>
            </button>
          </div>
        </div>
      </header>

      {!minimal && (
        <CommandSearch open={searchOpen} onOpenChange={setSearchOpen} />
      )}
    </>
  )
}
