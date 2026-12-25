"""EXACT required automated evaluation endpoints (gated by ENABLE_EVAL_HOOKS=true).

- POST /api/eval/conversations                {"awb", "tms_api_key"} -> {"conversation_id", "messages": [{"text"}]}
- POST /api/eval/conversations/{id}/messages  {"text"}               -> {"messages": [{"text"}]}
"""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from ..db import CITY_STATES, utc_now_iso
from ..llm_router import AllProvidersFailedError
from ..models import Conversation, Shipment
from ..security import mask_customer_name_for_prompt
from ..tms_client import TmsClientError

router = APIRouter(prefix="/api/eval", tags=["eval-hooks"])


class StartEvalConversationRequest(BaseModel):
    awb: str = Field(..., min_length=1)
    tms_api_key: str = Field(..., min_length=1)


class EvalMessageRequest(BaseModel):
    text: str = Field(..., min_length=1)


def _require_enabled(request: Request) -> None:
    if not request.app.state.settings.enable_eval_hooks:
        raise HTTPException(status_code=404, detail="Eval hooks are disabled")


@router.post("/conversations")
async def start_eval_conversation(
    payload: StartEvalConversationRequest,
    request: Request,
) -> dict[str, Any]:
    _require_enabled(request)
    db = request.app.state.db
    tms = request.app.state.tms
    orch = request.app.state.agent
    encryptor = request.app.state.encryptor

    awb = payload.awb.strip()
    api_key = payload.tms_api_key.strip()

    try:
        ndr = await tms.get_ndr_by_awb(awb, api_key)
    except TmsClientError as exc:
        raise HTTPException(status_code=502, detail=f"TMS NDR lookup failed: {exc}") from exc

    try:
        shipment_meta = await tms.get_shipment(awb, api_key)
    except TmsClientError:
        shipment_meta = {}

    if not ndr and not shipment_meta:
        raise HTTPException(status_code=404, detail=f"AWB {awb} not found in TMS")

    src = ndr or shipment_meta
    customer = src.get("customer") or shipment_meta.get("customer") or {}
    address = src.get("address") or shipment_meta.get("address") or {}
    brand = src.get("brand") or shipment_meta.get("brand") or "Dellivery Brand"
    reason_code = src.get("reason_code") or shipment_meta.get("reason_code") or "CUSTOMER_NOT_REACHABLE"
    cod_amount = float(src.get("cod_amount") or shipment_meta.get("cod_amount") or 0)
    city = address.get("city") or "Mumbai"
    pincode = str(address.get("pincode") or "400001")
    preferred_lang = customer.get("preferred_language") or ("ta" if city in ("Chennai", "Coimbatore") else "en")
    customer_alias = mask_customer_name_for_prompt(customer.get("name"))
    ndr_id = src.get("ndr_id") or f"NDR-{awb}"
    attempt_no = int(src.get("attempt_no") or 1)

    try:
        opening_text, provider, cost = await orch.generate_opening_message(
            customer_name=customer_alias,
            brand=brand,
            cod_amount=cod_amount,
            reason_code=reason_code,
            language=preferred_lang,
        )
    except AllProvidersFailedError as exc:
        raise HTTPException(status_code=503, detail=f"LLM unavailable: {exc}") from exc

    conv_id = f"eval-{uuid.uuid4().hex[:12]}"
    enc_key = encryptor.encrypt(api_key)
    now = utc_now_iso()

    async with db.session_factory() as session:
        existing = await session.get(Shipment, awb)
        if existing:
            existing.conversation_id = conv_id
            existing.reason_code = reason_code
            existing.brand = brand
            existing.language = preferred_lang
            existing.state = "AWAITING_INTENT"
            existing.human_takeover = False
            existing.pending_action_json = None
            existing.llm_cost_inr = float(existing.llm_cost_inr or 0.0) + cost
            existing.last_message_preview = opening_text[:120]
            existing.updated_at = now
        else:
            session.add(
                Shipment(
                    awb=awb,
                    ndr_id=ndr_id,
                    brand=brand,
                    customer_alias=customer_alias,
                    reason_code=reason_code,
                    attempt_no=attempt_no,
                    cod_amount=cod_amount,
                    city=city,
                    state_name=CITY_STATES.get(city, "India"),
                    pincode=pincode,
                    language=preferred_lang,
                    state="AWAITING_INTENT",
                    fake_attempt_flag=False,
                    human_takeover=False,
                    reminder_sent=False,
                    llm_cost_inr=cost,
                    voice_cost_inr=0.0,
                    first_contact_mins=1.0,
                    created_at=now,
                    updated_at=now,
                    last_message_preview=opening_text[:120],
                    conversation_id=conv_id,
                )
            )
        await session.flush()
        session.add(
            Conversation(
                conversation_id=conv_id,
                awb=awb,
                source="eval",
                tms_api_key_enc=enc_key,
                address_line1=address.get("line1", ""),
                landmark="",
                city=city,
                pincode=pincode,
                turn_count=0,
                reminder_sent=False,
                created_at=now,
                updated_at=now,
            )
        )
        await session.commit()

    await db.add_message(
        conversation_id=conv_id,
        sender="ai",
        text_masked=opening_text,
        channel="chat",
        intent_hint=reason_code.lower(),
        provider=provider,
        guardrails=["PII_MASKED"],
        created_at=now,
    )
    await db.append_event(
        awb=awb,
        event_type="NDR_INGESTED",
        actor="tms",
        title=f"Eval NDR ingested ({reason_code})",
        detail=f"Started {conv_id} via {provider} (TMS key encrypted at rest)",
        status="ok",
        created_at=now,
    )

    return {"conversation_id": conv_id, "messages": [{"text": opening_text}]}


@router.post("/conversations/{conversation_id}/messages")
async def send_eval_message(
    conversation_id: str,
    payload: EvalMessageRequest,
    request: Request,
) -> dict[str, Any]:
    _require_enabled(request)
    db = request.app.state.db
    orch = request.app.state.agent
    encryptor = request.app.state.encryptor

    async with db.session_factory() as session:
        conv = await session.get(Conversation, conversation_id)
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")

    tms_api_key: str | None = None
    if conv.tms_api_key_enc:
        try:
            tms_api_key = encryptor.decrypt(conv.tms_api_key_enc)
        except ValueError as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

    try:
        result = await orch.process_customer_turn(
            awb=conv.awb,
            conversation_id=conversation_id,
            customer_text=payload.text,
            tms_api_key=tms_api_key,
            channel="chat",
            dry_run=False,
        )
    except AllProvidersFailedError as exc:
        raise HTTPException(status_code=503, detail=f"LLM unavailable: {exc}") from exc
    except TmsClientError as exc:
        raise HTTPException(status_code=502, detail=f"TMS write-back failed: {exc}") from exc

    return {"messages": [{"text": t} for t in result.replies]}
