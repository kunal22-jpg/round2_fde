import * as React from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { ArrowLeft, ArrowRight, Check, Sparkles, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/toast"
import { useOpsStore } from "@/lib/ops-store"

interface TourStepDef {
  id: string
  route: string
  screen: string
  selector: string
  title: string
  body: string
  queueView?: "board" | "inbox"
  preferredSide?: "right" | "left" | "top" | "bottom"
  insidePosition?: "left-center"
}

const TOUR_STEPS: TourStepDef[] = [
  {
    id: "home-hero",
    route: "/home",
    screen: "Home",
    selector: '[data-tour="home-hero"]',
    title: "Live Freight ROI Hero",
    body: "Shows total two-way RTO freight prevented today alongside live parcel rescue progress and a direct shortcut to urgent escalations.",
    preferredSide: "bottom",
  },
  {
    id: "home-toolbar",
    route: "/home",
    screen: "Home",
    selector: '[data-tour="home-toolbar"]',
    title: "Customizable Control Board",
    body: "Drag any widget by its title, resize from the corner, or add extra tiles like the Live Tracking map and Top Brands. Save layout persists in your browser.",
    preferredSide: "bottom",
  },
  {
    id: "home-guard",
    route: "/home",
    screen: "Home",
    selector: '[data-tour="home-guard"]',
    title: "AI Desk Guard",
    body: "Tracks deterministic safety protections in real time — unauthorized discounts blocked, invalid 5-digit pincodes caught, STOP locks, and zero double-bookings.",
    preferredSide: "left",
  },
  {
    id: "home-table",
    route: "/home",
    screen: "Home",
    selector: '[data-tour="home-table"]',
    title: "Recent NDR Rescues",
    body: "Filter recent shipments across All, Escalated, Rescued, or Flagged. Click any row to jump directly into its full multilingual conversation.",
    preferredSide: "top",
  },
  {
    id: "overview-rto",
    route: "/overview",
    screen: "Overview",
    selector: '[data-tour="overview-rto"]',
    title: "RTO Rate Reduction Curve",
    body: "Compares AI Pilot RTO % against the 31% manual desk baseline. Hover across weeks to inspect the exact percentage-point drop dynamically.",
    preferredSide: "right",
  },
  {
    id: "overview-brands",
    route: "/overview",
    screen: "Overview",
    selector: '[data-tour="overview-brands"]',
    title: "Freight Saved by D2C Brand",
    body: "Ranks brands by freight saved using your editable ₹/RTO cost assumption (never hardcoded). Hover any bar for rescued count and ROI multiple.",
    preferredSide: "left",
  },
  {
    id: "overview-donut",
    route: "/overview",
    screen: "Overview",
    selector: '[data-tour="overview-donut"]',
    title: "3D / Flat Language Donut",
    body: "Shows real customer language split across Hinglish, English, Hindi (Devanagari), and Tamil. Click slices to lift them or toggle smoothly between 3D and Flat.",
    preferredSide: "right",
  },
  {
    id: "overview-outcomes",
    route: "/overview",
    screen: "Overview",
    selector: '[data-tour="overview-outcomes"]',
    title: "Resolution & Safety Outcomes",
    body: "Breaks down where every NDR ends — Re-attempt, Address Fix, Prepaid UPI, Clean RTO, Voice Rescue, or STOP/Guard — with median time and unit cost.",
    preferredSide: "left",
  },
  {
    id: "queue-controls",
    route: "/queue",
    screen: "Rescue Queue",
    selector: '[data-tour="queue-controls"]',
    title: "Board / Inbox Switch & Filter",
    body: "AI handles most conversations automatically, so ops monitors via Kanban. Switch to Inbox anytime or narrow cases using the single Filter dropdown.",
    preferredSide: "bottom",
  },
  {
    id: "queue-board",
    route: "/queue",
    screen: "Rescue Queue",
    selector: '[data-tour="queue-board"]',
    title: "5-Stage Drag & Drop Board",
    body: "Shipments move across Awaiting Reply, Confirming, Escalated, Rescued, and Closed/STOP. Drag cards between stages or click one for its slide-over chat.",
    queueView: "board",
    preferredSide: "top",
  },
  {
    id: "queue-chat",
    route: "/queue",
    screen: "Rescue Queue",
    selector: '[data-tour="queue-chat"]',
    title: "Multilingual Chat & VoiceBeam",
    body: "Full-viewport inbox with clean pastel avatars, guardrail chips, instant Take Over / Resume AI, and the sound-reactive Listen mic beam powered by voice-glow.",
    queueView: "inbox",
    preferredSide: "left",
  },
  {
    id: "radar-map",
    route: "/radar",
    screen: "Live Tracking",
    selector: '[data-tour="radar-map"]',
    title: "Live Tracking Hub Radar",
    body: "Spots fake courier attempts from both chat complaints and NDR remarks. Hover pins or bottom place cards, then click Inspect to open flagged shipments.",
    preferredSide: "bottom",
    insidePosition: "left-center",
  },
  {
    id: "evals-chart",
    route: "/evals",
    screen: "Eval Lab",
    selector: '[data-tour="evals-chart"]',
    title: "300-Chat Accuracy Harness",
    body: "Measures outcome accuracy across all 8 gold action classes alongside transparent failed test-case diffs. Unlabeled uploads honestly show predicted mix.",
    preferredSide: "top",
  },
  {
    id: "brands-table",
    route: "/brands",
    screen: "Brand Rules",
    selector: '[data-tour="brands-table"]',
    title: "Brand Guardrails & Real Uploads",
    body: "Control each brand's AI tone, UPI switch permission, and supported languages. Ready to test real files? Click Upload Data in the sidebar anytime.",
    preferredSide: "top",
  },
]

interface Rect {
  top: number
  left: number
  width: number
  height: number
}

export function DemoTour() {
  const navigate = useNavigate()
  const location = useLocation()
  const active = useOpsStore((s) => s.tourActive)
  const stepIndex = useOpsStore((s) => s.tourStep)
  const setTourStep = useOpsStore((s) => s.setTourStep)
  const stopTour = useOpsStore((s) => s.stopTour)
  const setTourQueueView = useOpsStore((s) => s.setTourQueueView)
  const tourRestoreUploaded = useOpsStore((s) => s.tourRestoreUploaded)

  const [rect, setRect] = React.useState<Rect | null>(null)
  const popoverRef = React.useRef<HTMLDivElement | null>(null)
  const [cardH, setCardH] = React.useState(236)
  const step = TOUR_STEPS[stepIndex]

  React.useLayoutEffect(() => {
    if (!active || !popoverRef.current) return
    const measured = popoverRef.current.getBoundingClientRect().height
    if (measured > 0 && Math.abs(measured - cardH) > 2) {
      setCardH(measured)
    }
  }, [active, stepIndex, rect, cardH])

  const finish = React.useCallback(async () => {
    const restoring = tourRestoreUploaded
    await stopTour()
    toast.add({
      type: "success",
      title: "Walkthrough complete",
      description: restoring
        ? "Restored your uploaded dataset cleanly."
        : "Explore freely or click Upload Data to test your own files.",
    })
  }, [stopTour, tourRestoreUploaded])

  const goNext = React.useCallback(() => {
    if (stepIndex >= TOUR_STEPS.length - 1) {
      void finish()
    } else {
      setTourStep(stepIndex + 1)
    }
  }, [stepIndex, finish, setTourStep])

  const goPrev = React.useCallback(() => {
    if (stepIndex > 0) setTourStep(stepIndex - 1)
  }, [stepIndex, setTourStep])

  // Navigate to step's route & queue view automatically
  React.useEffect(() => {
    if (!active || !step) return
    if (step.queueView) setTourQueueView(step.queueView)
    if (location.pathname !== step.route) {
      navigate(step.route)
    }
  }, [active, step, location.pathname, navigate, setTourQueueView])

  // Measure target spotlight rect reliably (handles lazy routes & window resize)
  React.useEffect(() => {
    if (!active || !step) {
      setRect(null)
      return
    }

    let cancelled = false
    let pollTimer: number | undefined

    const measure = (shouldScroll = false) => {
      const el = document.querySelector(step.selector) as HTMLElement | null
      if (!el) return false
      if (shouldScroll) {
        el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" })
      }
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) return false
      setRect({
        top: r.top,
        left: r.left,
        width: r.width,
        height: r.height,
      })
      return true
    }

    // Poll briefly while lazy route chunk mounts
    let attempts = 0
    const tryMeasure = () => {
      if (cancelled) return
      const found = measure(attempts === 0)
      if (!found && attempts < 24) {
        attempts++
        pollTimer = window.setTimeout(tryMeasure, 90)
      } else if (found) {
        // Re-measure after smooth scroll settles
        pollTimer = window.setTimeout(() => !cancelled && measure(false), 320)
      }
    }
    tryMeasure()

    const onChange = () => measure(false)
    window.addEventListener("resize", onChange)
    window.addEventListener("scroll", onChange, true)

    return () => {
      cancelled = true
      window.clearTimeout(pollTimer)
      window.removeEventListener("resize", onChange)
      window.removeEventListener("scroll", onChange, true)
    }
  }, [active, step, location.pathname])

  // Keyboard shortcuts: Enter / ArrowRight next, ArrowLeft back, Esc skip
  React.useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        void finish()
      } else if (e.key === "ArrowRight" || e.key === "Enter") {
        e.preventDefault()
        goNext()
      } else if (e.key === "ArrowLeft") {
        e.preventDefault()
        goPrev()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [active, finish, goNext, goPrev])

  if (!active || !step) return null

  const pad = 6
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280
  const vh = typeof window !== "undefined" ? window.innerHeight : 720
  const cardW = Math.min(340, vw - 32)
  const cardEstH = cardH

  // Smart viewport-clamped popover placement around spotlight
  let cardTop = Math.max(64, Math.min(vh - cardEstH - 16, vh / 2 - cardEstH / 2))
  let cardLeft = Math.max(16, vw / 2 - cardW / 2)

  if (rect) {
    const spotTop = Math.max(0, rect.top - pad)
    const spotLeft = Math.max(0, rect.left - pad)
    const spotRight = Math.min(vw, rect.left + rect.width + pad)
    const spotBottom = Math.min(vh, rect.top + rect.height + pad)
    const gap = 16

    const fitsRight = vw - spotRight >= cardW + gap
    const fitsLeft = spotLeft >= cardW + gap
    const fitsBottom = vh - spotBottom >= cardEstH + gap
    const fitsTop = spotTop >= cardEstH + gap

    if (step.insidePosition === "left-center") {
      // Float inside the open left area of full-stage overlays (clears top filter bar & bottom carousel)
      const safeTop = rect.top + (vw < 768 ? 116 : 84)
      const safeBottom = rect.top + rect.height - 172
      const centeredTop =
        safeBottom - safeTop >= cardEstH
          ? safeTop + (safeBottom - safeTop - cardEstH) / 2
          : safeTop
      cardLeft = vw < 640 ? vw / 2 - cardW / 2 : rect.left + 20
      cardTop = centeredTop
    } else {
      const side = step.preferredSide || "bottom"
      if (side === "right" && fitsRight) {
        cardLeft = spotRight + gap
        cardTop = spotTop
      } else if (side === "left" && fitsLeft) {
        cardLeft = spotLeft - cardW - gap
        cardTop = spotTop
      } else if (side === "top" && fitsTop) {
        cardTop = spotTop - cardEstH - gap
        cardLeft = spotLeft + rect.width / 2 - cardW / 2
      } else if (fitsBottom) {
        cardTop = spotBottom + gap
        cardLeft = spotLeft + rect.width / 2 - cardW / 2
      } else if (fitsTop) {
        cardTop = spotTop - cardEstH - gap
        cardLeft = spotLeft + rect.width / 2 - cardW / 2
      } else if (fitsRight) {
        cardLeft = spotRight + gap
        cardTop = spotTop
      } else if (fitsLeft) {
        cardLeft = spotLeft - cardW - gap
        cardTop = spotTop
      } else {
        cardTop = Math.max(64, vh - cardEstH - 24)
        cardLeft = vw / 2 - cardW / 2
      }
    }
  }

  // Always keep popover strictly inside the visible viewport
  cardLeft = Math.max(16, Math.min(vw - cardW - 16, cardLeft))
  cardTop = Math.max(64, Math.min(vh - cardEstH - 16, cardTop))

  const isLast = stepIndex === TOUR_STEPS.length - 1

  return (
    <div
      className="pointer-events-none fixed inset-0 z-[2000]"
      role="dialog"
      aria-modal="true"
      aria-label={`Demo walkthrough step ${stepIndex + 1} of ${TOUR_STEPS.length}`}
    >
      {/* Click-shield dimmed backdrop when spotlight hasn't resolved yet */}
      {!rect && (
        <div className="pointer-events-auto fixed inset-0 bg-[#090b10]/60 transition-opacity duration-300" />
      )}

      {/* Spotlight Cutout Ring (shadow punches out everything outside target!) */}
      {rect && (
        <>
          <div
            className="pointer-events-none fixed rounded-[20px] ring-2 ring-primary transition-all duration-300 ease-out"
            style={{
              top: Math.max(0, rect.top - pad),
              left: Math.max(0, rect.left - pad),
              width: Math.min(vw, rect.width + pad * 2),
              height: Math.min(vh, rect.height + pad * 2),
              boxShadow:
                "0 0 0 9999px rgba(9, 11, 16, 0.62), 0 0 28px rgba(249, 115, 22, 0.35)",
            }}
          />
          {/* Subtle click interceptor around backdrop */}
          <div
            className="pointer-events-auto fixed inset-0"
            onClick={(e) => e.stopPropagation()}
            aria-hidden="true"
            style={{ background: "transparent" }}
          />
        </>
      )}

      {/* Global Top-Right Skip Walkthrough Button */}
      <button
        type="button"
        onClick={() => void finish()}
        className="pointer-events-auto fixed top-4 right-4 z-[2030] inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-card px-4 text-xs font-semibold text-foreground shadow-xl ring-1 ring-border transition hover:bg-accent hover:text-accent-foreground"
      >
        <X className="size-3.5" />
        <span>Skip Walkthrough</span>
      </button>

      {/* Pop-up Feature Explanation Box */}
      <div
        ref={popoverRef}
        className="pointer-events-auto fixed z-[2020] flex flex-col gap-3 rounded-[22px] border border-border bg-card p-4 shadow-2xl transition-all duration-300 ease-out"
        style={{
          top: cardTop,
          left: cardLeft,
          width: cardW,
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-0.5 text-[10px] font-semibold text-accent-foreground">
              <Sparkles className="size-2.5" />
              {step.screen}
            </span>
          </div>
          <span className="font-mono text-[11px] font-semibold text-muted-foreground tabular-nums">
            {stepIndex + 1} / {TOUR_STEPS.length}
          </span>
        </div>

        <div>
          <h3 className="font-display text-base font-semibold leading-tight text-foreground">
            {step.title}
          </h3>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {step.body}
          </p>
        </div>

        {/* Mini progress strip */}
        <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-all duration-300"
            style={{ width: `${((stepIndex + 1) / TOUR_STEPS.length) * 100}%` }}
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={stepIndex === 0}
            onClick={goPrev}
            className="h-8 gap-1 rounded-full px-3 text-xs"
          >
            <ArrowLeft className="size-3.5" />
            Back
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={goNext}
            className="h-8 gap-1 rounded-full px-4 text-xs font-semibold"
          >
            {isLast ? (
              <>
                <Check className="size-3.5" />
                Finish
              </>
            ) : (
              <>
                Continue
                <ArrowRight className="size-3.5" />
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  )
}
