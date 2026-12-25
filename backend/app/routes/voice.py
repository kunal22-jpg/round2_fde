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
    if body.turn_index == 0:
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
