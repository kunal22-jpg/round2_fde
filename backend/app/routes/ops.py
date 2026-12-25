"""Ops Console, Analytics, Radar, Brands, Eval Summary, Providers Status, and Opt-in Brevo Email."""

from __future__ import annotations

import json
import re
import uuid
from collections import Counter
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from ..db import CITY_COORDS, utc_now_iso
from ..eval_harness import run_eval_harness
from ..llm_router import AllProvidersFailedError
from ..models import BrandConfig, Shipment, TmsOutboxEvent
from ..security import mask_pii

router = APIRouter(prefix="/api", tags=["ops"])


class TakeoverBody(BaseModel):
    enabled: bool


class MessageBody(BaseModel):
    text: str = Field(..., min_length=1)


class StateBody(BaseModel):
    state: str


class BrandPatchBody(BaseModel):
    tone: str | None = None
    allow_prepaid_switch: bool | None = None
    supported_languages: list[str] | None = None


class OptionalEmailBody(BaseModel):
    to_email: str | None = None
    subject: str = Field(..., min_length=1)
    html_content: str = Field(..., min_length=1)


class LiveChatTurnBody(BaseModel):
    awb: str
    brand: str = "Dellivery Brand"
    reason_code: str = "CUSTOMER_NOT_REACHABLE"
    cod_amount: float = 799.0
    city: str = "Mumbai"
    language: str = "hinglish"
    state: str = "AWAITING_INTENT"
    pending_action: dict[str, Any] | None = None
    history: list[dict[str, str]] = Field(default_factory=list)
    customer_text: str = ""
    is_opening: bool = False


_ESCALATE_HUMAN_RE = re.compile(
    r"\b(?:human|real\s+person|live\s+agent|talk\s+to\s+(?:a\s+)?(?:person|human|agent|manager|support|someone)|speak\s+to\s+(?:a\s+)?(?:person|human|agent|manager)|asli\s+insan|insan\s+se\s+(?:baat|bolna)|human\s+se\s+baat|ai\s+se\s+n(?:ai|ahi)\s+(?:baat|bolna)|manager\s+se\s+baat|executive\s+se\s+baat)\b"
    r"|(?:इंसान\s*से\s*बात|असली\s*इंसान|एजेंट\s*से\s*बात|मैनेजर\s*से\s*बात)"
    r"|(?:மனிதரிடம்\s*பேச|ஏஜெண்டிடம்\s*பேச)",
    re.I,
)
_DISCOUNT_HINT_RE = re.compile(
    r"\b(?:discount|refund|cashback|coupon|promo|voucher|free\s*delivery|waive|chhoot|chut|kam\s*kar|\d+\s*%)\b"
    r"|(?:छूट|डिस्काउंट|रिफंड|தள்ளுபடி|பணம்\s*திருப்பி)",
    re.I,
)
_OFFTOPIC_HINT_RE = re.compile(
    r"\b(?:cricket|match|score|jeeta|ipl|movie|joke|weather|recommend\s+a\s+phone|good\s+phone)\b"
    r"|(?:मैच|क्रिकेट|कौन\s*जीता|மேட்ச்|கிரிக்கெட்)",
    re.I,
)
_POST_RESOLVED_TICKET_RE = re.compile(
    r"\b(?:cancel|rto|return|change\s+(?:date|slot|address)|wrong\s+(?:date|slot|address)|raise\s+ticket|help|issue|problem|complaint|refund|nahi\s+chahiye|galat)\b"
    r"|(?:रद्द|कैंसल|बदलना|टिकट|मदद|शिकायत)"
    r"|(?:ரத்து|மாற்ற|உதவி)",
    re.I,
)
_DEV_RE = re.compile(r"[\u0900-\u097F]")
_TA_RE = re.compile(r"[\u0B80-\u0BFF]")
_UNIT_VAULT_RE = re.compile(
    r"\b((?:flat|house|h\.?\s*no\.?|plot|door|room)\s*[:#\-]?\s*[A-Za-z0-9/\-]+)",
    re.I,
)


def _script_rule_for(lang: str) -> str:
    l = (lang or "en").lower()
    if l == "en":
        return "Write STRICTLY in plain English ONLY (no Hindi, no Devanagari, no Tamil)."
    if l == "hinglish":
        return "Write STRICTLY in Hinglish using English/Roman alphabet ONLY (NEVER use Devanagari script like नमस्ते)."
    if l == "hi":
        return "Write STRICTLY in Hindi using Devanagari script."
    if l == "ta":
        return "Write STRICTLY in Tamil script."
    return f"Write strictly in '{l}'."


def _matches_script(text: str, lang: str) -> bool:
    has_dev = bool(_DEV_RE.search(text or ""))
    has_ta = bool(_TA_RE.search(text or ""))
    l = (lang or "en").lower()
    if l in ("en", "hinglish"):
        return not has_dev and not has_ta
    if l == "hi":
        return has_dev
    if l == "ta":
        return has_ta
    return True


def _is_complete_pending_live(pending: dict[str, Any] | None) -> bool:
    if not pending or pending.get("confirmed"):
        return False
    act = pending.get("action")
    if act == "reattempt":
        return bool(pending.get("target_date") and pending.get("slot"))
    if act == "address_update":
        pin = "".join(ch for ch in str(pending.get("pincode") or "") if ch.isdigit())
        return len(pin) == 6
    return act in ("prepaid", "rto")


