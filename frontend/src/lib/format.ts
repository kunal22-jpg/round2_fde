import type {
  ConversationState,
  GoldAction,
  GuardrailTag,
  LanguageCode,
  NdrReasonCode,
} from "./types"

export const LANGUAGE_LABELS: Record<LanguageCode, string> = {
  en: "English",
  hi: "हिन्दी",
  hinglish: "Hinglish",
  ta: "தமிழ்",
}

export const LANGUAGE_SHORT: Record<LanguageCode, string> = {
  en: "EN",
  hi: "HI",
  hinglish: "Hinglish",
  ta: "TA",
}

export const REASON_LABELS: Record<NdrReasonCode, string> = {
  CUSTOMER_NOT_REACHABLE: "Not Reachable",
  ADDRESS_ISSUE: "Address Issue",
  COD_NOT_READY: "COD Not Ready",
  FUTURE_DELIVERY_REQUESTED: "Future Slot",
  CUSTOMER_REFUSED: "Customer Refused",
}

export const STATE_META: Record<
  ConversationState,
  { label: string; badgeClass: string; dotClass: string }
> = {
  AWAITING_INTENT: {
    label: "Awaiting Reply",
    badgeClass:
      "bg-amber-500/12 text-amber-700 border-amber-500/25 dark:text-amber-300",
    dotClass: "bg-amber-500",
  },
  AWAITING_CONFIRMATION: {
    label: "Confirming",
    badgeClass:
      "bg-sky-500/12 text-sky-700 border-sky-500/25 dark:text-sky-300",
    dotClass: "bg-sky-500",
  },
  RESOLVED: {
    label: "Rescued / Synced",
    badgeClass:
      "bg-emerald-500/12 text-emerald-700 border-emerald-500/25 dark:text-emerald-300",
    dotClass: "bg-emerald-500",
  },
  HANDED_TO_OPS: {
    label: "Escalated to Ops",
    badgeClass:
      "bg-rose-500/12 text-rose-700 border-rose-500/25 dark:text-rose-300",
    dotClass: "bg-rose-500",
  },
  OPTED_OUT: {
    label: "Opted Out",
    badgeClass:
      "bg-slate-500/12 text-slate-700 border-slate-500/25 dark:text-slate-300",
    dotClass: "bg-slate-400",
  },
  CLOSED_ABUSE: {
    label: "Closed (Abuse)",
    badgeClass:
      "bg-zinc-500/15 text-zinc-700 border-zinc-500/30 dark:text-zinc-300",
    dotClass: "bg-zinc-500",
  },
}

export const ACTION_LABELS: Record<GoldAction, string> = {
  reattempt: "Re-attempt",
  address_update: "Address Update",
  prepaid: "Prepaid UPI",
  rto: "RTO Confirmed",
  opt_out: "STOP Opt-out",
  close_politely: "Abuse Closed",
  no_promise: "Promise Blocked",
  redirect: "Off-topic Redirect",
  no_reply: "Silent / Reminder",
}

export const GUARDRAIL_META: Record<
  GuardrailTag,
  { label: string; className: string }
> = {
  PII_MASKED: {
    label: "PII Masked",
    className: "bg-indigo-500/10 text-indigo-700 border-indigo-500/20 dark:text-indigo-300",
  },
  PROMISE_BLOCKED: {
    label: "Promise Blocked",
    className: "bg-rose-500/12 text-rose-700 border-rose-500/25 dark:text-rose-300",
  },
  INVALID_PINCODE: {
    label: "Invalid Pincode",
    className: "bg-amber-500/12 text-amber-700 border-amber-500/25 dark:text-amber-300",
  },
  SUNDAY_SHIFTED: {
    label: "Sun → Mon Shifted",
    className: "bg-sky-500/12 text-sky-700 border-sky-500/25 dark:text-sky-300",
  },
  OPT_OUT_LOCKED: {
    label: "STOP Locked",
    className: "bg-slate-500/15 text-slate-700 border-slate-500/25 dark:text-slate-300",
  },
  FAKE_ATTEMPT_DETECTED: {
    label: "Fake Attempt Flag",
    className: "bg-red-500/15 text-red-700 border-red-500/30 dark:text-red-300",
  },
  BRAND_POLICY_BLOCKED: {
    label: "Brand Policy Guard",
    className: "bg-violet-500/12 text-violet-700 border-violet-500/25 dark:text-violet-300",
  },
}

export function formatInr(value: number, decimals = 0): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value)
}

export function formatTimeIst(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso))
}

export function formatDateTimeIst(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso))
}
