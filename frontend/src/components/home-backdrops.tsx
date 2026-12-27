import * as React from "react"
import { WaveGridBackground } from "@/components/wave-grid-background"
import { useTheme } from "@/hooks/use-theme"

export function HomeBackdropLayer() {
  const { theme } = useTheme()
  const [isDark, setIsDark] = React.useState(true)

  React.useEffect(() => {
    const sync = () => {
      if (theme === "dark") setIsDark(true)
      else if (theme === "light") setIsDark(false)
      else setIsDark(window.matchMedia("(prefers-color-scheme: dark)").matches)
    }
    sync()
    const mq = window.matchMedia("(prefers-color-scheme: dark)")
    mq.addEventListener("change", sync)
    return () => mq.removeEventListener("change", sync)
  }, [theme])

  return (
    <div className="relative h-full w-full overflow-hidden bg-background">
      <WaveGridBackground
        gridSize={72}
        colorBase={isDark ? "#101526" : "#eaeff8"}
        colorHigh={isDark ? "#2d3c6b" : "#98a9d6"}
        waveAmplitude={isDark ? 0.2 : 0.16}
        waveSpeed={5.5}
        waveFrequency={1.3}
        waveWidth={2.0}
        waveMaxHeight={isDark ? 0.22 : 0.18}
        waveJitter={0.08}
        autoAnimate={false}
        vignette={isDark}
      />
      {/* Balanced readability scrim in BOTH Dark and Light modes */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: isDark
            ? "rgb(10 13 23 / 38%)"
            : "rgb(245 247 252 / 56%)",
        }}
      />
    </div>
  )
}
