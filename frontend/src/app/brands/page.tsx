import * as React from "react"
import { useSearchParams } from "react-router-dom"
import { ShieldCheck, Store } from "lucide-react"
import { BaseLayout } from "@/components/layouts/base-layout"
import { Badge } from "@/components/ui/badge"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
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
          className="border-primary/25 bg-primary/8 text-primary"
        >
          <ShieldCheck className="size-3" data-icon="inline-start" />
          Zero unauthorized discounts / refunds
        </Badge>
      }
    >
      <Card data-tour="brands-table" className="shadow-2xs">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Store className="size-4 text-primary" />
            Pilot Brand Guardrail Matrix
          </CardTitle>
          <CardDescription className="text-xs">
            Changes immediately update AI tone, COD→Prepaid UPI eligibility, and
            supported outreach languages.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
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
                    className={isHighlighted ? "bg-accent/70" : undefined}
                  >
                    <TableCell className="font-semibold">
                      {brand.brand_name}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {brand.active_ndrs}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={
                          brand.rto_rate_pct <= 22
                            ? "border-emerald-500/30 bg-emerald-500/10 font-mono text-[11px] text-emerald-700 dark:text-emerald-300"
                            : "border-amber-500/30 bg-amber-500/10 font-mono text-[11px] text-amber-700 dark:text-amber-300"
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
                                  ? "border-primary/40 bg-primary/12 text-primary"
                                  : "border-border bg-background text-muted-foreground opacity-60 hover:opacity-100"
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
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="shadow-2xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-semibold">
              Deterministic Enforcement
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs leading-relaxed text-muted-foreground">
            When <span className="font-mono">allow_prepaid_switch</span> is off
            (e.g., Plum, Bewakoof), backend guardrails block UPI link requests
            even if the LLM drafts one.
          </CardContent>
        </Card>
        <Card className="shadow-2xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-semibold">
              Promise Blocker
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs leading-relaxed text-muted-foreground">
            No brand allows discounts, fee waivers, or refund commitments over
            chat or voice. Violations are intercepted post-generation.
          </CardContent>
        </Card>
        <Card className="shadow-2xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-semibold">
              Fallback Language Rule
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs leading-relaxed text-muted-foreground">
            If a shopper writes in an unsupported language, the agent responds in
            the brand&apos;s primary language (English or Hinglish) and logs a
            language-fallback audit event.
          </CardContent>
        </Card>
      </div>
    </BaseLayout>
  )
}
