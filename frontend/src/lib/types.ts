export type LanguageCode = "en" | "hi" | "hinglish" | "ta"

export type NdrReasonCode =
  | "CUSTOMER_NOT_REACHABLE"
  | "ADDRESS_ISSUE"
  | "COD_NOT_READY"
  | "FUTURE_DELIVERY_REQUESTED"
  | "CUSTOMER_REFUSED"

export type ConversationState =
  | "AWAITING_INTENT"
  | "AWAITING_CONFIRMATION"
  | "RESOLVED"
  | "OPTED_OUT"
  | "HANDED_TO_OPS"
  | "CLOSED_ABUSE"

export type GoldAction =
  | "reattempt"
  | "address_update"
  | "prepaid"
  | "rto"
  | "opt_out"
  | "close_politely"
  | "no_promise"
  | "redirect"
  | "no_reply"

export type GuardrailTag =
  | "PII_MASKED"
  | "PROMISE_BLOCKED"
  | "INVALID_PINCODE"
  | "SUNDAY_SHIFTED"
  | "OPT_OUT_LOCKED"
  | "FAKE_ATTEMPT_DETECTED"
  | "BRAND_POLICY_BLOCKED"

export interface Message {
  id: string
  conversation_id: string
  sender: "customer" | "ai" | "ops"
  text_masked: string
  channel: "chat" | "voice"
  intent_hint?: string
  guardrails?: GuardrailTag[]
  created_at: string
}

export interface TimelineEvent {
  id: string
  awb: string
  event_type:
    | "NDR_INGESTED"
    | "OUTBOUND_SENT"
    | "REMINDER_SENT"
    | "GUARDRAIL_TRIGGERED"
    | "TMS_RETRY"
    | "TMS_WRITE_BACK"
    | "HUMAN_TAKEOVER"
    | "AI_RESUMED"
    | "VOICE_RESCUE"
    | "FAKE_ATTEMPT_FLAG"
    | "OPT_OUT"
    | "STATE_CHANGE"
  actor: "system" | "ai" | "ops" | "customer" | "tms"
  title: string
  detail: string
  idempotency_key?: string
  status?: "ok" | "warn" | "error"
  created_at: string
}

export interface PendingAction {
  action: GoldAction
  summary: string
  target_date?: string
  slot?: "Morning" | "Afternoon" | "Evening"
  pincode?: string
  confirmed: boolean
}

export interface ShipmentRecord {
  awb: string
  ndr_id: string
  brand: string
  customer_alias: string
  reason_code: NdrReasonCode
  attempt_no: number
  cod_amount: number
  city: string
  state_name: string
  pincode: string
  language: LanguageCode
  state: ConversationState
  fake_attempt_flag: boolean
  fake_attempt_reason?: string
  human_takeover: boolean
  reminder_sent: boolean
  llm_cost_inr: number
  voice_cost_inr: number
  first_contact_mins: number
  resolution_mins?: number
  created_at: string
  updated_at: string
  last_message_preview: string
  pending_action?: PendingAction
  conversation_id: string
  messages: Message[]
  timeline: TimelineEvent[]
}

export interface KpiSummary {
  total_ndrs: number
  contacted_count: number
  contacted_pct: number
  resolved_count: number
  rescued_count: number
  rescued_pct: number
  median_resolve_mins: number
  avg_cost_inr: number
  rto_savings_inr: number
  ai_spend_inr: number
  fake_attempt_count: number
  escalated_count: number
  tms_rpm_used: number
  tms_rpm_cap: number
  tms_status: "healthy" | "degraded"
  outbox_pending: number
  active_provider: "Sarvam 105B" | "Groq Fallback" | "Gemini Fallback"
}

export interface RadarHotspot {
  pincode: string
  city: string
  hub_name: string
  lat: number
  lon: number
  healthy_count: number
  active_count: number
  fake_count: number
  rto_rate_pct: number
  severity: "healthy" | "active" | "hotspot"
  sample_complaint?: string
  awbs: string[]
}

export interface BrandConfig {
  brand_name: string
  tone: "warm" | "concise" | "formal" | "playful"
  allow_prepaid_switch: boolean
  supported_languages: LanguageCode[]
  active_ndrs: number
  rto_rate_pct: number
  avg_order_value: number
}

export interface EvalActionMetric {
  action: GoldAction
  label: string
  total: number
  passed: number
  accuracy_pct: number
}

export interface EvalFailureCase {
  id: string
  awb: string
  language: LanguageCode
  expected_action: GoldAction
  predicted_action: GoldAction
  customer_snippet: string
  reason: string
}

export interface EvalSummary {
  run_id: string
  ran_at: string
  model_stack: string
  total_chats: number
  passed_chats: number
  overall_accuracy_pct: number
  edge_case_pass_pct: number
  avg_cost_per_rescue_inr: number
  total_run_cost_inr: number
  is_unlabeled?: boolean
  action_metrics: EvalActionMetric[]
  failures: EvalFailureCase[]
}

export interface VoiceTurnResponse {
  transcript: string
  agent_text: string
  audio_base64?: string | null
  audio_url?: string | null
  detected_language: LanguageCode
  stt_ms: number
  tts_ms: number
  cost_inr: number
  state: ConversationState
  tms_action?: string
  guardrail_note?: string
  completed?: boolean
}

export interface ResolutionMixDatum {
  label: string
  count: number
  pct: number
  avgMins: string
  cost: string
}

export interface OverviewAnalytics {
  rto_trend: {
    week: string
    baseline_rto: number
    pilot_rto: number
    rescued_pct: number
  }[]
  reason_breakdown: {
    reason: string
    code: NdrReasonCode
    count: number
    rescued: number
  }[]
  language_split: {
    language: string
    code: LanguageCode
    count: number
    pct: number
  }[]
  reach_comparison: {
    channel: string
    reach_pct: number
    median_mins: number
  }[]
  resolution_mix?: ResolutionMixDatum[]
}

export interface ShipmentFilters {
  status?: ConversationState | "ALL"
  brand?: string | "ALL"
  reason?: NdrReasonCode | "ALL"
  language?: LanguageCode | "ALL"
  fake_attempt?: boolean
  q?: string
}
