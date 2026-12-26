import * as React from "react"
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Headphones,
  Loader2,
  Mic,
  PhoneCall,
  PhoneOff,
  Send,
  ShieldAlert,
  UserCheck,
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
import { sendOpsMessage, submitVoiceTurn, toggleTakeover } from "@/lib/api"
import { formatInr, LANGUAGE_LABELS, STATE_META } from "@/lib/format"
import { useOpsStore } from "@/lib/ops-store"
import type { ConversationState } from "@/lib/types"

interface CallLine {
  id: string
  role: "ai" | "customer" | "ops"
  text: string
  meta?: string
}

const QUICK_CUSTOMER_PHRASES = [
  "Monday evening works",
  "Give me 10% discount first",
  "No I don't want it",
  "You idiots are useless, connect me to a human",
  "STOP bhejna band karo",
]

const CRITICAL_ABUSE_RE =
  /\b(idiot|idiots|stupid|bastard|bullshit|scam|fraud|useless|bakwas|bewakoof|chutiya|gali|worst company|pagal)\b|(पागल|बकवास|முட்டாள்)/i
const REFUSAL_RE =
  /\b(no|don'?t want|not interested|nahi chahiye|cancel|refuse|mat bhejo|wapas le)\b|(नहीं\s*चाहिए|रद्द|வேண்டாம்)/i
const HUMAN_REQ_RE =
  /\b(human|real person|agent|manager|asli insan|insan se baat)\b|(इंसान\s*से|மனிதரிடம்)/i

export function VoiceRescueModal() {
  const voiceTarget = useOpsStore((s) => s.voiceTarget)
  const closeVoiceRescue = useOpsStore((s) => s.closeVoiceRescue)
  const refreshKpis = useOpsStore((s) => s.refreshKpis)
  const bumpVersion = useOpsStore((s) => s.bumpVersion)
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

  const audioRef = React.useRef<HTMLAudioElement | null>(null)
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
  const [handsFree, setHandsFree] = React.useState(false)
  const [opsTakenOver, setOpsTakenOver] = React.useState(false)
  const [refusalCount, setRefusalCount] = React.useState(0)
  const [escalationAlert, setEscalationAlert] = React.useState<string | null>(null)
  const [audioSourceLabel, setAudioSourceLabel] = React.useState<string>("Sarvam Bulbul v4 Flash")
  const recRef = React.useRef<{ stop: () => void } | null>(null)
  const handsFreeRef = React.useRef(false)
  const completedRef = React.useRef(false)
  const sendLineRef = React.useRef<(phrase: string) => Promise<void>>(async () => {})

  React.useEffect(() => {
    handsFreeRef.current = handsFree
  }, [handsFree])
  React.useEffect(() => {
    completedRef.current = completed
  }, [completed])

  const stopRecognition = () => {
    if (recRef.current) {
      try {
        recRef.current.stop()
      } catch {
        // ignore
      }
      recRef.current = null
    }
  }

  const startHandsFreeListen = React.useCallback(() => {
    if (typeof window === "undefined") return
    const W = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string
        interimResults: boolean
        continuous: boolean
        onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null
        onerror: (() => void) | null
        onend: (() => void) | null
        start: () => void
        stop: () => void
      }
      webkitSpeechRecognition?: new () => {
        lang: string
        interimResults: boolean
        continuous: boolean
        onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null
        onerror: (() => void) | null
        onend: (() => void) | null
        start: () => void
        stop: () => void
      }
    }
    const SR = W.SpeechRecognition || W.webkitSpeechRecognition
    if (!SR) return
    stopRecognition()
    const rec = new SR()
    rec.lang = voiceTarget?.language === "ta" ? "ta-IN" : voiceTarget?.language === "hi" ? "hi-IN" : "en-IN"
    rec.interimResults = false
    rec.continuous = false
    rec.onresult = (e) => {
      const idx = e.results.length - 1
      const spoken = e.results[idx]?.[0]?.transcript?.trim() || ""
      if (spoken) {
        // Automatic barge-in: cut AI audio the instant user finishes speaking a phrase
        stopAudio()
        void sendLineRef.current(spoken)
      }
    }
    rec.onerror = () => {
      recRef.current = null
    }
    rec.onend = () => {
      recRef.current = null
      // Continuous phone-call feel: restart listening automatically when Live Mic is ON
      if (handsFreeRef.current && !completedRef.current) {
        setTimeout(() => {
          if (handsFreeRef.current && !completedRef.current && !recRef.current) {
            startHandsFreeListen()
          }
        }, 250)
      }
    }
    recRef.current = rec
    try {
      rec.start()
    } catch {
      recRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceTarget?.language])

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current = null
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel()
    }
    setSpeaking(false)
  }

  const playReplyAudio = (
    text: string,
    audioBase64?: string | null,
    audioUrl?: string | null
  ) => {
    stopAudio()
    let mime = "audio/wav"
    if (audioBase64 && (audioBase64.startsWith("SUQz") || audioBase64.startsWith("//"))) {
      mime = "audio/mpeg"
    }
    const src = audioBase64
      ? `data:${mime};base64,${audioBase64}`
      : audioUrl || null
    if (src) {
      const el = new Audio(src)
      audioRef.current = el
      setAudioSourceLabel(
        mime === "audio/mpeg"
          ? "ElevenLabs Flash v2.5 (~300ms)"
          : audioUrl
            ? "Sarvam Bulbul v4 (Cloudinary)"
            : "Sarvam Bulbul v4 Flash"
      )
      el.onplay = () => setSpeaking(true)
      el.onended = () => {
        setSpeaking(false)
        if (handsFreeRef.current && !completedRef.current) startHandsFreeListen()
      }
      el.onerror = () => setSpeaking(false)
      void el.play().catch(() => {
        setSpeaking(false)
      })
      return
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      setAudioSourceLabel("Browser TTS fallback")
      const utter = new SpeechSynthesisUtterance(text)
      utter.rate = 1.03
      utter.onstart = () => setSpeaking(true)
      utter.onend = () => setSpeaking(false)
      utter.onerror = () => setSpeaking(false)
      window.speechSynthesis.speak(utter)
    }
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
    setOpsTakenOver(false)
    setRefusalCount(0)
    setEscalationAlert(null)
    setCallState("AWAITING_INTENT")
    setBusy(true)

    void submitVoiceTurn(voiceTarget.awb, "", 0)
      .then((res) => {
        setLines([
          {
            id: "ai-0",
            role: "ai",
            text: res.agent_text,
            meta: `AI → Customer · ${res.audio_base64 || res.audio_url ? "Bulbul v4 Flash" : "TTS preview"} · ${res.tts_ms}ms · ${formatInr(res.cost_inr, 2)}`,
          },
        ])
        setTotalCost(res.cost_inr)
        setTurnIndex(1)
        playReplyAudio(res.agent_text, res.audio_base64, res.audio_url)
      })
      .finally(() => setBusy(false))

    return () => {
      stopAudio()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceTarget])

  const triggerOpsTakeover = async (reason: string) => {
    if (!voiceTarget || opsTakenOver) return
    stopAudio()
    setOpsTakenOver(true)
    setCallState("HANDED_TO_OPS")
    setEscalationAlert(reason)
    try {
      await toggleTakeover(voiceTarget.awb, true)
      bumpVersion()
      void refreshKpis()
    } catch {
      // Keep local takeover state active even if backend call fails transiently
    }
  }

  const sendLine = async (phrase: string) => {
    const clean = phrase.trim()
    if (!voiceTarget || !clean || busy || completed) return
    setInput("")

    // Once Ops takes over mid-call, messages go directly from Ops → Customer (0 AI tokens burned)
    if (opsTakenOver) {
      setBusy(true)
      setLines((prev) => [
        ...prev,
        {
          id: `ops-${Date.now()}`,
          role: "ops",
          text: clean,
          meta: "Ops Manager speaking live",
        },
      ])
      try {
        await sendOpsMessage(voiceTarget.awb, clean)
        bumpVersion()
      } finally {
        setBusy(false)
      }
      return
    }

    setBusy(true)
    setLines((prev) => [
      ...prev,
      {
        id: `cust-${Date.now()}`,
        role: "customer",
        text: clean,
        meta: "Customer (Saaras STT)",
      },
    ])

    // Auto-escalate to Ops Manager on critical abuse, explicit human request, or 2+ refusals
    const nextRefusals = REFUSAL_RE.test(clean) ? refusalCount + 1 : 0
    setRefusalCount(nextRefusals)

    if (CRITICAL_ABUSE_RE.test(clean)) {
      await triggerOpsTakeover(
        "Critical abusive language detected — AI silenced and call escalated to Ops Manager."
      )
      setLines((prev) => [
        ...prev,
        {
          id: `sys-${Date.now()}`,
          role: "ops",
          text: "Alert: AI call paused automatically due to abusive language. Ops Manager can now join or close politely.",
          meta: "Safety policy escalation · ₹0 extra AI tokens",
        },
      ])
      setBusy(false)
      return
    }

    if (HUMAN_REQ_RE.test(clean)) {
      await triggerOpsTakeover(
        "Customer asked to speak with a human — live call handed over to Ops."
      )
      setBusy(false)
      return
    }

    if (nextRefusals >= 2) {
      await triggerOpsTakeover(
        "Customer refused twice consecutively — AI stopped pushing and alerted Ops Manager."
      )
      setBusy(false)
      return
    }

    try {
      const historyPayload = lines.slice(-6).map((l) => ({
        role: l.role === "customer" ? "user" : "assistant",
        content: l.text,
      }))
      const res = await submitVoiceTurn(voiceTarget.awb, clean, turnIndex, historyPayload)
      if (res.agent_text) {
        setLines((prev) => [
          ...prev,
          {
            id: `ai-${Date.now()}`,
            role: "ai",
            text: res.agent_text,
            meta: `AI → Customer · Saaras ${res.stt_ms}ms + Bulbul ${res.tts_ms}ms · ${formatInr(res.cost_inr, 2)}`,
          },
        ])
        playReplyAudio(res.agent_text, res.audio_base64, res.audio_url)
      }
      setTotalCost((c) => +(c + res.cost_inr).toFixed(2))
      setCallState(res.state)
      if (res.tms_action) setTmsAction(res.tms_action)
      if (res.guardrail_note) setGuardrailNote(res.guardrail_note)
      if (res.completed) {
        setCompleted(true)
        setHandsFree(false)
        stopRecognition()
      }
      // Sync voice conversation turn-by-turn into /chat & /queue immediately!
      bumpVersion()
      void refreshKpis()
      setTurnIndex((t) => t + 1)
    } finally {
      setBusy(false)
    }
  }
  sendLineRef.current = sendLine

  return (
    <Dialog
      open={Boolean(voiceTarget)}
      onOpenChange={(open) => {
        if (!open) {
          stopAudio()
          closeVoiceRescue()
        }
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div className="flex items-center gap-2">
              <div className="flex size-8 items-center justify-center rounded-full bg-primary/12 text-primary">
                <PhoneCall className="size-4" />
              </div>
              <div>
                <DialogTitle className="flex items-center gap-2 text-base">
                  <span>Customer AI Voice Call</span>
                  {voiceTarget && (
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {voiceTarget.awb}
                    </Badge>
                  )}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  {opsTakenOver
                    ? "Ops Manager took over — AI paused"
                    : `AI calling ${voiceTarget?.customer_alias ?? "Customer"} · ${audioSourceLabel}`}
                </DialogDescription>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {speaking && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 rounded-full border-amber-500/50 text-[11px] text-amber-800 dark:text-amber-200"
                  onClick={() => {
                    stopAudio()
                    if (handsFree) startHandsFreeListen()
                  }}
                >
                  Interrupt
                </Button>
              )}
              {!completed && !opsTakenOver && (
                <Button
                  type="button"
                  size="sm"
                  variant={handsFree ? "default" : "outline"}
                  className="h-7 gap-1 rounded-full text-[11px]"
                  onClick={() => {
                    const next = !handsFree
                    setHandsFree(next)
                    if (next) startHandsFreeListen()
                    else stopRecognition()
                  }}
                >
                  <Mic className="size-3" />
                  {handsFree ? "Live Mic ON" : "Hands-Free"}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant={opsTakenOver ? "secondary" : "destructive"}
                className="h-7 gap-1.5 rounded-full text-[11px]"
                disabled={completed || opsTakenOver}
                onClick={() =>
                  void triggerOpsTakeover("Ops Manager manually joined and took over the call.")
                }
              >
              {opsTakenOver ? (
                <>
                  <UserCheck className="size-3.5" />
                  Ops Live
                </>
              ) : (
                <>
                  <Headphones className="size-3.5" />
                  Ops Take Over
                </>
              )}
            </Button>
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
                      className={`w-1 rounded-full transition-all ${
                        opsTakenOver ? "bg-amber-500" : "bg-primary"
                      } ${speaking || busy ? "voice-bar h-6" : "h-2 opacity-40"}`}
                      style={{ animationDelay: `${bar * 120}ms` }}
                    />
                  ))}
                </div>
                <div className="text-xs">
                  <div className="flex items-center gap-1.5 font-medium">
                    <Bot className="size-3 text-primary" />
                    <span>
                      {opsTakenOver ? "Ops Monitor" : "Sarvam AI"} ↔{" "}
                      {voiceTarget.customer_alias}
                    </span>
                    <span className="text-muted-foreground">
                      ({formatInr(voiceTarget.cod_amount)})
                    </span>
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

            {escalationAlert && (
              <div className="flex items-center gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-xs font-medium text-rose-800 dark:text-rose-200">
                <AlertTriangle className="size-3.5 shrink-0" />
                <span>{escalationAlert}</span>
              </div>
            )}

            {guardrailNote && !escalationAlert && (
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

            {callState === "AWAITING_CONFIRMATION" && !completed && !opsTakenOver && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-50/80 px-3 py-2 text-xs dark:bg-emerald-950/40">
                <span className="font-medium text-emerald-900 dark:text-emerald-100">
                  Ready to rescue — confirm slot to save?
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 rounded-full bg-emerald-700 px-3 text-[11px] text-white hover:bg-emerald-800"
                    disabled={busy}
                    onClick={() => void sendLine("Yes, confirm it")}
                  >
                    Confirm &amp; Rescue
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 rounded-full px-2.5 text-[11px]"
                    disabled={busy}
                    onClick={() => void sendLine("no")}
                  >
                    Change
                  </Button>
                </div>
              </div>
            )}

            {/* Live Call Transcript */}
            <div className="flex max-h-56 min-h-36 flex-col gap-2 overflow-y-auto rounded-lg border bg-card p-3">
              {lines.length === 0 && busy && (
                <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  <span>Dialing customer with Sarvam Bulbul v4 Flash...</span>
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
                      line.role === "ops"
                        ? "border border-amber-400/50 bg-amber-50 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100"
                        : line.role === "ai"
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

            {/* Caller Simulator / Ops Live Reply */}
            {!completed ? (
              <div className="flex flex-col gap-2">
                {!opsTakenOver && (
                  <div className="flex flex-wrap gap-1.5">
                    {turnIndex === 1 ? (
                      QUICK_CUSTOMER_PHRASES.map((phrase) => (
                        <Button
                          key={phrase}
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-[11px]"
                          disabled={busy}
                          onClick={() => void sendLine(phrase)}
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
                          onClick={() => void sendLine("Yes, confirmed")}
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
                          onClick={() => void sendLine("No I don't want it")}
                        >
                          <Mic className="size-3" data-icon="inline-start" />
                          Refuse again (triggers Ops)
                        </Button>
                      </>
                    )}
                  </div>
                )}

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
                      void sendLine(input)
                    }}
                  >
                    <Input
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      placeholder={
                        opsTakenOver
                          ? "Speak / type directly as Ops Manager..."
                          : "Simulate customer spoken reply (Saaras STT)..."
                      }
                      className="h-8 flex-1 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0"
                      disabled={busy}
                    />
                    <Button
                      type="button"
                      variant={mic.state === "live" ? "default" : "ghost"}
                      size="icon-sm"
                      className="size-8 rounded-full"
                      onClick={() =>
                        mic.state === "live" ? mic.stop() : void mic.start()
                      }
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
                  onClick={() => {
                    stopAudio()
                    closeVoiceRescue()
                  }}
                >
                  <PhoneOff className="size-3.5" data-icon="inline-start" />
                  End Call &amp; Return
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
