import * as React from "react"
import {
  BarChart3,
  Compass,
  FlaskConical,
  Home,
  Inbox,
  MapPin,
  MessageCircle,
  Store,
  Upload,
  X,
} from "lucide-react"
import { Link, useLocation } from "react-router-dom"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { toast } from "@/components/ui/toast"
import { useOpsStore } from "@/lib/ops-store"

const NAV_ITEMS = [
  { title: "Home", url: "/home", match: ["/home", "/home-1"], icon: Home },
  { title: "Overview Analytics", url: "/overview", match: ["/overview"], icon: BarChart3 },
  { title: "Rescue Queue", url: "/queue", match: ["/queue"], icon: Inbox },
  { title: "Customer Chat", url: "/chat", match: ["/chat"], icon: MessageCircle },
  { title: "Live Tracking", url: "/radar", match: ["/radar"], icon: MapPin },
  { title: "Eval Lab", url: "/evals", match: ["/evals"], icon: FlaskConical },
  { title: "Brand Rules", url: "/brands", match: ["/brands"], icon: Store },
]

interface FrostedRailProps {
  mobileOpen?: boolean
  onMobileClose?: () => void
}

export function FrostedRail({ mobileOpen = false, onMobileClose }: FrostedRailProps) {
  const location = useLocation()
  const kpis = useOpsStore((s) => s.kpis)
  const dataSource = useOpsStore((s) => s.dataSource)
  const uploadedMeta = useOpsStore((s) => s.uploadedMeta)
  const openUploadModal = useOpsStore((s) => s.openUploadModal)
  const setDataSource = useOpsStore((s) => s.setDataSource)
  const tourActive = useOpsStore((s) => s.tourActive)
  const startTour = useOpsStore((s) => s.startTour)
  const stopTour = useOpsStore((s) => s.stopTour)
  const [confirmTourOpen, setConfirmTourOpen] = React.useState(false)

  const handleTourClick = () => {
    if (tourActive) {
      void stopTour()
    } else if (dataSource === "uploaded") {
      setConfirmTourOpen(true)
    } else {
      void startTour()
    }
  }

  const handleToggleDataSource = () => {
    if (!uploadedMeta) {
      openUploadModal()
      return
    }
    const next = dataSource === "demo" ? "uploaded" : "demo"
    void setDataSource(next)
    toast.add({
      type: "info",
      title: next === "uploaded" ? "Viewing Uploaded Dataset" : "Viewing Demo Data",
    })
  }

  const railButtons = (
    <TooltipProvider delay={120}>
      <nav className="flex flex-1 flex-col items-center gap-2" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const isActive = item.match.includes(location.pathname)
          const badgeCount =
            item.url === "/queue"
              ? kpis?.escalated_count
              : item.url === "/radar"
                ? kpis?.fake_attempt_count
                : undefined

          return (
            <Tooltip key={item.url}>
              <TooltipTrigger
                render={
                  <Link
                    to={item.url}
                    onClick={onMobileClose}
                    aria-label={item.title}
                    aria-current={isActive ? "page" : undefined}
                    className={`relative flex size-11 cursor-pointer items-center justify-center rounded-full transition-all duration-200 ${
                      isActive
                        ? "bg-primary text-primary-foreground shadow-sm scale-[1.03]"
                        : "text-foreground/75 hover:bg-foreground/[0.06] hover:text-foreground"
                    }`}
                  />
                }
              >
                <item.icon className="size-[18px]" strokeWidth={isActive ? 2.1 : 1.85} />
                {typeof badgeCount === "number" && badgeCount > 0 && (
                  <span
                    className={`absolute -top-0.5 -right-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 font-mono text-[10px] font-semibold leading-none tabular-nums ${
                      item.url === "/radar"
                        ? "bg-destructive text-white shadow-xs"
                        : isActive
                          ? "bg-foreground text-background shadow-xs"
                          : "bg-primary text-primary-foreground shadow-xs"
                    }`}
                  >
                    {badgeCount > 99 ? "99+" : badgeCount}
                  </span>
                )}
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={10} className="glass-panel rounded-full px-3 py-1.5 text-xs font-medium text-foreground">
                {item.title}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </nav>

      {/* Bottom utility actions */}
      <div className="mt-4 flex flex-col items-center gap-2 border-t border-border/60 pt-3">
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={handleTourClick}
                aria-label={tourActive ? "Stop Demo Tour" : "Start Demo Tour"}
                className={`flex size-10 cursor-pointer items-center justify-center rounded-full transition-all ${
                  tourActive
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-foreground/75 hover:bg-foreground/[0.06] hover:text-foreground"
                }`}
              />
            }
          >
            <Compass className="size-[17px]" />
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={10} className="glass-panel rounded-full px-3 py-1.5 text-xs font-medium text-foreground">
            {tourActive ? "Stop Demo Tour" : "Demo Tour"}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={() => {
                  onMobileClose?.()
                  openUploadModal()
                }}
                aria-label="Upload Dataset"
                className="flex size-10 cursor-pointer items-center justify-center rounded-full text-foreground/75 transition-all hover:bg-foreground/[0.06] hover:text-foreground"
              />
            }
          >
            <Upload className="size-[17px]" />
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={10} className="glass-panel rounded-full px-3 py-1.5 text-xs font-medium text-foreground">
            Upload Data ({dataSource === "uploaded" ? "Uploaded" : "Demo"})
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={handleToggleDataSource}
                aria-label="Data source status"
                className="mt-0.5 flex size-9 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-accent text-[11px] font-bold text-accent-foreground transition hover:scale-105"
              />
            }
          >
            FM
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={10} className="glass-panel rounded-2xl px-3 py-2 text-xs text-foreground">
            <div className="font-semibold">Fatima · Desk Lead</div>
            <div className="text-[11px] text-muted-foreground">
              {dataSource === "uploaded" && uploadedMeta
                ? `Uploaded (${uploadedMeta.totalNdrs} cases)`
                : "Demo dataset active"}
            </div>
          </TooltipContent>
        </Tooltip>
      </div>
    </TooltipProvider>
  )

  return (
    <>
      {/* Desktop floating vertical pill rail */}
      <aside className="fixed top-[74px] bottom-4 left-4 z-30 hidden w-[64px] flex-col items-center lg:flex">
        <div className="glass-panel flex max-h-full w-full flex-col items-center overflow-y-auto rounded-[32px] py-3">
          {railButtons}
        </div>
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            onClick={onMobileClose}
            className="absolute inset-0 bg-black/25 backdrop-blur-[2px]"
          />
          <aside className="glass-panel relative m-3 flex w-[264px] flex-col rounded-[28px] p-4 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs">
                  <svg
                    viewBox="0 0 24 24"
                    width="18"
                    height="18"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M5 7l6 11 5-10" />
                    <circle cx="19.5" cy="4.5" r="1.4" opacity="0.7" />
                  </svg>
                </div>
                <div className="leading-tight">
                  <div className="font-display text-base font-semibold">Dellivery</div>
                  <div className="text-[11px] text-muted-foreground">NDR Rescue</div>
                </div>
              </div>
              <button
                type="button"
                onClick={onMobileClose}
                className="flex size-8 cursor-pointer items-center justify-center rounded-full hover:bg-foreground/[0.06]"
              >
                <X className="size-4" />
              </button>
            </div>

            <nav className="flex flex-1 flex-col gap-1">
              {NAV_ITEMS.map((item) => {
                const isActive = item.match.includes(location.pathname)
                const badgeCount =
                  item.url === "/queue"
                    ? kpis?.escalated_count
                    : item.url === "/radar"
                      ? kpis?.fake_attempt_count
                      : undefined
                return (
                  <Link
                    key={item.url}
                    to={item.url}
                    onClick={onMobileClose}
                    className={`flex h-11 items-center gap-3 rounded-2xl px-3.5 text-sm font-medium transition ${
                      isActive
                        ? "bg-primary text-primary-foreground shadow-xs"
                        : "text-foreground/85 hover:bg-foreground/[0.06]"
                    }`}
                  >
                    <item.icon className="size-[18px]" />
                    <span className="truncate">{item.title}</span>
                    {typeof badgeCount === "number" && badgeCount > 0 && (
                      <span
                        className={`ml-auto inline-flex h-5 min-w-6 items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-semibold tabular-nums ${
                          isActive
                            ? "bg-white/25 text-white"
                            : "bg-accent text-accent-foreground"
                        }`}
                      >
                        {badgeCount}
                      </span>
                    )}
                  </Link>
                )
              })}
            </nav>

            <div className="mt-3 flex flex-col gap-2 border-t border-border/60 pt-3">
              <button
                type="button"
                onClick={() => {
                  onMobileClose?.()
                  handleTourClick()
                }}
                className="glass-subtle flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full text-xs font-semibold"
              >
                <Compass className="size-3.5" />
                {tourActive ? "Stop Demo Tour" : "Demo Tour"}
              </button>
              <button
                type="button"
                onClick={() => {
                  onMobileClose?.()
                  openUploadModal()
                }}
                className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-primary text-xs font-semibold text-primary-foreground"
              >
                <Upload className="size-3.5" />
                Upload Dataset
              </button>
            </div>
          </aside>
        </div>
      )}

      <Dialog open={confirmTourOpen} onOpenChange={setConfirmTourOpen}>
        <DialogContent className="glass-panel rounded-[24px] p-5 sm:max-w-md">
          <DialogHeader className="gap-2">
            <div className="flex size-10 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
              <Compass className="size-5 text-primary" />
            </div>
            <DialogTitle className="font-display text-lg font-semibold">
              Switch to Demo Data for the tour?
            </DialogTitle>
            <DialogDescription className="text-sm leading-relaxed text-muted-foreground">
              You’re currently viewing your uploaded dataset
              {uploadedMeta ? ` (${uploadedMeta.totalNdrs} cases)` : ""}. Starting
              the Demo Tour will temporarily switch to the built-in Demo Data so
              all walkthrough steps show accurate examples. Your upload stays safe
              and will be restored automatically when you finish or skip.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mx-0 mb-0 mt-2 gap-2 border-0 bg-transparent p-0">
            <button
              type="button"
              onClick={() => setConfirmTourOpen(false)}
              className="glass-pill inline-flex h-9 cursor-pointer items-center justify-center rounded-full px-4 text-xs font-semibold text-foreground transition hover:bg-muted"
            >
              Not now
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmTourOpen(false)
                void startTour()
              }}
              className="inline-flex h-9 cursor-pointer items-center justify-center rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-sm transition hover:opacity-90"
            >
              OK, start tour
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
