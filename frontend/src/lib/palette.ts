import { create } from "zustand"

export type PaletteId = "indigo"

export interface PaletteOption {
  id: PaletteId
  name: string
  subtitle: string
  primaryHex: string
  secondaryHex: string
}

export const PALETTE_OPTIONS: PaletteOption[] = [
  {
    id: "indigo",
    name: "Ink Indigo & Mist",
    subtitle: "Refined indigo · periwinkle · cloud",
    primaryHex: "#2D3A61",
    secondaryHex: "#7E8CC2",
  },
]

export function applyPaletteToDom(): void {
  if (typeof document === "undefined") return
  document.documentElement.dataset.palette = "indigo"
}

interface PaletteStore {
  palette: PaletteId
  initPalette: () => void
}

export const usePaletteStore = create<PaletteStore>(() => ({
  palette: "indigo",
  initPalette: () => {
    applyPaletteToDom()
  },
}))

if (typeof document !== "undefined") {
  applyPaletteToDom()
}
