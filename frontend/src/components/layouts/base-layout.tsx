import * as React from "react"
import { AppSidebar } from "@/components/app-sidebar"
import { DatasetUploadModal } from "@/components/dataset-upload-modal"
import { DemoTour } from "@/components/demo-tour"
import { SiteHeader } from "@/components/site-header"
import { VoiceRescueModal } from "@/components/voice-rescue-modal"
import { useSidebarConfig } from "@/hooks/use-sidebar-config"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { useOpsStore } from "@/lib/ops-store"

interface BaseLayoutProps {
  children: React.ReactNode
  title?: string
  description?: string
  fullHeight?: boolean
  minimalHeader?: boolean
  headerSlot?: React.ReactNode
  headerAction?: React.ReactNode
}

export function BaseLayout({
  children,
  title,
  description,
  fullHeight = false,
  minimalHeader = false,
  headerSlot,
  headerAction,
}: BaseLayoutProps) {
  const { config } = useSidebarConfig()
  const hydrate = useOpsStore((s) => s.hydrate)

  React.useEffect(() => {
    void hydrate()
  }, [hydrate])

  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": "15.25rem",
          "--sidebar-width-icon": "3.75rem",
          "--header-height": "3.5rem",
        } as React.CSSProperties
      }
      className={config.collapsible === "none" ? "sidebar-none-mode" : ""}
    >
      <AppSidebar collapsible={config.collapsible} side="left" />
      <SidebarInset
        className={
          fullHeight
            ? "h-svh max-h-svh min-w-0 overflow-hidden bg-background"
            : "min-h-svh min-w-0 bg-background"
        }
      >
        <SiteHeader minimal={minimalHeader} centerSlot={headerSlot} />
        {fullHeight ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-3 pb-3 lg:px-4 lg:pb-3">
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[24px] border bg-card">
              {children}
            </div>
          </div>
        ) : (
          <main className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col gap-5 px-4 pt-1 pb-6 lg:px-5">
            {title && (
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h1 className="text-[26px] leading-8 font-semibold tracking-tight">
                    {title}
                  </h1>
                  {description && (
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      {description}
                    </p>
                  )}
                </div>
                {headerAction}
              </div>
            )}
            {children}
          </main>
        )}
      </SidebarInset>

      {/* Global Browser AI Voice Rescue Overlay (+30 Bonus) */}
      <VoiceRescueModal />
      {/* Global Dataset Studio Modal (JSONL / CSV / Excel / PDF Upload) */}
      <DatasetUploadModal />
      {/* Interactive Step-by-Step Spotlight Walkthrough */}
      <DemoTour />
    </SidebarProvider>
  )
}
