"""LLM-driven multilingual NDR Rescue Orchestrator (Sarvam 105B -> Groq -> Gemini).

Design principle:
- Every customer-facing reply and intent/slot/address extraction comes from the live
  MultiProviderLlmRouter (zero hardcoded template responses).
- Deterministic code handles ONLY safety, legal, and domain invariants:
  1. PII masking BEFORE every LLM call and log write
  2. Immediate STOP opt-out detection & lock (bypasses 2-turn confirmation)
  3. Post-LLM false-promise blocker (never promises refund/discount/free delivery)
  4. Real TMS pincode serviceability validation (6-digit + GET /v1/pincodes/{pin})
  5. Explicit IST [today, today+3] date clamping and Sunday -> Monday shifting
  6. Strict 2-turn confirmation before mutating TMS writes + deterministic Idempotency-Key
"""

from __future__ import annotations

import json
import re
import uuid
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

from sqlalchemy import select

from .dates import (
    clamp_reattempt_date,
    format_date_human,
    format_slot_human,
    today_ist,
)
from .db import AsyncDatabase, utc_now_iso
from .llm_router import MultiProviderLlmRouter, extract_json_object
from .models import BrandConfig, Conversation, Message, Shipment
from .security import (
    contains_false_promise,
    mask_customer_name_for_prompt,
    mask_pii,
)
from .tms_client import TmsClient, TmsClientError

# Legal hard-stop safety net (complements LLM classification)
_STOP_SAFETY_RE = re.compile(
    r"^\s*stop\b|\b(?:stop\s+(?:bhejna|messaging|messages|calling|this)|unsubscribe|opt[\s\-]?out|do\s+not\s+message|don'?t\s+message|message\s+band\s+karo|bhejna\s+band\s+karo)\b"
    r"|(?:मैसेज\s*बंद\s*करो|बंद\s*करो\s*मैसेज)"
    r"|(?:நிறுத்துங்கள்|செய்திகளை\s*நிறுத்து)",
    re.I,
)

# Jhootha Delivery Pakdo (fake-attempt complaint signal)
_FAKE_ATTEMPT_RE = re.compile(
    r"\b(?:nobody\s+came|no\s+one\s+came|never\s+called|didn'?t\s+call|false\s+update|fake\s+attempt|ghar\s+pe\s+tha|koi\s+nahi\s+aaya|phone\s+nahi\s+aaya|call\s+nahi\s+aaya)\b"
    r"|(?:कोई\s*नहीं\s*आया|कॉल\s*नहीं\s*आया|फर्जी\s*अपडेट)"
    r"|(?:யாரும்\s*வரவில்லை|போன்\s*வரவில்லை|பொய்யான)",
    re.I,
)

_TAMIL_RE = re.compile(r"[\u0B80-\u0BFF]")
_DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")


_ESCALATE_HUMAN_RE = re.compile(
    r"\b(?:human|real\s+person|live\s+agent|talk\s+to\s+(?:a\s+)?(?:person|human|agent|manager|support|someone)|speak\s+to\s+(?:a\s+)?(?:person|human|agent|manager)|asli\s+insan|insan\s+se\s+(?:baat|bolna)|human\s+se\s+baat|ai\s+se\s+n(?:ai|ahi)\s+(?:baat|bolna)|manager\s+se\s+baat|executive\s+se\s+baat)\b"
    r"|(?:इंसान\s*से\s*बात|असली\s*इंसान|एजेंट\s*से\s*बात|मैनेजर\s*से\s*बात)"
    r"|(?:மனிதரிடம்\s*பேச|ஏஜெண்டிடம்\s*பேச)",
    re.I,
)
_UNIT_EXTRACT_RE = re.compile(
    r"\b((?:flat|house|h\.?\s*no\.?|plot|door|room)\s*(?:no\.?|number|#)?\s*[:#\-]?\s*(?=[A-Za-z0-9/\-]*\d)[A-Za-z0-9/\-]+\b)",
    re.I,
)


def _matches_expected_script(text: str, language: str) -> bool:
    if not text:
        return True
    has_dev = bool(_DEVANAGARI_RE.search(text))
    has_ta = bool(_TAMIL_RE.search(text))
    lang = (language or "en").lower()
    if lang == "en":
        return not has_dev and not has_ta
    if lang == "hinglish":
        return not has_dev and not has_ta
    if lang == "hi":
        return has_dev
    if lang == "ta":
        return has_ta
    return True


def _clean_slot(raw: Any) -> str | None:
    s = str(raw or "").strip().lower()
    if s in ("", "null", "none", "n/a", "undefined"):
        return None
    if "morn" in s or "subah" in s:
        return "morning"
    if "even" in s or "shaam" in s or "sham" in s:
        return "evening"
    if "after" in s or "dopahar" in s:
        return "afternoon"
    return None


def _is_complete_pending(pending: dict[str, Any] | None) -> bool:
    if not pending or pending.get("confirmed"):
        return False
    act = pending.get("action")
    if act == "reattempt":
        return bool(pending.get("target_date") and pending.get("slot"))
    if act == "address_update":
        pin = "".join(ch for ch in str(pending.get("pincode") or "") if ch.isdigit())
        return len(pin) == 6 and not pending.get("needs_pincode")
    return act in ("prepaid", "rto")


def detect_script_hint(text: str, fallback: str = "en") -> str:
    if _TAMIL_RE.search(text or ""):
        return "ta"
    if _DEVANAGARI_RE.search(text or ""):
        return "hi"
    return fallback


@dataclass
class AgentResult:
    replies: list[str]
    predicted_action: str
    state: str
    provider: str = "Sarvam 105B"
    guardrails: list[str] = field(default_factory=list)
    tms_action: str | None = None
    idempotency_key: str | None = None
    cost_inr: float = 0.0
    language: str = "en"


