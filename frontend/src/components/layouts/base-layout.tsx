import * as React from "react"
import { DatasetUploadModal } from "@/components/dataset-upload-modal"
import { DemoTour } from "@/components/demo-tour"
import { FrostedRail } from "@/components/frosted-rail"
import { HomeBackdropLayer } from "@/components/home-backdrops"
import { SiteHeader } from "@/components/site-header"
import { VoiceRescueModal } from "@/components/voice-rescue-modal"
import { useOpsStore } from "@/lib/ops-store"

interface BaseLayoutProps {
  children: React.ReactNode
  title?: string
  description?: string
  fullHeight?: boolean
  fullBleed?: boolean
  backdrop?: React.ReactNode
  minimalHeader?: boolean
  headerSlot?: React.ReactNode
  headerAction?: React.ReactNode
}

export function BaseLayout({
  children,
  title,
  description,
  fullHeight = false,
  fullBleed = false,
  backdrop,
  minimalHeader = false,
  headerSlot,
  headerAction,
}: BaseLayoutProps) {
  const hydrate = useOpsStore((s) => s.hydrate)
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false)

  React.useEffect(() => {
    void hydrate()
  }, [hydrate])

  return (
    <div
      className={`relative min-h-svh w-full overflow-x-clip ${
        fullHeight
          ? "h-svh max-h-svh overflow-hidden"
          : fullBleed
            ? "lg:h-svh lg:max-h-svh lg:overflow-hidden"
            : ""
      }`}
    >
      {/* Persistent interactive 3D Wave Grid under ALL layers — still ripples while UI stays 100% operational */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        {backdrop ?? <HomeBackdropLayer />}
      </div>

      {/* Floating circular icon rail */}
      <FrostedRail
        mobileOpen={mobileMenuOpen}
        onMobileClose={() => setMobileMenuOpen(false)}
      />

      {/* Foreground shell */}
      <div
        className={`relative z-10 flex w-full flex-col ${
          fullHeight ? "h-svh max-h-svh overflow-hidden" : "min-h-svh"
        }`}
      >
        <SiteHeader
          minimal={minimalHeader}
          centerSlot={headerSlot}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        {fullBleed ? (
          <main className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pt-1 pb-3 lg:pl-[92px] lg:pr-4">
            {children}
          </main>
        ) : fullHeight ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-3 pt-1 pb-4 lg:pl-[92px] lg:pr-4">
            <div className="glass-card flex min-h-0 flex-1 flex-col overflow-hidden rounded-[26px]">
              {children}
            </div>
          </div>
        ) : (
          <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-5 px-3 pt-2 pb-8 lg:pl-[96px] lg:pr-5">
            {title && (
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h1 className="font-display text-[26px] leading-8 font-semibold tracking-tight">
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
      </div>

      <VoiceRescueModal />
      <DatasetUploadModal />
      <DemoTour />
    </div>
  )
}
