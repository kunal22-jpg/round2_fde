import * as React from "react"
import { useNavigate } from "react-router-dom"
import {
  CheckCircle2,
  Clock,
  CreditCard,
  IndianRupee,
  MapPin,
  PackageX,
  PhoneCall,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Store,
  TrendingDown,
  Zap,
} from "lucide-react"
import { BaseLayout } from "@/components/layouts/base-layout"
import { LanguageDonut } from "@/components/language-donut"
import { RtoTrajectoryCard } from "@/components/rto-trajectory-card"
import { StageBarsCard } from "@/components/stage-bars-card"
import { Badge } from "@/components/ui/badge"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card"
import {
  getBrands,
  getOverviewAnalytics,
  getResolutionMixOverride,
  getRtoCurveOverride,
} from "@/lib/api"
import { formatInr } from "@/lib/format"
import { useOpsStore } from "@/lib/ops-store"
import type { BrandConfig, OverviewAnalytics } from "@/lib/types"

const LANG_HUES = ["#3d7bff", "#c86ff0", "#ffb224", "#34c759"]

// Bright vivid Stage Bars palette matching the exact reference visual
const STAGE_BAR_COLORS = [
  "#8be000", // fresh electric lime
  "#2b8cff", // vibrant blue
  "#b774ff", // bright lavender-violet
  "#ff5ca8", // bright pink
  "#ffc915", // sunny amber-yellow
  "#00d48a", // bright mint emerald
]

const OUTCOME_ICONS = [RefreshCw, MapPin, CreditCard, PackageX, PhoneCall, ShieldAlert]