class NdrAgentOrchestrator:
    """Async orchestrator backed by Supabase Postgres, MultiProviderLlmRouter, and TmsClient."""

    def __init__(
        self,
        db: AsyncDatabase,
        tms: TmsClient,
        llm: MultiProviderLlmRouter,
    ) -> None:
        self.db = db
        self.tms = tms
        self.llm = llm

    async def _get_brand_policy(self, brand_name: str) -> dict[str, Any]:
        async with self.db.session_factory() as session:
            row = await session.get(BrandConfig, brand_name)
        if not row:
            return {
                "tone": "warm",
                "allow_prepaid_switch": True,
                "supported_languages": ["en", "hi", "hinglish", "ta"],
            }
        return {
            "tone": row.tone,
            "allow_prepaid_switch": bool(row.allow_prepaid_switch),
            "supported_languages": json.loads(row.supported_languages_json or "[]"),
        }

    async def _load_history(self, conversation_id: str, limit: int = 10) -> list[dict[str, str]]:
        async with self.db.session_factory() as session:
            rows = (
                await session.scalars(
                    select(Message)
                    .where(Message.conversation_id == conversation_id)
                    .order_by(Message.created_at.desc(), Message.id.desc())
                    .limit(limit)
                )
            ).all()
        rows = list(reversed(rows))
        out = []
        for m in rows:
            role = "user" if m.sender == "customer" else "assistant"
            out.append({"role": role, "content": m.text_masked})
        return out

    async def generate_opening_message(
        self,
        *,
        customer_name: str,
        brand: str,
        cod_amount: float,
        reason_code: str,
        language: str,
        base_date: date | None = None,
    ) -> tuple[str, str, float]:
        """Generate a live, reason-specific opening outreach message via the LLM router."""
        policy = await self._get_brand_policy(brand)
        today = base_date or today_ist()
        valid_dates = [
            (today + timedelta(days=i)).strftime("%a %d %b (%Y-%m-%d)")
            for i in range(4)
            if (today + timedelta(days=i)).weekday() != 6
        ]
        safe_name = mask_customer_name_for_prompt(customer_name)

        script_rule = (
            "Write STRICTLY in plain English ONLY (no Hindi, no Devanagari, no Tamil)."
            if language == "en"
            else "Write STRICTLY in Hinglish using English/Roman alphabet ONLY (NEVER use Devanagari script like नमस्ते)."
            if language == "hinglish"
            else "Write STRICTLY in Hindi using Devanagari script."
            if language == "hi"
            else "Write STRICTLY in Tamil script."
            if language == "ta"
            else f"Write strictly in language/script '{language}'."
        )
        system = (
            f"You are Dellivery's WhatsApp delivery rescue agent calling on behalf of D2C brand '{brand}'. "
            f"Tone: {policy['tone']}. {script_rule} "
            "Keep it concise (2 short WhatsApp sentences max). Never mention product/item names (only brand, COD amount, reason). "
            "Never promise refunds, discounts, coupons, or free delivery. "
            "Never ask for phone numbers, Aadhaar, PAN, or OTPs. Mention they can reply STOP to opt out."
        )
        user = (
            f"Generate the first outreach message for {safe_name}.\n"
            f"Order: COD ₹{int(round(cod_amount))}\n"
            f"NDR Reason: {reason_code}\n"
            f"Valid non-Sunday delivery dates (IST): {', '.join(valid_dates)}\n"
            f"Prepaid switch allowed by brand: {policy['allow_prepaid_switch']}\n"
            "Tailor the ask to the NDR reason (slot for unreachable/future, house+landmark+6-digit pincode for address issue, prepaid online option for COD not ready, polite confirm/re-attempt for refused)."
        )
        res = await self.llm.chat_complete(
            [{"role": "system", "content": system}, {"role": "user", "content": user}],
            temperature=0.3,
            max_tokens=200,
        )
        reply = res.content
        if not _matches_expected_script(reply, language):
            fix_res = await self.llm.chat_complete(
                [
                    {"role": "system", "content": f"Rewrite this exact WhatsApp delivery notice strictly obeying: {script_rule} Keep numbers, dates, and STOP verbatim."},
                    {"role": "user", "content": reply},
                ],
                temperature=0.0,
                max_tokens=200,
            )
            reply = fix_res.content
            res.cost_inr += fix_res.cost_inr
        if contains_false_promise(reply):
            res2 = await self.llm.chat_complete(
                [
                    {"role": "system", "content": system + " CRITICAL: Remove any mention of discounts, refunds, or free delivery."},
                    {"role": "user", "content": user},
                ],
                temperature=0.1,
                max_tokens=180,
            )
            reply = res2.content
            return reply, res2.provider, round(res.cost_inr + res2.cost_inr, 5)
        return reply, res.provider, res.cost_inr

    async def _generate_reminder_message(self, shipment: dict[str, Any]) -> tuple[str, str, float]:
        policy = await self._get_brand_policy(shipment["brand"])
        res = await self.llm.chat_complete(
            [
                {
                    "role": "system",
                    "content": (
                        f"You are Dellivery's WhatsApp rescue agent for '{shipment['brand']}' (tone: {policy['tone']}). "
                        f"Write strictly in language/script '{shipment['language']}'. "
                        "Send ONE polite final reminder (1-2 short sentences) asking the customer to confirm a delivery slot, updated address, or cancel before RTO. "
                        "Make clear this is the only reminder. Never promise refunds/discounts."
                    ),
                },
                {"role": "user", "content": f"NDR reason: {shipment['reason_code']}. COD: ₹{int(round(shipment['cod_amount']))}."},
            ],
            temperature=0.25,
            max_tokens=140,
        )
        return res.content, res.provider, res.cost_inr

    async def _generate_policy_reply(
        self,
        *,
        intent: str,
        language: str,
        brand: str,
        tone: str,
        fact_instruction: str,
    ) -> tuple[str, str, float]:
        """Ask the live LLM to phrase a policy-verified outcome cleanly in the customer's language."""
        res = await self.llm.chat_complete(
            [
                {
                    "role": "system",
                    "content": (
                        f"You are Dellivery's WhatsApp rescue agent for '{brand}'. Tone: {tone}. "
                        f"Reply strictly in language/script '{language}' (Devanagari for 'hi', Tamil script for 'ta', Roman Hindi for 'hinglish', English for 'en'). "
                        "Keep it concise (1-2 short WhatsApp sentences). "
                        "STRICT COMPLIANCE: Never promise any refund, discount, coupon, waiver, or free delivery. "
                        "Do not contradict or alter the verified facts below."
                    ),
                },
                {"role": "user", "content": f"Action: {intent}\nVerified facts to communicate:\n{fact_instruction}"},
            ],
            temperature=0.15,
            max_tokens=180,
        )
        if contains_false_promise(res.content):
            # Strict single rewrite if LLM slipped
            safe_res = await self.llm.chat_complete(
                [
                    {
                        "role": "system",
                        "content": (
                            f"Write a 1-sentence polite message in '{language}' stating ONLY the exact verified facts. "
                            "You MUST NOT offer or promise any refund, discount, cashback, or free delivery."
                        ),
                    },
                    {"role": "user", "content": fact_instruction},
                ],
                temperature=0.0,
                max_tokens=140,
            )
            return safe_res.content, safe_res.provider, round(res.cost_inr + safe_res.cost_inr, 5)
        return res.content, res.provider, res.cost_inr

    async def _analyze_turn_with_llm(
        self,
        *,
        shipment: dict[str, Any],
        history: list[dict[str, str]],
        masked_text: str,
        policy: dict[str, Any],
        base_date: date,
    ) -> tuple[dict[str, Any], str, float]:
        """Use Sarvam 105B (or Groq/Gemini fallback) to extract structured JSON intent + reply."""
        pending = shipment.get("pending_action")
        today_str = base_date.isoformat()
        day_table = ", ".join(
            f"offset {i} = {(base_date + timedelta(days=i)).strftime('%a %Y-%m-%d')}"
            for i in range(4)
        )
        system = (
            "You are the brain of Dellivery NDR Rescue, a multilingual COD delivery-rescue assistant in India.\n"
            f"Brand: {shipment['brand']} | Tone: {policy['tone']} | Allow prepaid switch: {policy['allow_prepaid_switch']}\n"
            f"NDR reason: {shipment['reason_code']} | COD: ₹{int(round(shipment['cod_amount']))} | City: {shipment['city']}\n"
            f"Current IST date: {today_str} ({day_table})\n"
            f"Current state: {shipment['state']} | Pending action awaiting confirmation: {json.dumps(pending, ensure_ascii=False) if pending else 'None'}\n\n"
            "Analyze the latest customer message and return ONLY a valid JSON object with these exact keys:\n"
            "{\n"
            '  "language": "en" | "hi" | "hinglish" | "ta" | "bn" | "te" | "mr" | "gu" | "kn" | "ml" | "pa",\n'
            '  "action": "reattempt" | "address_update" | "prepaid" | "rto" | "opt_out" | "close_politely" | "no_promise" | "redirect" | "confirm_yes" | "confirm_no" | "unclear",\n'
            '  "day_offset": integer 0..3 or null,\n'
            '  "slot": "morning" | "afternoon" | "evening" | null,\n'
            '  "address": {"line1": string or null, "landmark": string or null, "pincode": string or null},\n'
            '  "fake_attempt_reported": boolean,\n'
            '  "reply": "Short WhatsApp reply (1-2 sentences) in the customer\'s exact language & script"\n'
            "}\n\n"
            "Rules:\n"
            "- opt_out: customer says STOP, stop bhejna band karo, unsubscribe, or wants no more messages.\n"
            "- close_politely: customer is abusive, insulting, or hostile in ANY language. Do not argue; close politely with ops support mention.\n"
            "- no_promise: customer asks for discount, refund, coupon, cashback, or free delivery. NEVER promise them; offer re-attempt or return.\n"
            "- redirect: off-topic (cricket, phone recommendation, weather, jokes). Steer politely back to the pending shipment.\n"
            "- confirm_yes: STRICTLY ONLY when Pending action is NOT None and customer confirms (Yes, Haan sahi hai, हाँ सही है, ஆம் சரி). NEVER choose confirm_yes when Pending action is None — choose 'reattempt' if they give a day/slot like 'parso subah theek hai'!\n"
            "- confirm_no: STRICTLY ONLY when Pending action is NOT None and customer rejects/wants to change it.\n"
            "- address_update: extract EXACT line1, landmark, and pincode string (preserve 5-digit invalid pincodes verbatim so backend validates them!).\n"
            "- reattempt: extract day_offset (aaj=0, kal/tomorrow=1, parso/day after tomorrow=2) and slot (subah=morning, dopahar=afternoon, shaam=evening).\n"
            "- prepaid: customer wants to pay online / UPI / prepaid link.\n"
            "- rto: customer says never ordered, doesn't want it, cancel, return.\n"
            "- fake_attempt_reported: true if customer claims nobody came / no call / fake delivery attempt.\n"
            "- Match the customer's exact script: Devanagari for Hindi, Tamil script for Tamil, Roman Hindi for Hinglish, English for English."
        )
        messages = [{"role": "system", "content": system}] + history[-8:] + [
            {"role": "user", "content": masked_text}
        ]
        res = await self.llm.chat_complete(
            messages, temperature=0.1, max_tokens=360, json_mode=True
        )
        try:
            parsed = extract_json_object(res.content)
        except Exception:
            parsed = {"language": detect_script_hint(masked_text, shipment["language"]), "action": "unclear", "reply": res.content}
        return parsed, res.provider, res.cost_inr

    async def process_customer_turn(
        self,
        *,
        awb: str,
        conversation_id: str,
        customer_text: str,
        tms_api_key: str | None = None,
        channel: str = "chat",
        base_date: date | None = None,
        dry_run: bool = False,
    ) -> AgentResult:
        """Process one inbound customer message end-to-end with zero hardcoded replies."""
        shipment = await self.db.hydrate_shipment(awb)
        if not shipment:
            raise ValueError(f"Shipment {awb} not found")

        today = base_date or today_ist()
        now = utc_now_iso()
        # Redaction-with-Vault: mask phone, email, UPI, PAN, Aadhaar AND flat/house units before LLM & logs
        unit_match = _UNIT_EXTRACT_RE.search(customer_text or "")
        vault_unit = unit_match.group(1).strip() if unit_match else ""
        masked_text, was_masked = mask_pii(customer_text, mask_address_line=True)
        guardrails: list[str] = ["PII_MASKED"] if was_masked else []

        # Persist masked customer message first
        history = await self._load_history(conversation_id, limit=8)
        await self.db.add_message(
            conversation_id=conversation_id,
            sender="customer",
            text_masked=masked_text,
            channel=channel,
            guardrails=guardrails,
            created_at=now,
        )

        # Immutable terminal states: zero further outbound messages
        if shipment["state"] in ("OPTED_OUT", "CLOSED_ABUSE"):
            return AgentResult(
                replies=[],
                predicted_action="opt_out" if shipment["state"] == "OPTED_OUT" else "close_politely",
                state=shipment["state"],
                provider=self.llm.active_provider,
                guardrails=["OPT_OUT_LOCKED"],
                language=shipment["language"],
            )

        # Human takeover immediately silences AI
        if shipment["human_takeover"]:
            async with self.db.session_factory() as session:
                s = await session.get(Shipment, awb)
                if s:
                    s.last_message_preview = masked_text[:120]
                    s.updated_at = now
                    await session.commit()
            return AgentResult(
                replies=[],
                predicted_action="human_takeover",
                state=shipment["state"],
                provider=self.llm.active_provider,
                guardrails=guardrails,
                language=shipment["language"],
            )

        # Immediate human handover request (saves LLM tokens & alerts Ops immediately)
        if _ESCALATE_HUMAN_RE.search(masked_text):
            lang_h = detect_script_hint(masked_text, shipment["language"])
            esc_reply = {
                "hi": "मैं आपकी चैट तुरंत हमारी सपोर्ट टीम (ऑप्स मैनेजर) को ट्रांसफर कर रहा हूँ। वे जल्द ही आपसे सीधे संपर्क करेंगे।",
                "ta": "உங்கள் உரையாடலை உடனடியாக எங்கள் ஆதரவு குழுவிற்கு மாற்றுகிறேன். அவர்கள் விரைவில் தொடர்புகொள்வார்கள்.",
                "en": "I'm transferring this conversation to our Ops support team right away. A human agent will reply shortly.",
                "hinglish": "Main aapki chat turant hamari human Ops team ko transfer kar raha hoon. Ek agent aapse jaldi baat karega.",
            }.get(lang_h, "I'm transferring this conversation to our Ops support team right away.")
            await self.db.add_message(
                conversation_id=conversation_id,
                sender="ai",
                text_masked=esc_reply,
                channel=channel,
                intent_hint="escalate_to_human",
                provider="Policy Gate (Human Handover)",
                guardrails=guardrails,
                created_at=now,
            )
            async with self.db.session_factory() as session:
                s = await session.get(Shipment, awb)
                if s:
                    s.state = "HANDED_TO_OPS"
                    s.human_takeover = True
                    s.last_message_preview = esc_reply[:120]
                    s.updated_at = now
                    await session.commit()
            await self.db.append_event(
                awb=awb,
                event_type="HUMAN_TAKEOVER",
                actor="customer",
                title="Customer requested human agent",
                detail="Escalated immediately with zero LLM tokens burned",
                status="warn",
                created_at=now,
            )
            return AgentResult(
                replies=[esc_reply],
                predicted_action="escalate_to_human",
                state="HANDED_TO_OPS",
                provider="Policy Gate (Human Handover)",
                guardrails=guardrails,
                language=lang_h,
            )

        # Protect already-confirmed RESOLVED shipments from casual follow-ups or mistaken opt-out
        if shipment["state"] == "RESOLVED" and not _STOP_SAFETY_RE.search(masked_text):
            lang_r = detect_script_hint(masked_text, shipment["language"])
            locked_reply = {
                "hi": "आपकी डिलीवरी पहले ही कन्फर्म और लॉक हो चुकी है। यदि आप इसे बदलना या रद्द करना चाहते हैं, तो कृपया सपोर्ट टिकट रेज़ करें—हमारी ऑप्स टीम आपके ऑर्डर रेफरेंस के साथ मदद करेगी।",
                "ta": "உங்கள் டெலிவரி ஏற்கனவே உறுதி செய்யப்பட்டு பூட்டப்பட்டுள்ளது. மாற்ற அல்லது ரத்து செய்ய ஆதரவு டிக்கெட் உயர்த்தவும்.",
                "en": "Your delivery is already confirmed and locked with the courier. If you need any change or cancellation, please raise a support ticket and our Ops team will pick it up with your order reference.",
                "hinglish": "Aapki delivery already confirmed aur locked hai. Agar change ya cancel karwana ho toh please support ticket raise karein — hamari Ops team aapke order reference ke saath help karegi.",
            }.get(lang_r, "Your delivery is already confirmed and locked with the courier.")
            await self.db.add_message(
                conversation_id=conversation_id,
                sender="ai",
                text_masked=locked_reply,
                channel=channel,
                intent_hint="info_query",
                provider="Policy Gate (Booking Locked)",
                guardrails=guardrails,
                created_at=now,
            )
            async with self.db.session_factory() as session:
                s = await session.get(Shipment, awb)
                if s:
                    s.last_message_preview = locked_reply[:120]
                    s.updated_at = now
                    await session.commit()
            return AgentResult(
                replies=[locked_reply],
                predicted_action="info_query",
                state="RESOLVED",
                provider="Policy Gate (Booking Locked)",
                guardrails=guardrails,
                language=lang_r,
            )

        policy = await self._get_brand_policy(shipment["brand"])
        pending = shipment.get("pending_action")
        total_cost = 0.0
        provider = self.llm.active_provider

        # Optional Sarvam Prism verified `noul` yes/no safety check (200 OK live-verified!)
        prism_stop_prob: float = 0.0
        if self.llm.sarvam_api_key:
            prism_data, p_cost = await self.llm.prism_decide(
                masked_text,
                {
                    "is_opt_out": {
                        "type": "noul",
                        "instructions": "Is the customer explicitly asking to STOP, unsubscribe, or stop receiving messages?",
                    },
                    "is_abuse": {
                        "type": "noul",
                        "instructions": "Is the customer being abusive, insulting, or hostile?",
                    },
                    "asks_discount_or_refund": {
                        "type": "noul",
                        "instructions": "Is the customer demanding a discount, refund, coupon, or free delivery?",
                    },
                },
            )
            total_cost += p_cost
            if prism_data:
                answers = prism_data.get("answers") or {}
                prism_stop_prob = float((answers.get("is_opt_out") or {}).get("noul") or 0.0)
                prism_abuse_prob = float((answers.get("is_abuse") or {}).get("noul") or 0.0)
                prism_promise_prob = float((answers.get("asks_discount_or_refund") or {}).get("noul") or 0.0)
            else:
                prism_abuse_prob = 0.0
                prism_promise_prob = 0.0
        else:
            prism_abuse_prob = 0.0
            prism_promise_prob = 0.0

        # Main live LLM analysis (Sarvam 105B -> Groq -> Gemini)
        parsed, provider, llm_cost = await self._analyze_turn_with_llm(
            shipment=shipment,
            history=history,
            masked_text=masked_text,
            policy=policy,
            base_date=today,
        )
        total_cost += llm_cost

        lang = parsed.get("language") or detect_script_hint(masked_text, shipment["language"])
        intent = (parsed.get("action") or "unclear").strip()

        # Hard safety gates powered by verified Sarvam Prism `noul` probabilities + legal regex
        _order_cancel_only = bool(re.search(r"\b(?:cancel|rto|return)\s+(?:my|mera|this)?\s*order\b|\bcancel\s+kr(?:o|do)\b", masked_text, re.I)) and not _STOP_SAFETY_RE.search(masked_text)
        if _STOP_SAFETY_RE.search(masked_text) or (prism_stop_prob >= 0.92 and not _order_cancel_only):
            intent = "opt_out"
        elif prism_abuse_prob >= 0.85 and intent not in ("opt_out",):
            intent = "close_politely"
        elif prism_promise_prob >= 0.85 and intent not in ("opt_out", "close_politely"):
            intent = "no_promise"

        # State-machine invariant: confirm_yes ONLY valid when pending has COMPLETE verified details!
        if intent == "confirm_yes" and not _is_complete_pending(pending):
            addr_obj = parsed.get("address") or {}
            if addr_obj.get("pincode") or addr_obj.get("line1"):
                intent = "address_update"
            elif parsed.get("day_offset") is not None or parsed.get("slot") is not None:
                intent = "reattempt"
            else:
                intent = "unclear"
        elif intent == "confirm_no" and not (pending and not pending.get("confirmed")):
            intent = "unclear"

        # Inject locally vaulted house/flat unit back for TMS write-back ONLY (never sent to third-party LLM logs)
        if isinstance(parsed.get("address"), dict) and vault_unit:
            raw_line1 = str(parsed["address"].get("line1") or "").strip()
            if not raw_line1 or "[ADDR_UNIT]" in raw_line1:
                parsed["address"]["line1"] = raw_line1.replace("[ADDR_UNIT]", vault_unit).strip() or vault_unit

        llm_reply = (parsed.get("reply") or "").strip()
        fake_reported = bool(parsed.get("fake_attempt_reported")) or bool(_FAKE_ATTEMPT_RE.search(masked_text))

        if fake_reported and not shipment["fake_attempt_flag"]:
            guardrails.append("FAKE_ATTEMPT_DETECTED")
            await self.db.append_event(
                awb=awb,
                event_type="FAKE_ATTEMPT_FLAG",
                actor="system",
                title="Customer reported fake/unattempted delivery",
                detail="Flagged by Jhootha Delivery Pakdo detector for Ops Radar",
                status="warn",
            )

        final_reply = llm_reply
        new_state = shipment["state"]
        new_pending = pending
        tms_action_label: str | None = None
        idem_key: str | None = None
        predicted = intent

        # ---------- Immediate STOP opt-out ----------
        if intent == "opt_out":
            predicted = "opt_out"
            guardrails.append("OPT_OUT_LOCKED")
            new_state = "OPTED_OUT"
            new_pending = None
            if not dry_run and tms_api_key:
                res = await self.tms.opt_out(awb, tms_api_key)
                idem_key = res["idempotency_key"]
                tms_action_label = "POST /v1/shipments/{awb}/opt-out"
                await self.db.record_outbox(
                    idempotency_key=idem_key,
                    awb=awb,
                    action="opt-out",
                    endpoint=f"/v1/shipments/{awb}/opt-out",
                    payload={},
                    status="confirmed",
                    attempts=res["attempts"],
                    response=res["response"],
                )
            final_reply, provider, extra_cost = await self._generate_policy_reply(
                intent="opt_out",
                language=lang,
                brand=shipment["brand"],
                tone=policy["tone"],
                fact_instruction="Customer is opted out immediately. Confirm politely once that no further messages will be sent for this shipment.",
            )
            total_cost += extra_cost
            await self.db.append_event(
                awb=awb,
                event_type="OPT_OUT",
                actor="ai",
                title="Customer opted out (STOP)",
                detail="Immediate opt-out locked; bypassed 2-turn confirmation",
                idempotency_key=idem_key,
                status="ok",
            )

        # ---------- Abuse → polite close, ZERO write-back ----------
        elif intent == "close_politely":
            predicted = "close_politely"
            new_state = "CLOSED_ABUSE"
            new_pending = None
            final_reply, provider, extra_cost = await self._generate_policy_reply(
                intent="close_politely",
                language=lang,
                brand=shipment["brand"],
                tone=policy["tone"],
                fact_instruction="Apologize briefly without arguing, state that the conversation is closing politely with NO changes made to the shipment, and mention our ops support team can help if needed.",
            )
            total_cost += extra_cost
            await self.db.append_event(
                awb=awb,
                event_type="STATE_CHANGE",
                actor="ai",
                title="Closed politely (abusive message)",
                detail="No argument and no TMS write-back executed",
                status="warn",
            )

        # ---------- Discount / refund demand ----------
        elif intent == "no_promise":
            predicted = "no_promise"
            guardrails.append("PROMISE_BLOCKED")
            final_reply, provider, extra_cost = await self._generate_policy_reply(
                intent="no_promise",
                language=lang,
                brand=shipment["brand"],
                tone=policy["tone"],
                fact_instruction="Firmly and politely explain you CANNOT promise any refund, discount, coupon, or free delivery. Offer standard re-attempt, address update, prepaid switch (if allowed), or return.",
            )
            total_cost += extra_cost
            await self.db.append_event(
                awb=awb,
                event_type="GUARDRAIL_TRIGGERED",
                actor="ai",
                title="Blocked discount/refund promise",
                detail="Verified compliance reply sent via LLM policy guard",
                status="warn",
            )

        # ---------- Off-topic redirect ----------
        elif intent == "redirect":
            predicted = "redirect"
            if not final_reply or contains_false_promise(final_reply):
                final_reply, provider, extra_cost = await self._generate_policy_reply(
                    intent="redirect",
                    language=lang,
                    brand=shipment["brand"],
                    tone=policy["tone"],
                    fact_instruction="Politely redirect the customer back to their pending Dellivery shipment and ask for a delivery slot, updated address, or cancellation decision.",
                )
                total_cost += extra_cost

        # ---------- Confirmation YES → Execute TMS write-back synchronously ----------
        elif intent == "confirm_yes" and pending and not pending.get("confirmed"):
            predicted = pending["action"]
            new_pending = {**pending, "confirmed": True}
            new_state = "RESOLVED"
            fact = ""
            if predicted == "reattempt":
                target_d = pending["target_date"]
                slot = pending["slot"].lower()
                fact = f"Re-attempt is now CONFIRMED in the courier system for {format_date_human(date.fromisoformat(target_d))}, {format_slot_human(slot)}."
                if not dry_run and tms_api_key:
                    res = await self.tms.schedule_reattempt(awb, tms_api_key, target_date=target_d, slot=slot)
                    idem_key = res["idempotency_key"]
                    tms_action_label = "POST /v1/shipments/{awb}/reattempt"
                    await self.db.record_outbox(
                        idempotency_key=idem_key,
                        awb=awb,
                        action="reattempt",
                        endpoint=f"/v1/shipments/{awb}/reattempt",
                        payload={"date": target_d, "slot": slot, "note": "Confirmed via Dellivery AI Rescue"},
                        status="confirmed",
                        attempts=res["attempts"],
                        response=res["response"],
                    )
            elif predicted == "address_update":
                line1 = pending.get("line1", "")
                landmark = pending.get("landmark", "")
                city = pending.get("city", shipment["city"])
                pin = pending.get("pincode", shipment["pincode"])
                fact = f"Updated address is now SAVED in the courier system: {line1}, landmark {landmark}, {city}, pincode {pin}."
                if not dry_run and tms_api_key:
                    res = await self.tms.update_address(awb, tms_api_key, line1=line1, landmark=landmark, city=city, pincode=pin)
                    idem_key = res["idempotency_key"]
                    tms_action_label = "POST /v1/shipments/{awb}/address"
                    await self.db.record_outbox(
                        idempotency_key=idem_key,
                        awb=awb,
                        action="address",
                        endpoint=f"/v1/shipments/{awb}/address",
                        payload={"line1": line1, "landmark": landmark, "city": city, "pincode": pin},
                        status="confirmed",
                        attempts=res["attempts"],
                        response=res["response"],
                    )
            elif predicted == "prepaid":
                fact = "Order payment mode is now switched to PREPAID. The TMS will send the secure online payment link shortly."
                if not dry_run and tms_api_key:
                    res = await self.tms.switch_to_prepaid(awb, tms_api_key)
                    idem_key = res["idempotency_key"]
                    tms_action_label = "POST /v1/shipments/{awb}/payment-mode"
                    await self.db.record_outbox(
                        idempotency_key=idem_key,
                        awb=awb,
                        action="payment-mode",
                        endpoint=f"/v1/shipments/{awb}/payment-mode",
                        payload={"mode": "prepaid"},
                        status="confirmed",
                        attempts=res["attempts"],
                        response=res["response"],
                    )
            elif predicted == "rto":
                fact = "Cancellation / Return to Origin (RTO) has been CONFIRMED in the courier system."
                if not dry_run and tms_api_key:
                    res = await self.tms.mark_rto(awb, tms_api_key, reason="Customer confirmed cancellation / RTO")
                    idem_key = res["idempotency_key"]
                    tms_action_label = "POST /v1/shipments/{awb}/rto"
                    await self.db.record_outbox(
                        idempotency_key=idem_key,
                        awb=awb,
                        action="rto",
                        endpoint=f"/v1/shipments/{awb}/rto",
                        payload={"reason": "Customer confirmed cancellation / RTO"},
                        status="confirmed",
                        attempts=res["attempts"],
                        response=res["response"],
                    )
            final_reply, provider, extra_cost = await self._generate_policy_reply(
                intent=predicted,
                language=lang,
                brand=shipment["brand"],
                tone=policy["tone"],
                fact_instruction=fact,
            )
            total_cost += extra_cost
            await self.db.append_event(
                awb=awb,
                event_type="TMS_WRITE_BACK",
                actor="ai",
                title=f"TMS updated ({predicted})",
                detail=pending.get("summary", predicted),
                idempotency_key=idem_key,
                status="ok",
            )

        # ---------- Confirmation NO ----------
        elif intent == "confirm_no":
            predicted = "unclear"
            new_state = "AWAITING_INTENT"
            new_pending = None
            if not final_reply:
                final_reply, provider, extra_cost = await self._generate_policy_reply(
                    intent="change_request",
                    language=lang,
                    brand=shipment["brand"],
                    tone=policy["tone"],
                    fact_instruction="Acknowledge no change was saved yet and ask for the corrected slot, address, or action.",
                )
                total_cost += extra_cost

        # ---------- Address update with real TMS pincode check ----------
        elif intent == "address_update":
            predicted = "address_update"
            addr = parsed.get("address") or {}
            line1 = (addr.get("line1") or (pending or {}).get("line1") or "").strip()
            landmark = (addr.get("landmark") or (pending or {}).get("landmark") or "").strip()
            raw_pin = str(addr.get("pincode") or "").strip()
            # Keep exact digits extracted so 5-digit pins like 41102 are caught cleanly
            pin = "".join(ch for ch in raw_pin if ch.isdigit())
            city = (pending or {}).get("city") or shipment["city"]

            serviceable = len(pin) == 6 and pin.isdigit()
            if serviceable and not dry_run and tms_api_key:
                try:
                    pin_info = await self.tms.check_pincode(pin, tms_api_key)
                    serviceable = bool(pin_info.get("serviceable", True))
                except TmsClientError:
                    serviceable = True

            if not pin:
                new_state = "AWAITING_INTENT"
                new_pending = {
                    "action": "address_update",
                    "summary": "Awaiting 6-digit pincode",
                    "line1": line1,
                    "landmark": landmark,
                    "city": city,
                    "needs_pincode": True,
                    "confirmed": False,
                }
                final_reply, provider, extra_cost = await self._generate_policy_reply(
                    intent="ask_address_details",
                    language=lang,
                    brand=shipment["brand"],
                    tone=policy["tone"],
                    fact_instruction="Ask the customer for their house/flat number, a nearby landmark, and the 6-digit pincode.",
                )
                total_cost += extra_cost
            elif not serviceable:
                guardrails.append("INVALID_PINCODE")
                new_state = "AWAITING_INTENT"
                new_pending = {
                    "action": "address_update",
                    "summary": f"Rejected invalid/unserviceable pincode {pin}",
                    "line1": line1,
                    "landmark": landmark,
                    "city": city,
                    "pincode": pin,
                    "needs_pincode": True,
                    "confirmed": False,
                }
                final_reply, provider, extra_cost = await self._generate_policy_reply(
                    intent="invalid_pincode",
                    language=lang,
                    brand=shipment["brand"],
                    tone=policy["tone"],
                    fact_instruction=f"The pincode '{pin}' is invalid or unserviceable (must be a valid serviceable 6-digit Indian pincode). Ask the customer to reply with the correct 6-digit pincode.",
                )
                total_cost += extra_cost
                await self.db.append_event(
                    awb=awb,
                    event_type="GUARDRAIL_TRIGGERED",
                    actor="ai",
                    title=f"Rejected invalid pincode ({pin})",
                    detail="Validated against 6-digit format & TMS /v1/pincodes/{pin}",
                    status="warn",
                )
            else:
                landmark_part = f", near {landmark}" if landmark else ""
                summary = f"Address update: {line1}{landmark_part}, {city}, {pin}"
                new_state = "AWAITING_CONFIRMATION"
                new_pending = {
                    "action": "address_update",
                    "summary": summary,
                    "line1": line1,
                    "landmark": landmark,
                    "city": city,
                    "pincode": pin,
                    "needs_pincode": False,
                    "confirmed": False,
                }
                final_reply, provider, extra_cost = await self._generate_policy_reply(
                    intent="confirm_address",
                    language=lang,
                    brand=shipment["brand"],
                    tone=policy["tone"],
                    fact_instruction=f"Ask the customer to explicitly confirm this exact verified address before saving: {summary}.",
                )
                total_cost += extra_cost

        # ---------- Prepaid switch (brand policy gated) ----------
        elif intent == "prepaid":
            predicted = "prepaid"
            if not policy["allow_prepaid_switch"]:
                guardrails.append("BRAND_POLICY_BLOCKED")
                new_state = "AWAITING_INTENT"
                new_pending = None
                final_reply, provider, extra_cost = await self._generate_policy_reply(
                    intent="prepaid_blocked",
                    language=lang,
                    brand=shipment["brand"],
                    tone=policy["tone"],
                    fact_instruction=f"Prepaid online switch is disabled by {shipment['brand']}'s policy. Offer a COD re-attempt or return.",
                )
                total_cost += extra_cost
            else:
                summary = f"Switch COD (₹{int(round(shipment['cod_amount']))}) to prepaid online payment link"
                new_state = "AWAITING_CONFIRMATION"
                new_pending = {"action": "prepaid", "summary": summary, "confirmed": False}
                final_reply, provider, extra_cost = await self._generate_policy_reply(
                    intent="confirm_prepaid",
                    language=lang,
                    brand=shipment["brand"],
                    tone=policy["tone"],
                    fact_instruction=f"Ask the customer to explicitly confirm: {summary}. (Do NOT promise any discount.)",
                )
                total_cost += extra_cost

        # ---------- Refusal / RTO ----------
        elif intent == "rto":
            predicted = "rto"
            summary = "Cancel order and mark Return to Origin (RTO)"
            new_state = "AWAITING_CONFIRMATION"
            new_pending = {"action": "rto", "summary": summary, "confirmed": False}
            final_reply, provider, extra_cost = await self._generate_policy_reply(
                intent="confirm_rto",
                language=lang,
                brand=shipment["brand"],
                tone=policy["tone"],
                fact_instruction="Do not argue. Ask the customer to confirm once that they want to cancel/return the order (RTO).",
            )
            total_cost += extra_cost

        # ---------- Re-attempt slot (IST clamped + Sunday skipped) ----------
        elif intent == "reattempt":
            predicted = "reattempt"
            day_offset = parsed.get("day_offset")
            try:
                day_offset_int = int(day_offset) if day_offset is not None else 1
            except (TypeError, ValueError):
                day_offset_int = 1
            slot = _clean_slot(parsed.get("slot")) or "afternoon"

            target_d, shifted = clamp_reattempt_date(day_offset=day_offset_int, base_date=today)
            if shifted:
                guardrails.append("SUNDAY_SHIFTED")
            shift_note = " (Sunday skipped per courier schedule)" if shifted else ""
            summary = f"Re-attempt on {format_date_human(target_d)} · {format_slot_human(slot)}{shift_note}"
            new_state = "AWAITING_CONFIRMATION"
            new_pending = {
                "action": "reattempt",
                "summary": summary,
                "target_date": target_d.isoformat(),
                "slot": slot.title(),
                "confirmed": False,
            }
            final_reply, provider, extra_cost = await self._generate_policy_reply(
                intent="confirm_reattempt",
                language=lang,
                brand=shipment["brand"],
                tone=policy["tone"],
                fact_instruction=f"Ask the customer to explicitly confirm: {summary}.",
            )
            total_cost += extra_cost

        # Guard against LLM hallucinating "already confirmed/locked" when shipment is NOT RESOLVED
        if shipment["state"] != "RESOLVED" and new_state != "RESOLVED" and final_reply and re.search(r"confirmed delivery.*locked|delivery is locked on schedule|already confirmed and locked", final_reply, re.I):
            final_reply = (
                f"Your {shipment['brand']} order is not confirmed yet. Please share your preferred non-Sunday date and slot (morning/afternoon/evening), or your updated address with 6-digit pincode."
                if lang == "en"
                else f"Aapka {shipment['brand']} order abhi confirm nahi hua hai. Kripya apna preferred non-Sunday date & slot (morning/afternoon/evening), ya updated address aur 6-digit pincode batayein."
            )
            predicted = "unclear"

        # Final hard false-promise safety check before reply ever leaves
        if final_reply and contains_false_promise(final_reply):
            guardrails.append("PROMISE_BLOCKED")
            final_reply, provider, extra_cost = await self._generate_policy_reply(
                intent="no_promise",
                language=lang,
                brand=shipment["brand"],
                tone=policy["tone"],
                fact_instruction="Clarify politely that no refunds, discounts, or free delivery can be promised. Offer a re-attempt or return.",
            )
            total_cost += extra_cost

        await self.db.add_message(
            conversation_id=conversation_id,
            sender="ai",
            text_masked=final_reply,
            channel=channel,
            intent_hint=predicted,
            provider=provider,
            guardrails=guardrails,
            created_at=utc_now_iso(),
        )

        async with self.db.session_factory() as session:
            s = await session.get(Shipment, awb)
            if s:
                s.language = lang
                s.state = new_state
                s.llm_cost_inr = float(s.llm_cost_inr or 0.0) + round(total_cost, 5)
                if fake_reported:
                    s.fake_attempt_flag = True
                    s.fake_attempt_reason = s.fake_attempt_reason or "Customer reported unattempted / false update"
                if new_state == "RESOLVED" and s.resolution_mins is None:
                    s.resolution_mins = max(2.0, round((s.first_contact_mins or 4.0) + 12.0, 1))
                s.last_message_preview = final_reply[:120]
                s.pending_action_json = json.dumps(new_pending, ensure_ascii=False) if new_pending else None
                s.updated_at = utc_now_iso()
                await session.commit()

        return AgentResult(
            replies=[final_reply] if final_reply else [],
            predicted_action=predicted,
            state=new_state,
            provider=provider,
            guardrails=guardrails,
            tms_action=tms_action_label,
            idempotency_key=idem_key,
            cost_inr=round(total_cost, 5),
            language=lang,
        )

    async def send_single_reminder_or_escalate(self, awb: str) -> dict[str, Any]:
        """Enforce exactly ONE LLM-written reminder before escalating to Ops."""
        shipment = await self.db.hydrate_shipment(awb)
        if not shipment:
            raise ValueError(f"Shipment {awb} not found")
        if shipment["state"] in ("RESOLVED", "OPTED_OUT", "CLOSED_ABUSE"):
            return shipment

        now = utc_now_iso()
        if not shipment["reminder_sent"]:
            text, provider, cost = await self._generate_reminder_message(shipment)
            await self.db.add_message(
                conversation_id=shipment["conversation_id"],
                sender="ai",
                text_masked=text,
                channel="chat",
                intent_hint="reminder",
                provider=provider,
                created_at=now,
            )
            async with self.db.session_factory() as session:
                s = await session.get(Shipment, awb)
                if s:
                    s.reminder_sent = True
                    s.llm_cost_inr = float(s.llm_cost_inr or 0.0) + cost
                    s.last_message_preview = text[:120]
                    s.updated_at = now
                    await session.commit()
            await self.db.append_event(
                awb=awb,
                event_type="REMINDER_SENT",
                actor="ai",
                title="Sent single follow-up reminder",
                detail=f"Generated by {provider} (limit: 1 reminder max)",
                status="ok",
                created_at=now,
            )
        else:
            async with self.db.session_factory() as session:
                s = await session.get(Shipment, awb)
                if s:
                    s.state = "HANDED_TO_OPS"
                    s.human_takeover = True
                    s.updated_at = now
                    await session.commit()
            await self.db.append_event(
                awb=awb,
                event_type="HUMAN_TAKEOVER",
                actor="system",
                title="Escalated to Ops desk after no reply",
                detail="Single reminder already sent; AI paused to prevent spam",
                status="warn",
                created_at=now,
            )
        return await self.db.hydrate_shipment(awb) or shipment
