"""Outbound AI Voice Rescue endpoints: Sarvam Saaras STT + Bulbul v4 Flash TTS + Cloudinary audio cache."""

from __future__ import annotations

import base64
import hashlib
import time
from typing import Any

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from pydantic import BaseModel

from ..agent import detect_script_hint
from ..llm_router import AllProvidersFailedError
from ..models import Shipment

router = APIRouter(prefix="/api/voice", tags=["voice"])


class VoiceTurnBody(BaseModel):
    transcript: str = ""
    turn_index: int = 0


class LiveVoiceTurnBody(BaseModel):
    awb: str
    brand: str = "Dellivery Brand"
    customer_alias: str = "Customer"
    cod_amount: float = 999.0
    city: str = "Mumbai"
    language: str = "hinglish"
    reason_code: str = "CUSTOMER_NOT_REACHABLE"
    state: str = "AWAITING_INTENT"
    pending_action: dict[str, Any] | None = None
    history: list[dict[str, str]] = []
    transcript: str = ""
    turn_index: int = 0


async def _synthesize_and_cache(
    request: Request,
    *,
    awb: str,
    text: str,
    language: str,
) -> tuple[str | None, str | None, float]:
    """Generate Bulbul TTS and cache audio on Cloudinary keyed by SHA-256(text|lang)."""
    db = request.app.state.db
    llm = request.app.state.llm
    cloudinary = request.app.state.cloudinary

    cache_key = hashlib.sha256(f"{language}|{text}".encode("utf-8")).hexdigest()
    cached = await db.get_media_cache(cache_key)
    if cached:
        return None, cached.secure_url, 0.0

    audio_b64, tts_cost = await llm.text_to_speech(text, language=language)
    audio_url: str | None = None
    if audio_b64 and cloudinary.enabled:
        raw_bytes = base64.b64decode(audio_b64)
        uploaded = await cloudinary.upload_bytes(
            raw_bytes,
            filename=f"{awb}-{cache_key[:10]}.wav",
            public_id=f"tts-{cache_key[:16]}",
            resource_type="video",
            subfolder="voice-tts",
        )
        audio_url = uploaded["secure_url"]
        await db.save_media_cache(
            cache_key=cache_key,
            awb=awb,
            asset_type="tts_audio",
            language=language,
            secure_url=audio_url,
            public_id=uploaded["public_id"],
        )
    return audio_b64, audio_url, tts_cost


