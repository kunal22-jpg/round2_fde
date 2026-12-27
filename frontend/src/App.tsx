import { useEffect } from "react"
import { createBrowserRouter, RouterProvider } from "react-router-dom"
import { ThemeProvider } from "@/components/theme-provider"
import TargetCursor from "@/components/target-cursor"
import { SidebarConfigProvider } from "@/contexts/sidebar-context"
import { Toaster } from "@/components/ui/toast"
import { RootFallback, RootLayout } from "@/components/router/root-layout"
import { routes } from "@/config/routes"
import { usePaletteStore } from "@/lib/palette"

const basename = import.meta.env.VITE_BASENAME || ""

const router = createBrowserRouter(
  [
    {
      element: <RootLayout />,
      HydrateFallback: RootFallback,
      children: routes,
    },
  ],
  { basename }
)

function App() {
  const initPalette = usePaletteStore((s) => s.initPalette)

  useEffect(() => {
    initPalette()
  }, [initPalette])

  return (
    <div className="font-sans antialiased">
      <ThemeProvider defaultTheme="light" storageKey="dellivery-ops-theme-v4">
        <SidebarConfigProvider>
          <Toaster>
            <RouterProvider router={router} />
          </Toaster>
          <TargetCursor
            targetSelector="button, a, [role='button'], .cursor-target"
            spinDuration={2}
            hoverDuration={0.2}
            size={36}
            cornerSize={12}
            thickness={3}
            padding={6}
            dotSize={4}
            cursorColor="#ffffff"
            cursorColorOnTarget="#ffffff"
            blendMode="difference"
            parallaxOn
            matchRadius
            showLabel
            clickEffect
            hideDefaultCursor
          />
        </SidebarConfigProvider>
      </ThemeProvider>
    </div>
  )
}

export default App
