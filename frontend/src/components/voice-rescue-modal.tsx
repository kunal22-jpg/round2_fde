import * as React from "react"
import {
  CheckCircle2,
  Loader2,
  Mic,
  PhoneCall,
  PhoneOff,
  Send,
  ShieldAlert,
  Volume2,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { VoiceBeam, useMicrophone } from "voice-glow"
import { useTheme } from "@/hooks/use-theme"
import { submitVoiceTurn } from "@/lib/api"
import { formatInr, LANGUAGE_LABELS, STATE_META } from "@/lib/format"
import { useOpsStore } from "@/lib/ops-store"
import type { ConversationState } from "@/lib/types"

interface CallLine {
  id: string
  role: "ai" | "customer"
  text: string
  meta?: string
}

const QUICK_PHRASES = [
  "Monday evening works",
  "Give me 10% discount first",
  "STOP bhejna band karo",
]

export function VoiceRescueModal() {
  const voiceTarget = useOpsStore((s) => s.voiceTarget)
  const closeVoiceRescue = useOpsStore((s) => s.closeVoiceRescue)
  const refreshKpis = useOpsStore((s) => s.refreshKpis)
  const { theme } = useTheme()
  const mic = useMicrophone()

  const isDark = React.useMemo(() => {
    if (theme === "dark") return true
    if (theme === "light") return false
    if (typeof window !== "undefined") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches
    }
    return false
  }, [theme])

  const [lines, setLines] = React.useState<CallLine[]>([])
  const [turnIndex, setTurnIndex] = React.useState(0)
  const [busy, setBusy] = React.useState(false)
  const [input, setInput] = React.useState("")
  const [totalCost, setTotalCost] = React.useState(0)
  const [callState, setCallState] =
    React.useState<ConversationState>("AWAITING_INTENT")
  const [tmsAction, setTmsAction] = React.useState<string | null>(null)
  const [guardrailNote, setGuardrailNote] = React.useState<string | null>(null)
  const [completed, setCompleted] = React.useState(false)
  const [speaking, setSpeaking] = React.useState(false)

  const speakPreview = (text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return
    window.speechSynthesis.cancel()
    const utter = new SpeechSynthesisUtterance(text)
    utter.rate = 1.03
    utter.onstart = () => setSpeaking(true)
    utter.onend = () => setSpeaking(false)
    utter.onerror = () => setSpeaking(false)
    window.speechSynthesis.speak(utter)
  }

  React.useEffect(() => {
    if (!voiceTarget) return
    setLines([])
    setTurnIndex(0)
    setTotalCost(0)
    setInput("")
    setTmsAction(null)
    setGuardrailNote(null)
    setCompleted(false)
    setCallState("AWAITING_INTENT")
    setBusy(true)

    void submitVoiceTurn(voiceTarget.awb, "", 0)
      .then((res) => {
        setLines([
          {
            id: `ai-0`,
            role: "ai",
            text: res.agent_text,
            meta: `Bulbul v4 Flash · ${res.tts_ms}ms · ${formatInr(res.cost_inr, 2)}`,
          },
        ])
        setTotalCost(res.cost_inr)
        setTurnIndex(1)
        speakPreview(res.agent_text)
      })
      .finally(() => setBusy(false))

    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel()
      }
    }
  }, [voiceTarget])

  const sendSpoken = async (phrase: string) => {
    const clean = phrase.trim()
    if (!voiceTarget || !clean || busy || completed) return
    setInput("")
    setBusy(true)
    setLines((prev) => [
      ...prev,
      {
        id: `cust-${Date.now()}`,
        role: "customer",
        text: clean,
        meta: "Saaras STT transcript",
      },
    ])
    try {
      const res = await submitVoiceTurn(voiceTarget.awb, clean, turnIndex)
      setLines((prev) => [
        ...prev,
        {
          id: `ai-${Date.now()}`,
          role: "ai",
          text: res.agent_text,
          meta: `Saaras ${res.stt_ms}ms + Bulbul ${res.tts_ms}ms · ${formatInr(res.cost_inr, 2)}`,
        },
      ])
      setTotalCost((c) => +(c + res.cost_inr).toFixed(2))
      setCallState(res.state)
      if (res.tms_action) setTmsAction(res.tms_action)
      if (res.guardrail_note) setGuardrailNote(res.guardrail_note)
      if (res.completed) {
        setCompleted(true)
        void refreshKpis()
      }
      setTurnIndex((t) => t + 1)
      speakPreview(res.agent_text)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={Boolean(voiceTarget)}
      onOpenChange={(open) => {
        if (!open) closeVoiceRescue()
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="flex size-8 items-center justify-center rounded-full bg-primary/12 text-primary">
              <PhoneCall className="size-4" />
            </div>
            <div>
              <DialogTitle className="flex items-center gap-2 text-base">
                <span>AI Voice Rescue</span>
                {voiceTarget && (
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {voiceTarget.awb}
                  </Badge>
                )}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Sarvam Bulbul v4 Flash (TTS) + Saaras (STT) · Browser pilot mode
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {voiceTarget && (
          <div className="flex flex-col gap-3">
            {/* Call Status Banner */}
            <div className="flex items-center justify-between rounded-lg border bg-muted/40 px-3 py-2.5">
              <div className="flex items-center gap-3">
                <div className="flex h-7 items-center gap-0.5">
                  {[0, 1, 2, 3, 4].map((bar) => (
                    <span
                      key={bar}
                      className={`w-1 rounded-full bg-primary transition-all ${
                        speaking || busy ? "voice-bar h-6" : "h-2 opacity-40"
                      }`}
                      style={{ animationDelay: `${bar * 120}ms` }}
                    />
                  ))}
                </div>
                <div className="text-xs">
                  <div className="font-medium">
                    {voiceTarget.customer_alias} · {voiceTarget.brand} (
                    {formatInr(voiceTarget.cod_amount)})
                  </div>
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Volume2 className="size-3" />
                    <span>{LANGUAGE_LABELS[voiceTarget.language]}</span>
                    <span>·</span>
                    <span className="font-mono">
                      Est. {formatInr(totalCost, 2)}
                    </span>
                  </div>
                </div>
              </div>
              <Badge
                variant="outline"
                className={STATE_META[callState].badgeClass}
              >
                {STATE_META[callState].label}
              </Badge>
            </div>

            {/* Guardrail / TMS Feedback */}
            {guardrailNote && (
              <div className="flex items-center gap-2 rounded-md border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-300">
                <ShieldAlert className="size-3.5 shrink-0" />
                <span>{guardrailNote}</span>
              </div>
            )}
            {tmsAction && (
              <div className="flex items-center gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="size-3.5 shrink-0" />
                <span className="font-mono">{tmsAction}</span>
              </div>
            )}

            {/* Live Transcript */}
            <div className="flex max-h-56 min-h-36 flex-col gap-2 overflow-y-auto rounded-lg border bg-card p-3">
              {lines.length === 0 && busy && (
                <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  <span>Synthesizing outbound greeting with Bulbul v4 Flash...</span>
                </div>
              )}
              {lines.map((line) => (
                <div
                  key={line.id}
                  className={`flex flex-col gap-0.5 ${
                    line.role === "customer" ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    className={`max-w-[88%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                      line.role === "ai"
                        ? "bg-muted text-foreground"
                        : "bg-primary text-primary-foreground"
                    }`}
                  >
                    {line.text}
                  </div>
                  {line.meta && (
                    <span className="px-1 font-mono text-[10px] text-muted-foreground">
                      {line.meta}
                    </span>
                  )}
                </div>
              ))}
            </div>

            {/* Simulated Caller Input / Quick Phrases */}
            {!completed ? (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {turnIndex === 1 ? (
                    QUICK_PHRASES.map((phrase) => (
                      <Button
                        key={phrase}
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px]"
                        disabled={busy}
                        onClick={() => void sendSpoken(phrase)}
                      >
                        <Mic className="size-3" data-icon="inline-start" />
                        {phrase}
                      </Button>
                    ))
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px]"
                        disabled={busy}
                        onClick={() => void sendSpoken("Yes, confirmed")}
                      >
                        <Mic className="size-3" data-icon="inline-start" />
                        Yes, confirmed
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-[11px]"
                        disabled={busy}
                        onClick={() => void sendSpoken("Actually Afternoon slot")}
                      >
                        <Mic className="size-3" data-icon="inline-start" />
                        Change to Afternoon
                      </Button>
                    </>
                  )}
                </div>
                <VoiceBeam
                  stream={mic.stream}
                  level={speaking || busy ? 0.65 : 0}
                  active={!completed && (mic.state === "live" || speaking || busy)}
                  theme={isDark ? "dark" : "light"}
                  borderRadius={20}
                  className="w-full"
                >
                  <form
                    className="flex items-center gap-2 rounded-[20px] border bg-background px-3 py-1.5"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void sendSpoken(input)
                    }}
                  >
                    <Input
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      placeholder={
                        mic.state === "live"
                          ? "Listening… or type spoken reply"
                          : "Type simulated spoken reply (Saaras STT)..."
                      }
                      className="h-8 flex-1 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0"
                      disabled={busy}
                    />
                    <Button
                      type="button"
                      variant={mic.state === "live" ? "default" : "ghost"}
                      size="icon-sm"
                      className={`size-8 rounded-full ${
                        mic.state === "live"
                          ? "bg-primary text-primary-foreground"
                          : ""
                      }`}
                      onClick={() =>
                        mic.state === "live" ? mic.stop() : void mic.start()
                      }
                      title={mic.state === "live" ? "Stop mic" : "Start mic"}
                    >
                      <Mic className="size-3.5" />
                    </Button>
                    <Button
                      type="submit"
                      size="icon-sm"
                      className="size-8 rounded-full"
                      disabled={busy || !input.trim()}
                    >
                      {busy ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Send className="size-3.5" />
                      )}
                    </Button>
                  </form>
                </VoiceBeam>
              </div>
            ) : (
              <div className="flex items-center justify-end gap-2 pt-1">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={closeVoiceRescue}
                >
                  <PhoneOff className="size-3.5" data-icon="inline-start" />
                  End Call &amp; Return to Queue
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