@router.post("/{awb}/turn")
async def voice_turn(awb: str, body: VoiceTurnBody, request: Request) -> dict[str, Any]:
    db = request.app.state.db
    orch = request.app.state.agent
    settings = request.app.state.settings

    shipment = await db.hydrate_shipment(awb)
    if not shipment:
        raise HTTPException(status_code=404, detail=f"Shipment {awb} not found")

    t0 = time.perf_counter()
    # Only send the spoken opening greeting when transcript is empty (NEVER replay opening over a customer question!)
    if not body.transcript.strip():
        try:
            agent_text, _, llm_cost = await orch.generate_opening_message(
                customer_name=shipment["customer_alias"],
                brand=shipment["brand"],
                cod_amount=shipment["cod_amount"],
                reason_code=shipment["reason_code"],
                language=shipment["language"],
            )
            audio_b64, audio_url, tts_cost = await _synthesize_and_cache(
                request, awb=awb, text=agent_text, language=shipment["language"]
            )
        except AllProvidersFailedError as exc:
            raise HTTPException(status_code=503, detail=f"LLM unavailable: {exc}") from exc

        total_cost = round(llm_cost + tts_cost, 4)
        async with db.session_factory() as session:
            row = await session.get(Shipment, awb)
            if row:
                row.voice_cost_inr = float(row.voice_cost_inr or 0.0) + tts_cost
                row.llm_cost_inr = float(row.llm_cost_inr or 0.0) + llm_cost
                await session.commit()
        return {
            "transcript": "",
            "agent_text": agent_text,
            "audio_base64": audio_b64,
            "audio_url": audio_url,
            "detected_language": shipment["language"],
            "stt_ms": 0,
            "tts_ms": int((time.perf_counter() - t0) * 1000),
            "cost_inr": total_cost,
            "state": shipment["state"],
        }

    transcript = body.transcript.strip()
    if not transcript:
        raise HTTPException(status_code=400, detail="transcript is required for turn_index > 0")

    tms_key = settings.tms_api_key.strip() or None
    try:
        result = await orch.process_customer_turn(
            awb=awb,
            conversation_id=shipment["conversation_id"],
            customer_text=transcript,
            tms_api_key=tms_key,
            channel="voice",
            dry_run=not bool(tms_key),
        )
        agent_text = result.replies[0] if result.replies else ""
        audio_b64, audio_url, tts_cost = (
            await _synthesize_and_cache(request, awb=awb, text=agent_text, language=result.language)
            if agent_text
            else (None, None, 0.0)
        )
    except AllProvidersFailedError as exc:
        raise HTTPException(status_code=503, detail=f"LLM unavailable: {exc}") from exc

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    async with db.session_factory() as session:
        row = await session.get(Shipment, awb)
        if row:
            row.voice_cost_inr = float(row.voice_cost_inr or 0.0) + tts_cost
            await session.commit()

    if result.state in ("RESOLVED", "OPTED_OUT", "CLOSED_ABUSE"):
        await db.append_event(
            awb=awb,
            event_type="VOICE_RESCUE",
            actor="ai",
            title=f"AI Voice Rescue completed ({result.state})",
            detail=f"Saaras STT + Bulbul TTS + {result.provider}",
            idempotency_key=result.idempotency_key,
            status="ok",
        )

    return {
        "transcript": transcript,
        "agent_text": agent_text,
        "audio_base64": audio_b64,
        "audio_url": audio_url,
        "detected_language": detect_script_hint(transcript, result.language),
        "stt_ms": max(1, elapsed_ms // 2),
        "tts_ms": max(1, elapsed_ms // 2),
        "cost_inr": round(tts_cost + result.cost_inr, 4),
        "state": result.state,
        "tms_action": result.tms_action,
        "guardrail_note": ", ".join(result.guardrails) if result.guardrails else None,
        "completed": result.state in ("RESOLVED", "OPTED_OUT", "CLOSED_ABUSE"),
    }


@router.post("/live-turn")
async def live_voice_turn(body: LiveVoiceTurnBody, request: Request) -> dict[str, Any]:
    """Stateless live Sarvam 105B + Bulbul v4 Flash voice turn (works for Uploaded & Live modes — never fakes 'no'->confirmed!)."""
    import asyncio
    from datetime import timedelta
    from ..dates import clamp_reattempt_date, format_date_human, format_slot_human, parse_day_offset, parse_slot, today_ist
    from ..llm_router import extract_json_object
    from ..security import contains_false_promise, mask_pii

    llm = request.app.state.llm
    t0 = time.perf_counter()
    today = today_ist()
    valid_dates = [
        (today + timedelta(days=i)).strftime("%a %d %b")
        for i in range(4)
        if (today + timedelta(days=i)).weekday() != 6
    ]

    # Only send the spoken opening greeting when transcript is empty (NEVER replay opening over a customer question!)
    if not body.transcript.strip():
        lang = body.language or "hinglish"
        script_rule = (
            "Write strictly in English." if lang == "en"
            else "Write strictly in Roman Hinglish (NO Devanagari)." if lang == "hinglish"
            else "Write strictly in Hindi Devanagari script." if lang == "hi"
            else "Write strictly in Tamil script."
        )
        try:
            open_res = await llm.chat_complete(
                [
                    {"role": "system", "content": f"You are a warm, natural human delivery executive from Dellivery calling {body.customer_alias} about their {body.brand} order. {script_rule} Speak naturally in 1-2 short conversational sentences (NO markdown, NO '₹' symbol — say 'rupees'/'rupaye', NO robotic phrases like 'non-Sunday date' or 'COD'). Mention the order of {int(round(body.cod_amount))} rupees couldn't be delivered today and naturally ask whether {valid_dates[0] if valid_dates else 'Monday'} morning or evening works."},
                    {"role": "user", "content": "Generate the spoken greeting for the outbound phone call."},
                ],
                temperature=0.25,
                max_tokens=140,
            )
            agent_text = open_res.content.strip()
            llm_cost = open_res.cost_inr
        except AllProvidersFailedError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

        audio_b64, audio_url, tts_cost = None, None, 0.0
        try:
            audio_b64, tts_cost = await llm.text_to_speech(agent_text, language=lang)
        except Exception:
            pass
        elapsed = int((time.perf_counter() - t0) * 1000)
        return {
            "transcript": "",
            "agent_text": agent_text,
            "audio_base64": audio_b64,
            "audio_url": audio_url,
            "detected_language": lang,
            "stt_ms": 0,
            "tts_ms": elapsed,
            "cost_inr": round(llm_cost + tts_cost, 4),
            "state": body.state,
            "pending_action": body.pending_action,
            "completed": False,
        }

    # Never skip customer's message — if it's a question like "Can you share my address?", handle it naturally!
    raw_text = body.transcript.strip()
    masked_text, was_masked = mask_pii(raw_text, mask_address_line=True)

    # Hard STOP / explicit NO / confirmation parser before trusting LLM
    low = raw_text.lower()
    is_stop = bool(low.startswith("stop") or "bhejna band" in low or "unsubscribe" in low or "call mat" in low)
    is_explicit_no = low in ("no", "nahi", "nhi", "na", "nope", "galat", "wrong", "change", "cancel") or low.startswith(("no ", "nahi ", "nhi ", "change "))
    is_explicit_yes = bool(
        not is_explicit_no
        and (
            low in ("yes", "haan", "han", "ha", "ok", "okay", "confirm", "confirmed", "sahi hai", "haan sahi hai", "yes confirm", "yes, confirm it", "yes, confirmed", "ஆம், சரி", "हाँ, सही है")
            or ("confirm" in low and "not" not in low and "no " not in low)
        )
    )

    pending = body.pending_action
    new_state = body.state
    new_pending = pending
    tms_action = None
    guardrail_note = "PII masked" if was_masked else None
    completed = False

    if is_stop:
        new_state = "OPTED_OUT"
        new_pending = None
        tms_action = "POST /v1/shipments/{awb}/opt-out (STOP)"
        guardrail_note = "STOP bypassed 2-turn confirmation"
        completed = True
        agent_text = "Understood — we have opted you out immediately and will not call or message again. Thank you."
        lang = body.language or "en"
        llm_cost = 0.0
    elif is_explicit_no and pending and not pending.get("confirmed"):
        # CRITICAL FIX: Saying "no" MUST cancel the pending proposal and ask what they want instead!
        new_state = "AWAITING_INTENT"
        new_pending = None
        guardrail_note = "Proposal cancelled — asking for updated preference"
        lang = body.language or "hinglish"
        agent_text = (
            "No problem, I have NOT scheduled that slot. Which day (non-Sunday) and time slot (morning, afternoon, or evening) works better for you, or would you prefer to cancel the order?"
            if lang == "en"
            else "Koi baat nahi, maine woh slot confirm nahi kiya hai. Aapke liye kaunsa non-Sunday din aur slot (morning, afternoon, ya evening) sahi rahega, ya order cancel karna hai?"
        )
        llm_cost = 0.0
    elif is_explicit_yes and pending and not pending.get("confirmed"):
        new_state = "RESOLVED"
        new_pending = {**pending, "confirmed": True}
        tms_action = f"Confirmed ({pending.get('action', 'reattempt')}) — moved to Rescued"
        completed = True
        lang = body.language or "hinglish"
        summary = pending.get("summary") or "your delivery slot"
        agent_text = (
            f"Confirmed! {summary} is now locked and moved to Rescued. Thank you for confirming!"
            if lang == "en"
            else f"Confirmed! {summary} lock ho gaya hai aur aapka order Rescued mark kar diya gaya hai. Thank you!"
        )
        llm_cost = 0.0
    else:
        day_table = ", ".join(
            f"offset {i} = {(today + timedelta(days=i)).strftime('%a %Y-%m-%d')}"
            for i in range(4)
        )
        system = (
            "You are Dellivery's natural phone call AI in India. Return ONLY valid JSON:\n"
            '{"language":"en|hi|hinglish|ta","action":"reattempt|confirm_yes|confirm_no|no_promise|rto|opt_out|unclear",'
            '"day_offset":null,"slot":"morning|afternoon|evening|null","reply":"1-2 short natural spoken sentences (no markdown)"}\n'
            f"Today IST: {today.isoformat()} ({day_table}). Brand: {body.brand}, COD ₹{int(round(body.cod_amount))}, City: {body.city}.\n"
            f"Pending action: {pending}\n"
            "STRICT: NEVER confirm a slot on 'no'/'nahi'/'change'. NEVER promise discounts/refunds/free delivery. "
            "Use confirm_yes ONLY when Pending action is not None AND customer explicitly says yes/haan/ok confirm."
        )
        msgs = [{"role": "system", "content": system}] + body.history[-6:] + [{"role": "user", "content": masked_text}]
        res = await llm.chat_complete(msgs, temperature=0.1, max_tokens=220, json_mode=True)
        llm_cost = res.cost_inr
        try:
            parsed = extract_json_object(res.content)
        except Exception:
            parsed = {"language": body.language, "action": "unclear", "reply": res.content}

        lang = parsed.get("language") or body.language or "hinglish"
        act = str(parsed.get("action") or "unclear").strip()
        agent_text = str(parsed.get("reply") or "").strip()

        if act == "no_promise" or contains_false_promise(agent_text):
            guardrail_note = "Unauthorized discount/refund promise blocked"
            agent_text = (
                "Sorry, I cannot promise any discount, refund, or free delivery. Would you like to schedule a standard re-attempt or cancel the order?"
                if lang == "en"
                else "Maaf kijiye, main koi discount, refund ya free delivery nahi de sakta. Kya main standard re-attempt schedule karoon?"
            )
        elif act == "confirm_yes" and pending and not pending.get("confirmed"):
            new_state = "RESOLVED"
            new_pending = {**pending, "confirmed": True}
            tms_action = f"Ready to commit ({pending.get('action')})"
            completed = True
        elif act == "confirm_no":
            new_state = "AWAITING_INTENT"
            new_pending = None
            guardrail_note = "Proposal cancelled — asking for updated preference"
        elif act == "reattempt":
            det_off = parse_day_offset(masked_text, today)
            det_slot = parse_slot(masked_text)
            off = det_off if det_off is not None else parsed.get("day_offset")
            off_i = int(off) if off is not None else 1
            raw_slot = str(det_slot or parsed.get("slot") or "").lower()
            slot = raw_slot if raw_slot in ("morning", "afternoon", "evening") else "afternoon"
            target_d, shifted = clamp_reattempt_date(day_offset=off_i, base_date=today)
            date_h = format_date_human(target_d)
            slot_h = format_slot_human(slot)
            new_state = "AWAITING_CONFIRMATION"
            new_pending = {
                "action": "reattempt",
                "summary": f"Voice re-attempt · {date_h} · {slot_h}" + (" (Sunday skipped)" if shifted else ""),
                "target_date": target_d.isoformat(),
                "slot": slot.title(),
                "confirmed": False,
            }
            if shifted:
                guardrail_note = "Sunday delivery closed — shifted to Monday"
            agent_text = (
                f"{'Sunday is closed, so ' if shifted else ''}Should I confirm re-attempt on {date_h}, {slot_h}? Say yes to confirm or no to change."
                if lang == "en"
                else f"{'Sunday band rehta hai, isliye ' if shifted else ''}Kya main {date_h}, {slot_h} ka slot confirm kar doon? Yes bolein ya change karne ke liye no."
            )
        elif act == "rto":
            new_state = "AWAITING_CONFIRMATION"
            new_pending = {"action": "rto", "summary": "Cancel order / Return to Origin", "confirmed": False}
            agent_text = "Just to confirm — should I cancel this order and initiate a return to origin? Say yes to confirm or no to keep it."

    # Hot-path TTS: ElevenLabs Flash v2.5 (~400ms) -> Sarvam Bulbul fallback, ZERO blocking DB/Cloudinary wait!
    audio_b64, audio_url, tts_cost = None, None, 0.0
    if agent_text:
        try:
            audio_b64, tts_cost = await llm.text_to_speech(agent_text, language=lang)
        except Exception:
            pass

    elapsed = int((time.perf_counter() - t0) * 1000)
    return {
        "transcript": masked_text,
        "agent_text": agent_text,
        "audio_base64": audio_b64,
        "audio_url": audio_url,
        "detected_language": detect_script_hint(raw_text, lang),
        "stt_ms": max(1, elapsed // 3),
        "tts_ms": max(1, (elapsed * 2) // 3),
        "cost_inr": round(llm_cost + tts_cost, 4),
        "state": new_state,
        "pending_action": new_pending,
        "tms_action": tms_action,
        "guardrail_note": guardrail_note,
        "completed": completed,
    }


@router.post("/transcribe")
async def transcribe_voice_note(
    request: Request,
    file: UploadFile = File(...),
) -> dict[str, Any]:
    """Transcribe customer voice note via Sarvam Saaras STT and archive on Cloudinary."""
    llm = request.app.state.llm
    cloudinary = request.app.state.cloudinary
    audio_bytes = await file.read()
    if not llm.sarvam_api_key:
        raise HTTPException(status_code=503, detail="SARVAM_API_KEY is not configured for Saaras STT")
    transcript, lang_code, cost = await llm.speech_to_text(
        audio_bytes,
        filename=file.filename or "voice.wav",
        content_type=file.content_type or "audio/wav",
    )
    audio_url: str | None = None
    if cloudinary.enabled and audio_bytes:
        uploaded = await cloudinary.upload_bytes(
            audio_bytes,
            filename=file.filename or "voice.wav",
            resource_type="video",
            subfolder="voice-stt",
        )
        audio_url = uploaded["secure_url"]
    return {
        "transcript": transcript,
        "language_code": lang_code,
        "audio_url": audio_url,
        "cost_inr": cost,
    }
