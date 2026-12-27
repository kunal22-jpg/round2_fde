import * as React from "react"
import { motion } from "framer-motion"
import { useSearchParams } from "react-router-dom"
import {
  Activity,
  Flame,
  ShieldCheck,
  Store,
  TrendingDown,
  Zap,
} from "lucide-react"
import { BaseLayout } from "@/components/layouts/base-layout"
import StatsCounter from "@/components/stats-counter"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { toast } from "@/components/ui/toast"
import { getBrands, updateBrand } from "@/lib/api"
import { useOpsStore } from "@/lib/ops-store"
import { formatInr, LANGUAGE_SHORT } from "@/lib/format"
import type { BrandConfig, LanguageCode } from "@/lib/types"

const ALL_LANGS: LanguageCode[] = ["en", "hinglish", "hi", "ta"]

export default function BrandsPage() {
  const [searchParams] = useSearchParams()
  const highlighted = searchParams.get("brand")
  const datasetVersion = useOpsStore((s) => s.datasetVersion)
  const [brands, setBrands] = React.useState<BrandConfig[]>([])
  const [savingBrand, setSavingBrand] = React.useState<string | null>(null)

  React.useEffect(() => {
    void getBrands().then(setBrands)
  }, [datasetVersion])

  const totalActiveNdrs = React.useMemo(
    () => brands.reduce((s, b) => s + b.active_ndrs, 0),
    [brands]
  )
  const avgRto = React.useMemo(() => {
    if (brands.length === 0) return 0
    return +(
      brands.reduce((s, b) => s + b.rto_rate_pct, 0) / brands.length
    ).toFixed(1)
  }, [brands])
  const upiEnabled = React.useMemo(
    () => brands.filter((b) => b.allow_prepaid_switch).length,
    [brands]
  )

  const applyPatch = async (
    brandName: string,
    patch: Partial<
      Pick<BrandConfig, "tone" | "allow_prepaid_switch" | "supported_languages">
    >
  ) => {
    setSavingBrand(brandName)
    try {
      const updated = await updateBrand(brandName, patch)
      setBrands((prev) =>
        prev.map((b) => (b.brand_name === brandName ? updated : b))
      )
      toast.add({
        type: "success",
        title: `${brandName} policy updated`,
        description: "Guardrails & prompt config synced immediately.",
      })
    } finally {
      setSavingBrand(null)
    }
  }

  const toggleLanguage = (brand: BrandConfig, lang: LanguageCode) => {
    const exists = brand.supported_languages.includes(lang)
    if (exists && brand.supported_languages.length === 1) {
      toast.add({
        type: "warning",
        title: "At least one language required",
        description: `${brand.brand_name} must keep at least 1 active language.`,
      })
      return
    }
    const next = exists
      ? brand.supported_languages.filter((l) => l !== lang)
      : [...brand.supported_languages, lang]
    void applyPatch(brand.brand_name, { supported_languages: next })
  }

  return (
    <BaseLayout
      title="Brand Rules (G2)"
      description="Database-backed D2C brand policies enforced deterministically before every AI reply and TMS write-back."
      headerAction={
        <Badge
          variant="outline"
          className="rounded-full border-[#ff7a2f]/40 bg-[#ff7a2f]/14 px-3 py-1 text-[#c2410c] dark:text-[#ffb47a]"
        >
          <ShieldCheck className="size-3" data-icon="inline-start" />
          Zero unauthorized discounts / refunds
        </Badge>
      }
    >
      {/* Flame & Finance-Bento Summary KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="cursor-target glow-card-flame rounded-[24px] p-5"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-white/85">
            <span>Pilot Brands</span>
            <Flame className="size-4 text-[#ffe0bd]" />
          </div>
          <div className="mt-3 font-mono text-[38px] leading-none font-bold">
            <StatsCounter value={brands.length} />
          </div>
          <div className="mt-1.5 text-[11px] opacity-75">
            Live policy profiles active
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.05 }}
          className="cursor-target glow-card-cobalt rounded-[24px] p-5"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-white/85">
            <span>Active NDRs</span>
            <Activity className="size-4 text-[#cfe0ff]" />
          </div>
          <div className="mt-3 font-mono text-[38px] leading-none font-bold">
            <StatsCounter value={totalActiveNdrs} />
          </div>
          <div className="mt-1.5 text-[11px] opacity-75">
            Protected by brand guardrails
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.1 }}
          className="cursor-target glow-card-rose rounded-[24px] p-5"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-white/85">
            <span>Avg Brand RTO</span>
            <TrendingDown className="size-4 text-[#ffc2da]" />
          </div>
          <div className="mt-3 font-mono text-[38px] leading-none font-bold">
            <StatsCounter value={avgRto} decimals={1} suffix="%" />
          </div>
          <div className="mt-1.5 text-[11px] opacity-75">
            vs 31.0% manual desk baseline
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.15 }}
          className="cursor-target glow-card-lime rounded-[24px] p-5"
        >
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider opacity-70">
            <span>UPI Switch ON</span>
            <Zap className="size-4 opacity-80" />
          </div>
          <div className="mt-3 flex items-baseline gap-2 font-mono text-[38px] leading-none font-bold">
            <StatsCounter value={upiEnabled} />
            <span className="text-sm font-semibold opacity-70">
              / {brands.length}
            </span>
          </div>
          <div className="mt-1.5 text-[11px] font-medium opacity-75">
            Eligible for COD → Prepaid
          </div>
        </motion.div>
      </div>

      {/* Main Luminous Brand Policy Matrix */}
      <motion.section
        data-tour="brands-table"
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, delay: 0.12 }}
        className="glass-card overflow-hidden rounded-[26px] border-[#ff9c60]/25"
      >
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-5 py-4"
          style={{
            background:
              "linear-gradient(90deg, rgba(255,122,47,0.16) 0%, rgba(92,124,255,0.10) 55%, transparent 100%)",
          }}
        >
          <div>
            <h2 className="flex items-center gap-2 font-display text-[16px] font-semibold text-foreground">
              <Store className="size-4 text-[#ff7a2f]" />
              Pilot Brand Guardrail Matrix
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Changes immediately update AI tone, COD→Prepaid UPI eligibility, and
              supported outreach languages.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto p-2 sm:p-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Brand</TableHead>
                <TableHead>Active NDRs</TableHead>
                <TableHead>RTO Rate</TableHead>
                <TableHead>Avg Order</TableHead>
                <TableHead>AI Tone</TableHead>
                <TableHead>Allow UPI Switch</TableHead>
                <TableHead>Supported Languages</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {brands.map((brand) => {
                const isBusy = savingBrand === brand.brand_name
                const isHighlighted = highlighted === brand.brand_name
                return (
                  <TableRow
                    key={brand.brand_name}
                    className={
                      isHighlighted
                        ? "bg-[#ff7a2f]/14 ring-1 ring-[#ff7a2f]/40"
                        : "transition hover:bg-foreground/[0.03]"
                    }
                  >
                    <TableCell className="font-semibold text-foreground">
                      <span className="inline-flex items-center gap-2">
                        <span className="size-2.5 rounded-full bg-gradient-to-br from-[#ff7a2f] to-[#ff4d8d]" />
                        {brand.brand_name}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono text-xs font-medium">
                      {brand.active_ndrs}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={
                          brand.rto_rate_pct <= 22
                            ? "border-emerald-500/35 bg-emerald-500/14 font-mono text-[11px] text-emerald-700 dark:text-emerald-300"
                            : "border-[#ff7a2f]/40 bg-[#ff7a2f]/14 font-mono text-[11px] text-[#c2410c] dark:text-[#ffb47a]"
                        }
                      >
                        {brand.rto_rate_pct}%
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {formatInr(brand.avg_order_value)}
                    </TableCell>
                    <TableCell>
                      <Select
                        value={brand.tone}
                        disabled={isBusy}
                        onValueChange={(v) => {
                          if (!v) return
                          void applyPatch(brand.brand_name, {
                            tone: v as BrandConfig["tone"],
                          })
                        }}
                      >
                        <SelectTrigger className="h-8 w-32 text-xs capitalize">
                          <SelectValue>
                            {brand.tone.charAt(0).toUpperCase() +
                              brand.tone.slice(1)}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="warm">Warm</SelectItem>
                          <SelectItem value="concise">Concise</SelectItem>
                          <SelectItem value="formal">Formal</SelectItem>
                          <SelectItem value="playful">Playful</SelectItem>
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Switch
                          checked={brand.allow_prepaid_switch}
                          disabled={isBusy}
                          onCheckedChange={(checked) =>
                            void applyPatch(brand.brand_name, {
                              allow_prepaid_switch: Boolean(checked),
                            })
                          }
                        />
                        <span className="text-xs text-muted-foreground">
                          {brand.allow_prepaid_switch ? "Enabled" : "Blocked"}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {ALL_LANGS.map((lang) => {
                          const on = brand.supported_languages.includes(lang)
                          return (
                            <button
                              key={lang}
                              type="button"
                              disabled={isBusy}
                              onClick={() => toggleLanguage(brand, lang)}
                              className={`cursor-pointer rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                                on
                                  ? "border-[#ff7a2f]/45 bg-gradient-to-r from-[#ff7a2f]/22 to-[#ff4d8d]/18 text-[#c2410c] dark:text-[#ffd2ae]"
                                  : "border-border bg-background/40 text-muted-foreground opacity-60 hover:opacity-100"
                              }`}
                            >
                              {LANGUAGE_SHORT[lang]}
                            </button>
                          )
                        })}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      </motion.section>

      {/* Bottom 3 Luminous Policy Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="cursor-target glow-card-flame rounded-[22px] p-4">
          <div className="text-xs font-semibold">Deterministic Enforcement</div>
          <p className="mt-1.5 text-xs leading-relaxed opacity-80">
            When <span className="font-mono">allow_prepaid_switch</span> is off
            (e.g., Plum, Bewakoof), backend guardrails block UPI link requests
            even if the LLM drafts one.
          </p>
        </div>

        <div className="cursor-target glow-card-cobalt rounded-[22px] p-4">
          <div className="text-xs font-semibold">Promise Blocker</div>
          <p className="mt-1.5 text-xs leading-relaxed opacity-80">
            No brand allows discounts, fee waivers, or refund commitments over
            chat or voice. Violations are intercepted post-generation.
          </p>
        </div>

        <div className="cursor-target glow-card-emerald rounded-[22px] p-4">
          <div className="text-xs font-semibold">Instant Runtime Sync</div>
          <p className="mt-1.5 text-xs leading-relaxed opacity-80">
            Updates persist directly to the database and take effect on the very
            next customer chat, voice rescue call, or eval harness turn.
          </p>
        </div>
      </div>
    </BaseLayout>
  )
}
