import * as React from "react"
import {
  BarChart3,
  Compass,
  Database,
  FlaskConical,
  Home,
  Inbox,
  MapPin,
  MessageCircle,
  Store,
  Upload,
} from "lucide-react"
import { Link, useLocation } from "react-router-dom"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { toast } from "@/components/ui/toast"
import { useOpsStore } from "@/lib/ops-store"

const NAV_ITEMS = [
  { title: "Home", url: "/home", icon: Home },
  { title: "Overview", url: "/overview", icon: BarChart3 },
  { title: "Rescue Queue", url: "/queue", icon: Inbox },
  { title: "Customer Chat", url: "/chat", icon: MessageCircle },
  { title: "Live Tracking", url: "/radar", icon: MapPin },
  { title: "Eval Lab", url: "/evals", icon: FlaskConical },
  { title: "Brand Rules", url: "/brands", icon: Store },
]

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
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

  return (
    <>
    <Sidebar variant="floating" {...props} className="p-3 pr-0">
      <div className="flex h-full flex-col rounded-[24px] bg-sidebar px-3 py-5 shadow-none">
        <SidebarHeader className="p-0 pb-5">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                size="lg"
                className="h-auto rounded-2xl px-2 py-1 hover:bg-transparent"
                render={<Link to="/home" />}
              >
                <div className="flex aspect-square size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
                  <svg
                    viewBox="0 0 24 24"
                    width="22"
                    height="22"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M5 7l6 11 5-10" />
                    <circle cx="19.5" cy="4.5" r="1.4" stroke="currentColor" opacity="0.65" />
                  </svg>
                </div>
                <div className="grid flex-1 text-left leading-tight">
                  <span className="truncate font-display text-[20px] font-semibold tracking-tight">
                    Dellivery
                  </span>
                  <span className="truncate text-[11px] font-medium text-muted-foreground">
                    NDR Rescue
                  </span>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>

        <SidebarContent className="gap-1">
          <SidebarGroup className="p-0">
            <SidebarGroupContent>
              <SidebarMenu className="gap-1">
                {NAV_ITEMS.map((item) => {
                  const isActive = location.pathname === item.url
                  const badgeCount =
                    item.url === "/queue"
                      ? kpis?.escalated_count
                      : item.url === "/radar"
                        ? kpis?.fake_attempt_count
                        : undefined
                  return (
                    <SidebarMenuItem key={item.url}>
                      <SidebarMenuButton
                        tooltip={item.title}
                        isActive={isActive}
                        className={`flex h-11 cursor-pointer items-center gap-3 rounded-2xl px-4 text-[15px] font-medium transition ${
                          isActive
                            ? "bg-primary text-primary-foreground shadow-sm hover:bg-primary/95 hover:text-primary-foreground data-[active=true]:bg-primary data-[active=true]:text-primary-foreground"
                            : "hover:bg-accent hover:text-accent-foreground"
                        }`}
                        render={<Link to={item.url} />}
                      >
                        <item.icon className="size-[18px] shrink-0" />
                        <span className="truncate">{item.title}</span>
                        {typeof badgeCount === "number" && badgeCount > 0 && (
                          <span
                            className={`ml-auto inline-flex h-5 min-w-6 shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-semibold leading-none tabular-nums group-data-[collapsible=icon]:hidden ${
                              isActive
                                ? "bg-white/22 text-white"
                                : item.url === "/radar"
                                  ? "bg-[#ffe6ea] text-[#be123c] dark:bg-[#fb7185]/20 dark:text-[#fda4af]"
                                  : "bg-[#fff1e6] text-[#c2410c] dark:bg-[#4f82ff]/20 dark:text-[#93b5ff]"
                            }`}
                          >
                            {badgeCount}
                          </span>
                        )}
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  )
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>

          {/* Demo Tour Toggle + Upload Dataset */}
          <SidebarGroup className="mt-auto p-0 pt-4">
            <SidebarGroupContent className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  if (tourActive) {
                    void stopTour()
                  } else if (dataSource === "uploaded") {
                    setConfirmTourOpen(true)
                  } else {
                    void startTour()
                  }
                }}
                className={`flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border px-3 text-xs font-semibold transition group-data-[collapsible=icon]:px-0 ${
                  tourActive
                    ? "border-primary bg-primary text-primary-foreground shadow-sm"
                    : "border-border bg-card text-foreground hover:border-primary/40 hover:bg-accent hover:text-accent-foreground"
                }`}
                title="Start or stop step-by-step demo walkthrough"
              >
                <Compass className="size-3.5 shrink-0" />
                <span className="truncate group-data-[collapsible=icon]:hidden">
                  {tourActive ? "Stop Demo Tour" : "Demo Tour"}
                </span>
              </button>

              <button
                type="button"
                onClick={openUploadModal}
                className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-primary/40 bg-accent/60 px-3 text-xs font-semibold text-accent-foreground transition hover:border-primary hover:bg-accent group-data-[collapsible=icon]:px-0"
                title="Upload NDR Report or Sample Conversations"
              >
                <Upload className="size-3.5 shrink-0" />
                <span className="truncate group-data-[collapsible=icon]:hidden">
                  Upload Data
                </span>
              </button>

              <div className="rounded-2xl bg-muted/90 p-3 text-xs group-data-[collapsible=icon]:hidden">
                <div className="mb-1.5 flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                    <Database className="size-3.5 text-primary" />
                    {dataSource === "uploaded" ? "Uploaded" : "Demo Data"}
                  </span>
                  {uploadedMeta && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = dataSource === "demo" ? "uploaded" : "demo"
                        void setDataSource(next)
                        toast.add({
                          type: "info",
                          title:
                            next === "uploaded"
                              ? "Viewing Uploaded Dataset"
                              : "Viewing Demo Data",
                        })
                      }}
                      className="cursor-pointer rounded-full bg-card px-2 py-0.5 text-[10px] font-semibold text-primary hover:underline"
                    >
                      {dataSource === "demo" ? "Use upload" : "Use demo"}
                    </button>
                  )}
                </div>
                <p className="truncate text-[11px] text-muted-foreground">
                  {dataSource === "uploaded" && uploadedMeta
                    ? `${uploadedMeta.totalNdrs} cases · ${uploadedMeta.joinedByAwb} joined`
                    : "Built-in pilot dataset active"}
                </p>
              </div>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter className="p-0 pt-3">
          <div className="flex items-center gap-2.5 rounded-2xl bg-muted/60 px-2.5 py-2 group-data-[collapsible=icon]:justify-center">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#fff1e6] text-xs font-semibold text-[#c2410c] dark:bg-[#4f82ff]/22 dark:text-[#93b5ff]">
              FM
            </div>
            <div className="grid flex-1 leading-tight group-data-[collapsible=icon]:hidden">
              <span className="truncate text-xs font-semibold">Fatima · Desk Lead</span>
              <span className="truncate text-[11px] text-muted-foreground">
                Gurugram NDR Desk
              </span>
            </div>
          </div>
        </SidebarFooter>
      </div>
    </Sidebar>

    <Dialog open={confirmTourOpen} onOpenChange={setConfirmTourOpen}>
      <DialogContent className="rounded-[24px] p-5 sm:max-w-md">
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
            className="inline-flex h-9 cursor-pointer items-center justify-center rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            Not now
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirmTourOpen(false)
              void startTour()
            }}
            className="inline-flex h-9 cursor-pointer items-center justify-center rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90"
          >
            OK, start tour
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  )
}
