import * as React from "react"
import { useNavigate } from "react-router-dom"
import { AlertTriangle, Clock, IndianRupee, TrendingUp } from "lucide-react"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { CommandSearch, SearchTrigger } from "@/components/command-search"
import { ModeToggle } from "@/components/mode-toggle"
import { useOpsStore } from "@/lib/ops-store"
import { formatInr } from "@/lib/format"

export function SiteHeader({
  minimal = false,
  centerSlot,
}: {
  minimal?: boolean
  centerSlot?: React.ReactNode
}) {
  const [searchOpen, setSearchOpen] = React.useState(false)
  const navigate = useNavigate()
  const kpis = useOpsStore((s) => s.kpis)
  const setFilters = useOpsStore((s) => s.setFilters)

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

  return (
    <>
      <header className="sticky top-0 z-20 flex h-(--header-height) shrink-0 items-center bg-background/90 px-4 backdrop-blur lg:px-5">
        <div className="flex w-full items-center gap-2">
          <SidebarTrigger className="size-9 shrink-0 rounded-full bg-card hover:bg-accent" />

          {minimal ? (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {centerSlot}
            </div>
          ) : (
            <>
              {/* Clean Pill KPI Strip */}
              {kpis && (
                <div className="hidden items-center gap-2 xl:flex">
                  <button
                    type="button"
                    onClick={() => jumpToQueueFilter(false)}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-card px-3.5 text-xs font-medium transition hover:bg-accent"
                  >
                    <TrendingUp className="size-3.5 text-primary" />
                    <span className="text-muted-foreground">Rescued</span>
                    <span className="font-semibold text-foreground">
                      {kpis.rescued_pct}%
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => navigate("/overview")}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-card px-3.5 text-xs font-medium transition hover:bg-accent"
                  >
                    <Clock className="size-3.5 text-[#5b3fc4] dark:text-[#c9bbf9]" />
                    <span className="text-muted-foreground">Med</span>
                    <span className="font-semibold text-foreground">
                      {kpis.median_resolve_mins}m
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => navigate("/overview")}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-card px-3.5 text-xs font-medium transition hover:bg-accent"
                  >
                    <IndianRupee className="size-3.5" />
                    <span className="font-semibold text-foreground">
                      {formatInr(kpis.avg_cost_inr, 2)}
                    </span>
                    <span className="text-muted-foreground">/rescue</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => jumpToQueueFilter(true)}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-[#ffe6ea] px-3.5 text-xs font-medium text-[#be123c] transition hover:opacity-90 dark:bg-[#fb7185]/20 dark:text-[#fda4af]"
                  >
                    <AlertTriangle className="size-3.5" />
                    <span className="font-semibold">
                      {kpis.fake_attempt_count}
                    </span>
                    <span>flags</span>
                  </button>
                </div>
              )}

              <div className="ml-auto flex items-center gap-2">
                {kpis && (
                  <div className="hidden h-9 items-center gap-1.5 rounded-full bg-[#fff1e6] px-3.5 text-[11px] font-semibold text-[#c2410c] sm:inline-flex dark:bg-[#4f82ff]/16 dark:text-[#93b5ff]">
                    <span className="size-1.5 rounded-full bg-primary" />
                    <span className="font-mono">
                      TMS {kpis.tms_rpm_used}/{kpis.tms_rpm_cap} rpm
                    </span>
                  </div>
                )}
                <div className="w-36 sm:w-44 lg:w-52">
                  <SearchTrigger onClick={() => setSearchOpen(true)} />
                </div>
              </div>
            </>
          )}

          <div className="ml-auto shrink-0">
            <ModeToggle variant="ghost" />
          </div>
        </div>
      </header>
      {!minimal && (
        <CommandSearch open={searchOpen} onOpenChange={setSearchOpen} />
      )}
    </>
  )
}