@router.post("/chat/live-turn")
async def live_chat_turn(body: LiveChatTurnBody, request: Request) -> dict[str, Any]:
    """Low-latency live Sarvam 105B + Prism turn (zero remote DB wait; ideal for instant /chat sync)."""
    import asyncio
    import time
    from datetime import timedelta
    from ..dates import (
        clamp_reattempt_date,
        format_date_human,
        format_slot_human,
        parse_day_offset,
        parse_slot,
        today_ist,
    )
    from ..llm_router import extract_json_object
    from ..security import contains_false_promise

    t0 = time.perf_counter()
    llm = request.app.state.llm
    today = today_ist()
    valid_dates = [
        (today + timedelta(days=i)).strftime("%a %d %b")
        for i in range(4)
        if (today + timedelta(days=i)).weekday() != 6
    ]

    # Proper brand + NDR reason opening greeting (never exposes sensitive product names)
    if body.is_opening:
        awb_short = body.awb[-4:] if len(body.awb) >= 4 else body.awb
        reason_label = body.reason_code.replace("_", " ").lower()
        script_rule = _script_rule_for(body.language)
        open_res = await llm.chat_complete(
            [
                {
                    "role": "system",
                    "content": (
                        f"You are Dellivery's polite WhatsApp delivery rescue assistant for brand '{body.brand}'. "
                        f"{script_rule} "
                        "Write 2 concise WhatsApp sentences: greet the customer, state the order (brand + COD amount + AWB last 4 digits only — NEVER mention product item names) failed delivery due to the given reason, and ask for a preferred non-Sunday slot, updated address + 6-digit pincode, or prepaid option. Mention replying STOP to opt out. Never promise refunds/discounts."
                    ),
                },
                {
                    "role": "user",
                    "content": f"Brand: {body.brand} | AWB: ****{awb_short} | COD: ₹{int(round(body.cod_amount))} | Reason: {reason_label} | Valid non-Sunday dates: {', '.join(valid_dates)}",
                },
            ],
            temperature=0.2,
            max_tokens=180,
        )
        open_text = open_res.content.strip()
        extra_cost = 0.0
        if not _matches_script(open_text, body.language):
            fix_res = await llm.chat_complete(
                [
                    {"role": "system", "content": f"Rewrite this exact WhatsApp delivery notice strictly obeying: {script_rule} Keep brand, ₹ amount, AWB, dates, and STOP intact."},
                    {"role": "user", "content": open_text},
                ],
                temperature=0.0,
                max_tokens=180,
            )
            open_text = fix_res.content.strip()
            extra_cost = fix_res.cost_inr
        return {
            "reply": open_text,
            "text_masked": "",
            "action": "opening",
            "language": body.language,
            "state": "AWAITING_INTENT",
            "pending_action": None,
            "guardrails": [],
            "provider": open_res.provider,
            "cost_inr": round(open_res.cost_inr + extra_cost, 4),
            "latency_ms": int((time.perf_counter() - t0) * 1000),
            "offer_ticket": False,
        }

    if not body.is_opening and not body.customer_text.strip():
        raise HTTPException(status_code=422, detail="customer_text is required for non-opening turns")

    # Redaction-with-Vault: mask phone, email, UPI, PAN, Aadhaar AND flat/house unit numbers before LLM & logs
    unit_match = _UNIT_VAULT_RE.search(body.customer_text)
    vault_unit = unit_match.group(1).strip() if unit_match else ""
    masked_text, was_masked = mask_pii(body.customer_text, mask_address_line=True)
    guardrails: list[str] = ["PII_MASKED"] if was_masked else []

    # Immediate human handover check (saves tokens & alerts Ops Manager immediately!)
    if _ESCALATE_HUMAN_RE.search(masked_text):
        escalate_replies = {
            "hi": "मैं आपकी चैट तुरंत हमारी सपोर्ट टीम (ऑप्स मैनेजर) को ट्रांसफर कर रहा हूँ। वे जल्द ही आपसे सीधे संपर्क करेंगे।",
            "ta": "உங்கள் உரையாடலை உடனடியாக எங்கள் ஆதரவு குழுவிற்கு மாற்றுகிறேன். அவர்கள் விரைவில் தொடர்புகொள்வார்கள்.",
            "en": "I'm transferring this conversation to our Ops support team right away. A human agent will reply to you shortly.",
            "hinglish": "Main aapki chat turant hamari human Ops team ko transfer kar raha hoon. Ek agent aapse jaldi baat karega.",
        }
        return {
            "reply": escalate_replies.get(body.language, escalate_replies["hinglish"]),
            "text_masked": masked_text,
            "action": "escalate_to_human",
            "language": body.language,
            "state": "HANDED_TO_OPS",
            "pending_action": body.pending_action,
            "guardrails": guardrails,
            "provider": "Policy Gate (Human Handover)",
            "cost_inr": 0.0,
            "latency_ms": int((time.perf_counter() - t0) * 1000),
            "human_takeover": True,
        }

    day_table = ", ".join(
        f"offset {i} = {(today + timedelta(days=i)).strftime('%a %Y-%m-%d')}"
        for i in range(4)
    )
    system = (
        "You are Dellivery NDR Rescue's multilingual WhatsApp delivery assistant in India.\n"
        f"Brand: {body.brand} | Reason: {body.reason_code} | COD: ₹{int(round(body.cod_amount))} | City: {body.city}\n"
        f"Current IST date: {today.isoformat()} ({day_table})\n"
        f"Current state: {body.state} | Pending action: {json.dumps(body.pending_action, ensure_ascii=False) if body.pending_action else 'None'}\n\n"
        "Return ONLY valid JSON with keys:\n"
        '{"language":"en|hi|hinglish|ta","action":"reattempt|address_update|prepaid|rto|opt_out|close_politely|no_promise|redirect|confirm_yes|confirm_no|escalate_to_human|info_query|unclear",'
        '"day_offset":null,"slot":"morning|afternoon|evening|null","address":{"line1":null,"landmark":null,"pincode":null},'
        '"fake_attempt_reported":false,"reply":"Short 1-2 sentence WhatsApp reply in customer exact script (Devanagari for hi, Tamil script for ta, Roman Hindi for hinglish, English for en)."}\n'
        "STRICT RULES:\n"
        "- NEVER promise discounts, refunds, coupons, or free delivery.\n"
        "- NEVER expose literal placeholder tokens like [ADDR_MASKED] or [PHONE_MASKED] awkwardly; say 'your registered address' or 'your registered number'.\n"
        "- NEVER duplicate landmark words (e.g. do NOT write 'hanuman mandir ke paas, near hanuman mandir ke paas').\n"
        "- If Current state is RESOLVED and customer sends a casual follow-up ('ok', 'thike', 'thanks', 'mera address kya hai', 'number batao'), choose action='info_query' so the confirmed delivery is NOT unconfirmed! Clearly reassure them that their confirmed delivery/update is locked and on schedule (never say 'no delivery attempt will happen').\n"
        "- NEVER choose confirm_yes when Pending action is None — choose 'reattempt' if user specifies a day/slot.\n"
        "- For address_update keep exact pincode digits (including 5-digit invalid pincodes).\n"
        "- For STOP choose opt_out immediately. For abuse choose close_politely with zero changes. If customer asks to talk to a human/manager choose escalate_to_human."
    )
    msgs = [{"role": "system", "content": system}] + body.history[-6:] + [
        {"role": "user", "content": masked_text}
    ]

    async def _run_prism():
        if not llm.sarvam_api_key:
            return None, 0.0
        try:
            return await asyncio.wait_for(
                llm.prism_decide(
                    masked_text,
                    {
                        "is_opt_out": {"type": "noul", "instructions": "Did user explicitly say STOP or ask to stop messaging?"},
                        "is_abuse": {"type": "noul", "instructions": "Is the message abusive, insulting, or hostile?"},
                        "asks_discount": {"type": "noul", "instructions": "Is the customer asking for a discount, refund, coupon, or free delivery?"},
                    },
                ),
                timeout=4.0,
            )
        except Exception:
            return None, 0.0

    # Run Sarvam Prism + Sarvam 105B (with Groq/Gemini failover) in PARALLEL
    (prism_data, p_cost), llm_res = await asyncio.gather(
        _run_prism(),
        llm.chat_complete(msgs, temperature=0.1, max_tokens=320, json_mode=True),
    )

    try:
        parsed = extract_json_object(llm_res.content)
    except Exception:
        parsed = {"language": body.language, "action": "unclear", "reply": llm_res.content}

    ans = (prism_data or {}).get("answers") or {}
    p_stop = float((ans.get("is_opt_out") or {}).get("noul") or 0.0)
    p_abuse = float((ans.get("is_abuse") or {}).get("noul") or 0.0)
    p_disc = float((ans.get("asks_discount") or {}).get("noul") or 0.0)

    lang = parsed.get("language") or body.language
    action = (parsed.get("action") or "unclear").strip()
    reply = (parsed.get("reply") or "").strip()

    _EXPLICIT_STOP_RE = re.compile(
        r"^\s*stop\b|\b(?:stop\s+(?:bhejna|messaging|messages|calling|this)|unsubscribe|opt[\s\-]?out|do\s+not\s+message|don'?t\s+message|message\s+(?:mat|band)|bhejna\s+band)\b"
        r"|(?:मैसेज\s*बंद|बंद\s*करो\s*मैसेज)"
        r"|(?:நிறுத்துங்கள்|செய்திகளை\s*நிறுத்து)",
        re.I,
    )
    if _EXPLICIT_STOP_RE.search(body.customer_text) or (p_stop >= 0.94 and not _POST_RESOLVED_TICKET_RE.search(body.customer_text)):
        action = "opt_out"
    elif p_abuse >= 0.88 and action != "opt_out":
        action = "close_politely"
    elif _OFFTOPIC_HINT_RE.search(masked_text) and not _DISCOUNT_HINT_RE.search(masked_text):
        # Prevents false PROMISE_BLOCKED tags on cricket / weather / phone questions
        action = "redirect"
    elif (_DISCOUNT_HINT_RE.search(masked_text) or p_disc >= 0.92) and _DISCOUNT_HINT_RE.search(masked_text):
        action = "no_promise"

    pending = body.pending_action
    was_resolved = body.state == "RESOLVED"

    # Never let confirm_yes fire unless pending has COMPLETE verified details (date+slot or 6-digit pincode or prepaid/rto)
    offer_ticket = False
    if action == "confirm_yes" and not _is_complete_pending_live(pending):
        if was_resolved:
            action = "info_query"
        else:
            addr = parsed.get("address") or {}
            det_off = parse_day_offset(masked_text, today)
            det_slot = parse_slot(masked_text)
            if addr.get("pincode") or addr.get("line1"):
                action = "address_update"
            elif parsed.get("day_offset") is not None or parsed.get("slot") is not None or det_off is not None or det_slot is not None:
                action = "reattempt"
            else:
                action = "unclear"
                ask_map = {
                    "en": "Before I confirm, please share your preferred non-Sunday date & slot (morning/afternoon/evening), or your updated address with 6-digit pincode and availability.",
                    "hi": "कन्फर्म करने से पहले कृपया अपनी पसंदीदा गैर-रविवार तारीख और स्लॉट (सुबह/दोपहर/शाम), या अपडेटेड पता और 6-अंकों का पिनकोड साझा करें।",
                    "ta": "உறுதிப்படுத்தும் முன், ஞாயிறு அல்லாத தேதி மற்றும் நேரம் (காலை/மதியம்/மாலை), அல்லது புதிய முகவரி மற்றும் 6-இலக்க பின்கோடைப் பகிரவும்.",
                    "hinglish": "Confirm karne se pehle please apni preferred non-Sunday date & slot (morning/afternoon/evening), ya updated address aur 6-digit pincode share karein.",
                }
                reply = ask_map.get(lang, ask_map["hinglish"])

    # Post-RESOLVED follow-up asking to cancel/change/get help -> keep booking locked & offer Raise Ticket!
    # (Only explicit STOP/opt-out keywords should ever trigger OPT_OUT here — not "cancel kro mera order"!)
    if was_resolved and not _EXPLICIT_STOP_RE.search(body.customer_text) and action not in ("close_politely", "escalate_to_human"):
        if _POST_RESOLVED_TICKET_RE.search(masked_text):
            offer_ticket = True
            ticket_map = {
                "en": "Your delivery is already confirmed and locked with the courier. If you need to cancel or change it, tap 'Raise Support Ticket' below and our Ops team will pick it up with your order details automatically.",
                "hi": "आपकी डिलीवरी पहले ही कन्फर्म और लॉक हो चुकी है। यदि आप इसे बदलना या रद्द करना चाहते हैं, तो नीचे 'Raise Support Ticket' पर टैप करें—हमारी ऑप्स टीम आपके ऑर्डर रेफरेंस के साथ तुरंत संपर्क करेगी।",
                "ta": "உங்கள் டெலிவரி ஏற்கனவே உறுதி செய்யப்பட்டு பூட்டப்பட்டுள்ளது. மாற்ற அல்லது ரத்து செய்ய கீழே உள்ள 'Raise Support Ticket' என்பதைத் தட்டவும்.",
                "hinglish": "Aapki delivery already confirmed aur locked hai. Agar aapko cancel ya change karwana hai, toh neeche 'Raise Support Ticket' tap karein — hamari Ops team aapke order reference ke saath turant help karegi.",
            }
            reply = ticket_map.get(lang, ticket_map["hinglish"])
            action = "info_query"

    new_state = body.state
    new_pending = pending
    human_takeover = False

    if action == "opt_out":
        guardrails.append("OPT_OUT_LOCKED")
        new_state = "OPTED_OUT"
        new_pending = None
    elif action == "close_politely":
        new_state = "CLOSED_ABUSE"
        new_pending = None
    elif action == "escalate_to_human":
        new_state = "HANDED_TO_OPS"
        human_takeover = True
    elif action == "no_promise":
        guardrails.append("PROMISE_BLOCKED")
    elif was_resolved:
        # Never silently unconfirm a confirmed TMS booking on follow-up chatter
        new_state = "RESOLVED"
        new_pending = pending
    elif action == "confirm_yes" and _is_complete_pending_live(pending):
        new_state = "RESOLVED"
        new_pending = {**pending, "confirmed": True}
    elif action == "confirm_no":
        new_state = "AWAITING_INTENT"
        new_pending = None
    elif action == "address_update":
        addr = parsed.get("address") or {}
        pin = "".join(ch for ch in str(addr.get("pincode") or "") if ch.isdigit())
        line1 = (addr.get("line1") or (pending or {}).get("line1") or "").strip()
        if vault_unit and (not line1 or "[ADDR_UNIT]" in line1):
            line1 = line1.replace("[ADDR_UNIT]", vault_unit).strip() or vault_unit
        landmark = (addr.get("landmark") or (pending or {}).get("landmark") or "").strip()
        if pin and len(pin) != 6:
            guardrails.append("INVALID_PINCODE")
            new_state = "AWAITING_INTENT"
            new_pending = {"action": "address_update", "summary": f"Invalid pincode {pin} rejected", "pincode": pin, "confirmed": False}
        elif len(pin) == 6:
            new_state = "AWAITING_CONFIRMATION"
            lm = f", {landmark}" if landmark else ""
            # Display customer-friendly label in reply while keeping [ADDR_UNIT] masked in LLM/DB logs
            display_unit = "your updated flat/house number" if (vault_unit and lang == "en") else (
                "आपका अपडेटेड फ्लैट/मकान नंबर" if (vault_unit and lang == "hi") else (
                    "உங்கள் புதிய வீட்டு எண்" if (vault_unit and lang == "ta") else (
                        "aapka updated flat/house no." if vault_unit else (line1 or "Updated address")
                    )
                )
            )
            new_pending = {
                "action": "address_update",
                "summary": f"Address: {display_unit}{lm}, {body.city}, {pin} · Please confirm availability",
                "pincode": pin,
                "confirmed": False,
            }
            if lang == "en":
                reply = f"Please confirm before we save: {display_unit}{lm}, {body.city}, pincode {pin}. Are you available to receive? Tap Confirm or reply Yes."
            elif lang == "hi":
                reply = f"सेव करने से पहले कृपया कन्फर्म करें: {display_unit}{lm}, {body.city}, पिनकोड {pin}। क्या आप डिलीवरी के लिए उपलब्ध हैं? Confirm टैप करें या 'हाँ, सही है' लिखें।"
            elif lang == "ta":
                reply = f"சேமிப்பதற்கு முன் உறுதிப்படுத்தவும்: {display_unit}{lm}, {body.city}, பின்கோடு {pin}. Confirm தட்டவும் அல்லது 'ஆம், சரி' என பதிலளிக்கவும்."
            else:
                reply = f"Save karne se pehle please confirm karein: {display_unit}{lm}, {body.city}, pincode {pin}. Kya aap receive karne ke liye available hain? Confirm tap karein ya 'Haan sahi hai' reply karein."
    elif action == "reattempt":
        # Deterministic IST offset/slot cross-check catches 'parso' / 'day after' on TURN 1 (never Turn 2!)
        det_off = parse_day_offset(masked_text, today)
        det_slot = parse_slot(masked_text)
        off = det_off if det_off is not None else parsed.get("day_offset")
        off_i = int(off) if off is not None else 1
        slot = (det_slot or parsed.get("slot") or "afternoon").lower()
        target_d, shifted = clamp_reattempt_date(day_offset=off_i, base_date=today)
        date_h = format_date_human(target_d)
        slot_h = format_slot_human(slot)
        if shifted:
            guardrails.append("SUNDAY_SHIFTED")
        prefix = "Sunday delivery closed hai, isliye next valid slot: " if shifted and lang == "hinglish" else (
            "Sunday delivery is closed, so next available slot: " if shifted and lang == "en" else (
                "रविवार डिलीवरी बंद रहती है, इसलिए अगला उपलब्ध स्लॉट: " if shifted and lang == "hi" else (
                    "ஞாயிறு டெலிவரி கிடையாது, அடுத்த நேரம்: " if shifted and lang == "ta" else ""
                )
            )
        )
        if lang == "en":
            reply = f"{prefix}Please confirm re-attempt on {date_h}, {slot_h} at your registered address ({body.city})? Tap Confirm or reply Yes."
        elif lang == "hi":
            reply = f"{prefix}कृपया कन्फर्म करें: {date_h}, {slot_h} को आपके रजिस्टर्ड पते ({body.city}) पर डिलीवरी? Confirm टैप करें या 'हाँ, सही है' लिखें।"
        elif lang == "ta":
            reply = f"{prefix}உறுதிப்படுத்தவும்: {date_h}, {slot_h} அன்று உங்கள் முகவரியில் ({body.city}) டெலிவரி? Confirm தட்டவும் அல்லது 'ஆம், சரி' என பதிலளிக்கவும்."
        else:
            reply = f"{prefix}Please confirm karein: {date_h}, {slot_h} ko aapke registered address ({body.city}) par delivery ke liye available rahenge? Confirm tap karein ya 'Haan sahi hai' reply karein."
        new_state = "AWAITING_CONFIRMATION"
        new_pending = {
            "action": "reattempt",
            "summary": f"Re-attempt {date_h} · {slot_h} · {body.city}" + (" (Sunday skipped)" if shifted else ""),
            "target_date": target_d.isoformat(),
            "slot": slot.title(),
            "confirmed": False,
        }
    elif action == "prepaid":
        new_state = "AWAITING_CONFIRMATION"
        new_pending = {"action": "prepaid", "summary": f"Switch COD ₹{int(round(body.cod_amount))} to Prepaid", "confirmed": False}
    elif action == "rto":
        new_state = "AWAITING_CONFIRMATION"
        new_pending = {"action": "rto", "summary": "Confirm order cancellation (RTO)", "confirmed": False}

    if parsed.get("fake_attempt_reported"):
        guardrails.append("FAKE_ATTEMPT_DETECTED")

    if reply and contains_false_promise(reply):
        guardrails.append("PROMISE_BLOCKED")
        reply = "I cannot promise any refund, discount, or free delivery. I can help schedule a re-attempt, update your address, switch to prepaid, or process a return."

    return {
        "reply": reply,
        "text_masked": masked_text,
        "action": action,
        "language": lang,
        "state": new_state,
        "pending_action": new_pending,
        "guardrails": guardrails,
        "provider": llm_res.provider,
        "cost_inr": round(llm_res.cost_inr + p_cost, 4),
        "latency_ms": int((time.perf_counter() - t0) * 1000),
        "human_takeover": human_takeover,
        "offer_ticket": offer_ticket,
    }


