import * as React from "react"
import { useNavigate } from "react-router-dom"
import {
  BarChart3,
  FlaskConical,
  Home,
  Inbox,
  MapPin,
  Package,
  Search,
  Store,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Kbd } from "@/components/ui/kbd"
import { getBrands, getRadarHotspots, getShipments } from "@/lib/api"
import type { BrandConfig, RadarHotspot, ShipmentRecord } from "@/lib/types"

interface NavItem {
  title: string
  url: string
  icon: LucideIcon
}

const PAGES: NavItem[] = [
  { title: "Home — Command Center", url: "/home", icon: Home },
  { title: "Rescue Queue", url: "/queue", icon: Inbox },
  { title: "Overview Analytics", url: "/overview", icon: BarChart3 },
  { title: "Hub Radar (Live Tracking)", url: "/radar", icon: MapPin },
  { title: "Eval Lab (300-Chat Harness)", url: "/evals", icon: FlaskConical },
  { title: "Brand Rules", url: "/brands", icon: Store },
]

export function CommandSearch({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const navigate = useNavigate()
  const [shipments, setShipments] = React.useState<ShipmentRecord[]>([])
  const [brands, setBrands] = React.useState<BrandConfig[]>([])
  const [hotspots, setHotspots] = React.useState<RadarHotspot[]>([])

  React.useEffect(() => {
    if (!open) return
    void Promise.all([getShipments(), getBrands(), getRadarHotspots()]).then(
      ([s, b, h]) => {
        setShipments(s)
        setBrands(b)
        setHotspots(h)
      }
    )
  }, [open])

  const go = (url: string) => {
    navigate(url)
    onOpenChange(false)
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Quick Jump"
      description="Jump to any tab, AWB, brand, or pincode"
      className="sm:max-w-[560px]"
    >
      <Command>
        <CommandInput placeholder="Search AWB, pincode, brand, or screen..." autoFocus />
        <CommandList className="max-h-[420px]">
          <CommandEmpty>No matches found.</CommandEmpty>
          <CommandGroup heading="Views">
            {PAGES.map((item) => (
              <CommandItem
                key={item.url}
                value={item.title}
                onSelect={() => go(item.url)}
              >
                <item.icon className="size-4" />
                <span>{item.title}</span>
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandGroup heading="Shipments (AWB)">
            {shipments.map((s) => (
              <CommandItem
                key={s.awb}
                value={`${s.awb} ${s.brand} ${s.city} ${s.pincode} ${s.customer_alias}`}
                onSelect={() => go(`/queue?awb=${s.awb}`)}
              >
                <Package className="size-4 text-muted-foreground" />
                <span className="font-mono text-xs font-medium">{s.awb}</span>
                <span className="ml-1.5 text-xs text-muted-foreground">
                  {s.brand} · {s.city} ({s.pincode})
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandGroup heading="Hotspot Pincodes">
            {hotspots
              .filter((h) => h.fake_count > 0)
              .map((h) => (
                <CommandItem
                  key={h.pincode}
                  value={`${h.pincode} ${h.city} ${h.hub_name}`}
                  onSelect={() => go(`/radar?pincode=${h.pincode}`)}
                >
                  <MapPin className="size-4 text-rose-500" />
                  <span className="font-mono text-xs font-medium">{h.pincode}</span>
                  <span className="ml-1.5 text-xs text-muted-foreground">
                    {h.city} · {h.fake_count} fake flags
                  </span>
                </CommandItem>
              ))}
          </CommandGroup>
          <CommandGroup heading="Brands">
            {brands.map((b) => (
              <CommandItem
                key={b.brand_name}
                value={b.brand_name}
                onSelect={() => go(`/brands?brand=${encodeURIComponent(b.brand_name)}`)}
              >
                <Store className="size-4 text-muted-foreground" />
                <span>{b.brand_name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}

export function SearchTrigger({ onClick }: { onClick: () => void }) {
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={onClick}
      className="relative h-9 w-full justify-start rounded-full border-transparent bg-card px-3.5 text-xs font-normal text-muted-foreground shadow-none hover:bg-accent sm:pr-10"
    >
      <Search className="size-3.5" data-icon="inline-start" />
      <span className="truncate">Jump to AWB...</span>
      <Kbd className="absolute top-1/2 right-1.5 hidden -translate-y-1/2 sm:inline-flex">
        ⌘K
      </Kbd>
    </Button>
  )
}