export default function OverviewPage() {
  const navigate = useNavigate()
  const kpis = useOpsStore((s) => s.kpis)
  const datasetVersion = useOpsStore((s) => s.datasetVersion)
  const freightCostInr = useOpsStore((s) => s.freightCostInr)
  const openUploadModal = useOpsStore((s) => s.openUploadModal)
  const dataSource = useOpsStore((s) => s.dataSource)
  const [data, setData] = React.useState<OverviewAnalytics | null>(null)
  const [brands, setBrands] = React.useState<BrandConfig[]>([])

  React.useEffect(() => {
    void Promise.all([getOverviewAnalytics(), getBrands()]).then(([a, b]) => {
      setData(a)
      setBrands(b)
    })
  }, [datasetVersion, dataSource])

  const rtoOverride = getRtoCurveOverride()
  const resOverride = getResolutionMixOverride()

  // Always derive RTO curve & resolution mix from real DB/uploaded data (zero hardcoded placeholders!)
  const realRtoSeries = React.useMemo(() => {
    if (rtoOverride && rtoOverride.length > 0) return rtoOverride
    if (data?.rto_trend && data.rto_trend.length > 0) {
      return data.rto_trend.map((pt) => ({
        label: pt.week,
        fullLabel: `Date ${pt.week}`,
        current: pt.pilot_rto,
        previous: pt.baseline_rto,
      }))
    }
    return undefined
  }, [rtoOverride, data])

  const activeResolutionMix = React.useMemo(() => {
    const src =
      resOverride && resOverride.length > 0
        ? resOverride
        : data?.resolution_mix ?? []
    return src.map((r, i) => ({
      ...r,
      icon: OUTCOME_ICONS[i % OUTCOME_ICONS.length],
    }))
  }, [resOverride, data])

  const totalDispCount = activeResolutionMix.reduce((s, r) => s + r.count, 0)

  const actualRtoPct = React.useMemo(() => {
    if (!kpis || kpis.total_ndrs === 0) return null
    return +(100 - kpis.rescued_pct).toFixed(1)
  }, [kpis])

  const rtoDeltaPp =
    actualRtoPct !== null ? +(actualRtoPct - 31.0).toFixed(1) : null

  const brandRoi = React.useMemo(() => {
    return [...brands]
      .map((b) => {
        const rescuedEst = Math.round(b.active_ndrs * (1 - b.rto_rate_pct / 100))
        const savedFreight = Math.round(rescuedEst * freightCostInr)
        const aiSpend = +(rescuedEst * 0.21).toFixed(2)
        return {
          ...b,
          rescuedEst,
          savedFreight,
          aiSpend,
          roi: Math.round(savedFreight / Math.max(aiSpend, 1)),
        }
      })
      .sort((a, b) => b.savedFreight - a.savedFreight)
  }, [brands, freightCostInr])

  const totalBrandSaved = brandRoi.reduce((s, b) => s + b.savedFreight, 0)

  return (
    <BaseLayout
      title="Pilot Overview"
      description="4-week Dellivery NDR Rescue performance, freight ROI by brand, and resolution breakdown."
      headerAction={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openUploadModal}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 font-mono text-xs font-semibold text-foreground transition hover:border-primary/40 hover:bg-accent"
            title="Edit freight cost assumption in Dataset Studio"
          >
            ₹{freightCostInr} / RTO
          </button>
          <Badge
            variant="outline"
            className="border-primary/25 bg-accent text-accent-foreground"
          >
            <ShieldCheck className="size-3" data-icon="inline-start" />
            {dataSource === "uploaded" ? "Real Dataset" : "Target: < 24% RTO"}
          </Badge>
        </div>
      }
    >
      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="shadow-2xs">
          <CardHeader className="flex flex-row items-center justify-between pb-1">
            <CardDescription className="text-xs font-medium">
              Pilot RTO Rate
            </CardDescription>
            <TrendingDown className="size-4 text-[#0f766e] dark:text-[#34d399]" />
          </CardHeader>
          <CardContent>
            <div className="flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold">
                {actualRtoPct !== null ? `${actualRtoPct.toFixed(1)}%` : "—"}
              </span>
              {rtoDeltaPp !== null && (
                <span
                  className={`text-xs font-semibold ${
                    rtoDeltaPp <= 0
                      ? "text-[#0f766e] dark:text-[#34d399]"
                      : "text-rose-600 dark:text-rose-400"
                  }`}
                >
                  {rtoDeltaPp > 0 ? `+${rtoDeltaPp}` : rtoDeltaPp} pp vs 31%
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {kpis
                ? `${kpis.total_ndrs - kpis.rescued_count} unresolved of ${kpis.total_ndrs} live NDRs`
                : "Loading live database metrics..."}
            </p>
          </CardContent>
        </Card>

        <Card className="shadow-2xs">
          <CardHeader className="flex flex-row items-center justify-between pb-1">
            <CardDescription className="text-xs font-medium">
              Est. Freight Saved
            </CardDescription>
            <IndianRupee className="size-4 text-primary" />
          </CardHeader>
          <CardContent>
            <div className="font-display text-2xl font-bold">
              {kpis ? formatInr(kpis.rto_savings_inr) : "—"}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              vs{" "}
              <span className="font-mono font-medium text-foreground">
                {kpis ? formatInr(kpis.ai_spend_inr, 2) : "₹0.00"}
              </span>{" "}
              AI spend ({kpis?.rescued_count ?? 0} rescued)
            </p>
          </CardContent>
        </Card>

        <Card className="shadow-2xs">
          <CardHeader className="flex flex-row items-center justify-between pb-1">
            <CardDescription className="text-xs font-medium">
              First-Contact SLA
            </CardDescription>
            <Clock className="size-4 text-[#3d7bff]" />
          </CardHeader>
          <CardContent>
            <div className="flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold">
                {kpis ? `${kpis.contacted_pct.toFixed(1)}%` : "—"}
              </span>
              <span className="text-xs font-semibold text-[#3d7bff]">
                {kpis ? `${kpis.contacted_count}/${kpis.total_ndrs}` : ""}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Target &lt;30m (up from 35% manual calling)
            </p>
          </CardContent>
        </Card>

        <Card className="shadow-2xs">
          <CardHeader className="flex flex-row items-center justify-between pb-1">
            <CardDescription className="text-xs font-medium">
              Blended Unit Cost
            </CardDescription>
            <Zap className="size-4 text-[#d97706] dark:text-[#fbbf24]" />
          </CardHeader>
          <CardContent>
            <div className="flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold">
                {kpis ? formatInr(kpis.avg_cost_inr, 2) : "—"}
              </span>
              <span className="text-xs text-muted-foreground">/ rescue</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Target &lt; ₹10/rescue (finance SLA)
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Analytics Grid */}
      {data && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* 1. BoardUI RevenueChartCard-style RTO Trajectory */}
          <div data-tour="overview-rto" className="min-w-0">
            <RtoTrajectoryCard
              title="Unresolved / RTO Rate (Live Data)"
              data={realRtoSeries}
            />
          </div>

          {/* 2. Stage Bars Card: Freight Saved by D2C Brand */}
          <div data-tour="overview-brands" className="min-w-0">
            <StageBarsCard
              title="Freight Saved by D2C Brand"
              totalLabel={`Freight Saved (${brands.length} Brands)`}
              totalDisplay={formatInr(totalBrandSaved)}
              totalBadge={`₹${freightCostInr} / parcel`}
              subtitle="Two-way RTO freight prevented vs Sarvam AI spend"
              actionLabel="Edit ₹"
              onAction={openUploadModal}
              labelWidthClass="w-20 sm:w-24"
              items={brandRoi.slice(0, 6).map((b, idx) => ({
                id: b.brand_name,
                label: b.brand_name,
                value: b.savedFreight,
                displayValue: formatInr(b.savedFreight),
                meta: `${b.rescuedEst} rescued · ${b.roi}× ROI`,
                barColor: STAGE_BAR_COLORS[idx % STAGE_BAR_COLORS.length],
                icon: idx === 0 ? CheckCircle2 : Store,
                onClick: () =>
                  navigate(`/brands?brand=${encodeURIComponent(b.brand_name)}`),
              }))}
            />
          </div>

          {/* 3. Interactive 3D / Flat Budget-style Language Donut */}
          <Card data-tour="overview-donut" className="shadow-2xs">
            <CardContent>
              <LanguageDonut
                key={datasetVersion}
                title="Customer Language Distribution"
                subtitle="Native Devanagari, Tamil, Roman Hinglish & English coverage"
                tone="Colour"
                depth={24}
                hole={68}
                items={data.language_split.map((item, idx) => ({
                  name: item.language,
                  amount: Math.max(0, item.count),
                  hue: LANG_HUES[idx % LANG_HUES.length],
                }))}
              />
            </CardContent>
          </Card>

          {/* 4. Stage Bars Card: Resolution & Safety Outcomes */}
          <div data-tour="overview-outcomes" className="min-w-0">
            <StageBarsCard
              title="Resolution & Safety Outcomes"
              totalLabel="Total NDR Dispositions"
              totalDisplay={totalDispCount.toLocaleString("en-IN")}
              totalBadge={`${activeResolutionMix.length} outcomes`}
              subtitle="Final TMS outcome, median resolve time & unit cost"
              actionLabel="Queue"
              onAction={() => navigate("/queue")}
              labelWidthClass="w-24 sm:w-28"
              items={activeResolutionMix.map((row, idx) => ({
                id: row.label,
                label: row.label,
                value: row.count,
                displayValue: `${row.count}`,
                meta: `${row.avgMins} med · ${row.cost}`,
                barColor: STAGE_BAR_COLORS[idx % STAGE_BAR_COLORS.length],
                icon: row.icon,
                onClick: () => navigate("/queue"),
              }))}
            />
          </div>
        </div>
      )}
    </BaseLayout>
  )
}