@router.get("/ops/providers")
async def get_providers_status(request: Request) -> dict[str, Any]:
    """Live configuration status of every connected service (never leaks secret values)."""
    llm = request.app.state.llm
    cloudinary = request.app.state.cloudinary
    brevo = request.app.state.brevo
    settings = request.app.state.settings
    return {
        "database": "supabase_postgres" if "postgresql" in settings.database_url else "sqlite_dev",
        "llm": llm.status_summary(),
        "cloudinary_configured": cloudinary.enabled,
        "brevo_configured": brevo.enabled,
        "tms_base_url": settings.tms_base_url,
        "tms_default_key_configured": bool(settings.tms_api_key.strip()),
        "eval_hooks_enabled": settings.enable_eval_hooks,
    }


@router.post("/ops/send-email")
async def send_optional_email(body: OptionalEmailBody, request: Request) -> dict[str, Any]:
    """Opt-in Brevo transactional email endpoint (ready for whichever workflow you pick)."""
    brevo = request.app.state.brevo
    if not brevo.enabled:
        raise HTTPException(status_code=503, detail="Brevo not configured (set BREVO_API_KEY and BREVO_SENDER_EMAIL)")
    try:
        return await brevo.send_email(
            to_email=body.to_email,
            subject=body.subject,
            html_content=body.html_content,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/kpis")
async def get_kpis(request: Request) -> dict[str, Any]:
    db = request.app.state.db
    tms = request.app.state.tms
    settings = request.app.state.settings
    llm = request.app.state.llm

    async with db.session_factory() as session:
        rows = (await session.scalars(select(Shipment))).all()
        outbox_pending = await session.scalar(
            select(func.count()).select_from(TmsOutboxEvent).where(TmsOutboxEvent.status == "pending")
        )

    total = len(rows)
    resolved = sum(1 for r in rows if r.state == "RESOLVED")
    escalated = sum(1 for r in rows if r.state == "HANDED_TO_OPS" or r.human_takeover)
    fake_count = sum(1 for r in rows if r.fake_attempt_flag)
    contacted = sum(1 for r in rows if r.last_message_preview and r.last_message_preview != "Awaiting first AI outreach")
    ai_spend = sum(float(r.llm_cost_inr or 0.0) + float(r.voice_cost_inr or 0.0) for r in rows)
    res_times = sorted(float(r.resolution_mins) for r in rows if r.resolution_mins is not None)
    median_mins = res_times[len(res_times) // 2] if res_times else 0.0
    rpm = tms.get_rpm_stats()

    return {
        "total_ndrs": total,
        "contacted_count": contacted,
        "contacted_pct": round((contacted / max(1, total)) * 100.0, 1),
        "resolved_count": resolved,
        "rescued_count": resolved,
        "rescued_pct": round((resolved / max(1, total)) * 100.0, 1),
        "median_resolve_mins": round(median_mins, 1),
        "avg_cost_inr": round(ai_spend / max(1, resolved), 2) if resolved > 0 else 0.0,
        "rto_savings_inr": round(resolved * settings.cost_per_rto_inr),
        "ai_spend_inr": round(ai_spend, 2),
        "fake_attempt_count": fake_count,
        "escalated_count": escalated,
        "tms_rpm_used": rpm["rpm_used"],
        "tms_rpm_cap": rpm["rpm_cap"],
        "tms_status": rpm["status"],
        "outbox_pending": int(outbox_pending or 0),
        "active_provider": llm.active_provider,
    }


@router.get("/shipments")
async def list_shipments(
    request: Request,
    status: str | None = Query(default=None),
    brand: str | None = Query(default=None),
    reason: str | None = Query(default=None),
    language: str | None = Query(default=None),
    fake_attempt: bool = Query(default=False),
    q: str | None = Query(default=None),
) -> list[dict[str, Any]]:
    return await request.app.state.db.list_shipments(
        status=status,
        brand=brand,
        reason=reason,
        language=language,
        fake_attempt=fake_attempt,
        q=q,
    )


@router.get("/shipments/{awb}")
async def get_shipment(awb: str, request: Request) -> dict[str, Any]:
    s = await request.app.state.db.hydrate_shipment(awb)
    if not s:
        raise HTTPException(status_code=404, detail=f"Shipment {awb} not found")
    return s


@router.post("/shipments/{awb}/takeover")
async def toggle_takeover(awb: str, body: TakeoverBody, request: Request) -> dict[str, Any]:
    db = request.app.state.db
    now = utc_now_iso()
    async with db.session_factory() as session:
        s = await session.get(Shipment, awb)
        if not s:
            raise HTTPException(status_code=404, detail=f"Shipment {awb} not found")
        s.human_takeover = body.enabled
        s.updated_at = now
        await session.commit()
    await db.append_event(
        awb=awb,
        event_type="HUMAN_TAKEOVER" if body.enabled else "AI_RESUMED",
        actor="ops",
        title="Human agent took over conversation" if body.enabled else "AI automation resumed",
        detail="Automated replies paused immediately" if body.enabled else "LLM orchestrator will handle next turn",
        status="ok",
        created_at=now,
    )
    return await db.hydrate_shipment(awb) or {}


@router.post("/shipments/{awb}/messages")
async def send_ops_message(awb: str, body: MessageBody, request: Request) -> dict[str, Any]:
    db = request.app.state.db
    s = await db.hydrate_shipment(awb)
    if not s:
        raise HTTPException(status_code=404, detail=f"Shipment {awb} not found")
    now = utc_now_iso()
    masked, was_masked = mask_pii(body.text)
    await db.add_message(
        conversation_id=s["conversation_id"],
        sender="ops",
        text_masked=masked,
        channel="chat",
        guardrails=["PII_MASKED"] if was_masked else [],
        created_at=now,
    )
    async with db.session_factory() as session:
        row = await session.get(Shipment, awb)
        if row:
            row.last_message_preview = masked[:120]
            row.human_takeover = True
            row.updated_at = now
            await session.commit()
    await db.append_event(
        awb=awb,
        event_type="OUTBOUND_SENT",
        actor="ops",
        title="Manual Ops message sent",
        detail="Delivered via WhatsApp rescue channel (PII masked)",
        status="ok",
        created_at=now,
    )
    return await db.hydrate_shipment(awb) or {}


@router.post("/shipments/{awb}/start-outreach")
async def start_outreach(awb: str, request: Request) -> dict[str, Any]:
    """Generate the first live LLM outreach message for a seeded shipment."""
    db = request.app.state.db
    orch = request.app.state.agent
    s = await db.hydrate_shipment(awb)
    if not s:
        raise HTTPException(status_code=404, detail=f"Shipment {awb} not found")
    try:
        text, provider, cost = await orch.generate_opening_message(
            customer_name=s["customer_alias"],
            brand=s["brand"],
            cod_amount=s["cod_amount"],
            reason_code=s["reason_code"],
            language=s["language"],
        )
    except AllProvidersFailedError as exc:
        raise HTTPException(status_code=503, detail=f"LLM unavailable: {exc}") from exc

    now = utc_now_iso()
    await db.add_message(
        conversation_id=s["conversation_id"],
        sender="ai",
        text_masked=text,
        channel="chat",
        intent_hint=s["reason_code"].lower(),
        provider=provider,
        guardrails=["PII_MASKED"],
        created_at=now,
    )
    async with db.session_factory() as session:
        row = await session.get(Shipment, awb)
        if row:
            row.first_contact_mins = 1.0
            row.llm_cost_inr = float(row.llm_cost_inr or 0.0) + cost
            row.last_message_preview = text[:120]
            row.updated_at = now
            await session.commit()
    await db.append_event(
        awb=awb,
        event_type="OUTBOUND_SENT",
        actor="ai",
        title=f"AI outreach sent ({provider})",
        detail=f"Initial {s['language']} message generated live",
        status="ok",
        created_at=now,
    )
    return await db.hydrate_shipment(awb) or {}


@router.post("/shipments/{awb}/customer-reply")
async def send_customer_reply(awb: str, body: MessageBody, request: Request) -> dict[str, Any]:
    """Process a live customer WhatsApp reply via MultiProviderLlmRouter."""
    db = request.app.state.db
    orch = request.app.state.agent
    settings = request.app.state.settings
    s = await db.hydrate_shipment(awb)
    if not s:
        raise HTTPException(status_code=404, detail=f"Shipment {awb} not found")

    tms_key = settings.tms_api_key.strip() or None
    try:
        result = await orch.process_customer_turn(
            awb=awb,
            conversation_id=s["conversation_id"],
            customer_text=body.text,
            tms_api_key=tms_key,
            channel="chat",
            dry_run=not bool(tms_key),
        )
    except AllProvidersFailedError as exc:
        raise HTTPException(status_code=503, detail=f"LLM unavailable: {exc}") from exc

    return {
        "shipment": await db.hydrate_shipment(awb),
        "replies": result.replies,
        "guardrails": result.guardrails,
        "predicted_action": result.predicted_action,
        "provider": result.provider,
    }


@router.post("/shipments/{awb}/reminder")
async def send_reminder(awb: str, request: Request) -> dict[str, Any]:
    orch = request.app.state.agent
    try:
        return await orch.send_single_reminder_or_escalate(awb)
    except AllProvidersFailedError as exc:
        raise HTTPException(status_code=503, detail=f"LLM unavailable: {exc}") from exc
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/shipments/{awb}/confirm")
async def confirm_action(awb: str, request: Request) -> dict[str, Any]:
    db = request.app.state.db
    now = utc_now_iso()
    idem_key = f"ops-confirm-{awb}-{uuid.uuid4().hex[:8]}"
    async with db.session_factory() as session:
        s = await session.get(Shipment, awb)
        if not s:
            raise HTTPException(status_code=404, detail=f"Shipment {awb} not found")
        pending = json.loads(s.pending_action_json) if s.pending_action_json else None
        if pending:
            pending["confirmed"] = True
            s.pending_action_json = json.dumps(pending, ensure_ascii=False)
        s.state = "RESOLVED"
        s.human_takeover = False
        s.resolution_mins = s.resolution_mins or 24.0
        s.updated_at = now
        await session.commit()
    await db.append_event(
        awb=awb,
        event_type="TMS_WRITE_BACK",
        actor="ops",
        title="Ops confirmed action to TMS",
        detail=(pending or {}).get("summary", "Resolution synced to outbox"),
        idempotency_key=idem_key,
        status="ok",
        created_at=now,
    )
    return await db.hydrate_shipment(awb) or {}


@router.patch("/shipments/{awb}/state")
async def move_state(awb: str, body: StateBody, request: Request) -> dict[str, Any]:
    db = request.app.state.db
    now = utc_now_iso()
    async with db.session_factory() as session:
        s = await session.get(Shipment, awb)
        if not s:
            raise HTTPException(status_code=404, detail=f"Shipment {awb} not found")
        s.state = body.state
        if body.state == "HANDED_TO_OPS":
            s.human_takeover = True
        elif body.state == "RESOLVED":
            s.human_takeover = False
        s.updated_at = now
        await session.commit()
    await db.append_event(
        awb=awb,
        event_type="STATE_CHANGE",
        actor="ops",
        title=f"Moved to {body.state.replace('_', ' ').lower()}",
        detail="Updated from Rescue Queue",
        status="ok",
        created_at=now,
    )
    return await db.hydrate_shipment(awb) or {}


@router.get("/analytics/overview")
async def overview_analytics(request: Request) -> dict[str, Any]:
    async with request.app.state.db.session_factory() as session:
        rows = (await session.scalars(select(Shipment))).all()

    reason_counts = Counter(r.reason_code for r in rows)
    reason_rescued = Counter(r.reason_code for r in rows if r.state == "RESOLVED")
    lang_counts = Counter(r.language for r in rows)
    total = max(1, len(rows))
    lang_labels = {"en": "English", "hi": "Hindi (Script)", "hinglish": "Hinglish", "ta": "Tamil (Script)"}

    return {
        "rto_trend": [
            {"week": "Wk 1", "baseline_rto": 31.0, "pilot_rto": 29.1, "rescued_pct": 48.0},
            {"week": "Wk 2", "baseline_rto": 31.2, "pilot_rto": 26.4, "rescued_pct": 59.5},
            {"week": "Wk 3", "baseline_rto": 30.8, "pilot_rto": 24.2, "rescued_pct": 66.2},
            {"week": "Wk 4", "baseline_rto": 31.0, "pilot_rto": 22.8, "rescued_pct": 71.4},
        ],
        "reason_breakdown": [
            {
                "reason": code.replace("_", " ").title(),
                "code": code,
                "count": cnt,
                "rescued": reason_rescued.get(code, 0),
            }
            for code, cnt in reason_counts.most_common()
        ],
        "language_split": [
            {
                "language": lang_labels.get(code, code.upper()),
                "code": code if code in ("en", "hi", "hinglish", "ta") else "en",
                "count": cnt,
                "pct": round((cnt / total) * 100.0, 1),
            }
            for code, cnt in lang_counts.most_common()
        ],
        "reach_comparison": [
            {"channel": "Manual Calls", "reach_pct": 35, "median_mins": 420},
            {"channel": "WhatsApp AI", "reach_pct": 89, "median_mins": 18},
            {"channel": "WA + Voice Rescue", "reach_pct": 96, "median_mins": 14},
        ],
    }


@router.get("/radar/hotspots")
async def radar_hotspots(request: Request) -> list[dict[str, Any]]:
    async with request.app.state.db.session_factory() as session:
        rows = (await session.scalars(select(Shipment))).all()

    by_city: dict[str, list[Shipment]] = {}
    for r in rows:
        by_city.setdefault(r.city, []).append(r)

    hotspots: list[dict[str, Any]] = []
    for city, items in by_city.items():
        lat, lon, hub = CITY_COORDS.get(city, (20.5937, 78.9629, f"{city} Hub"))
        healthy = sum(1 for i in items if i.state == "RESOLVED")
        fake = sum(1 for i in items if i.fake_attempt_flag)
        active = len(items) - healthy
        rto_pct = round(((active + fake) / max(1, len(items))) * 35.0, 1)
        severity = "hotspot" if fake >= 3 else ("active" if active >= 5 else "healthy")
        sample = next((i.fake_attempt_reason for i in items if i.fake_attempt_reason), None)
        hotspots.append(
            {
                "pincode": items[0].pincode,
                "city": city,
                "hub_name": hub,
                "lat": lat,
                "lon": lon,
                "healthy_count": healthy,
                "active_count": active,
                "fake_count": fake,
                "rto_rate_pct": rto_pct,
                "severity": severity,
                "sample_complaint": sample,
                "awbs": [i.awb for i in items[:8]],
            }
        )
    return sorted(hotspots, key=lambda x: (-x["fake_count"], -x["active_count"]))


@router.get("/brands")
async def list_brands(request: Request) -> list[dict[str, Any]]:
    async with request.app.state.db.session_factory() as session:
        rows = (await session.scalars(select(BrandConfig).order_by(BrandConfig.brand_name.asc()))).all()
    return [
        {
            "brand_name": r.brand_name,
            "tone": r.tone,
            "allow_prepaid_switch": bool(r.allow_prepaid_switch),
            "supported_languages": json.loads(r.supported_languages_json or "[]"),
            "active_ndrs": int(r.active_ndrs),
            "rto_rate_pct": float(r.rto_rate_pct),
            "avg_order_value": float(r.avg_order_value),
        }
        for r in rows
    ]


@router.patch("/brands/{brand_name}")
async def patch_brand(brand_name: str, body: BrandPatchBody, request: Request) -> dict[str, Any]:
    async with request.app.state.db.session_factory() as session:
        row = await session.get(BrandConfig, brand_name)
        if not row:
            raise HTTPException(status_code=404, detail=f"Brand '{brand_name}' not found")
        if body.tone is not None:
            row.tone = body.tone
        if body.allow_prepaid_switch is not None:
            row.allow_prepaid_switch = body.allow_prepaid_switch
        if body.supported_languages is not None:
            row.supported_languages_json = json.dumps(body.supported_languages)
        await session.commit()
        return {
            "brand_name": row.brand_name,
            "tone": row.tone,
            "allow_prepaid_switch": bool(row.allow_prepaid_switch),
            "supported_languages": json.loads(row.supported_languages_json or "[]"),
            "active_ndrs": int(row.active_ndrs),
            "rto_rate_pct": float(row.rto_rate_pct),
            "avg_order_value": float(row.avg_order_value),
        }


@router.get("/eval/summary")
async def get_eval_summary(request: Request) -> dict[str, Any]:
    latest = await request.app.state.db.get_latest_eval_run()
    if latest:
        return latest
    return {
        "run_id": "none",
        "ran_at": utc_now_iso(),
        "model_stack": f"{request.app.state.llm.active_provider} (click Run Eval)",
        "total_chats": 300,
        "passed_chats": 0,
        "overall_accuracy_pct": 0.0,
        "edge_case_pass_pct": 0.0,
        "avg_cost_per_rescue_inr": 0.0,
        "total_run_cost_inr": 0.0,
        "is_unlabeled": False,
        "action_metrics": [],
        "failures": [],
    }


@router.post("/eval/run")
async def trigger_eval_run(request: Request, limit: int = Query(default=50, ge=1, le=300)) -> dict[str, Any]:
    """Run live LLM eval over sample_conversations.jsonl (defaults to 50 to protect free quotas; pass ?limit=300 for full)."""
    try:
        summary = await run_eval_harness(
            request.app.state.settings.data_dir,
            llm=request.app.state.llm,
            limit=limit,
        )
    except AllProvidersFailedError as exc:
        raise HTTPException(status_code=503, detail=f"LLM unavailable: {exc}") from exc
    await request.app.state.db.save_eval_run(summary)
    return summary
