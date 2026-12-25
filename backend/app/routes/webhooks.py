"""TMS webhook receiver and paginated poll sync endpoints."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Request

from ..db import CITY_STATES, utc_now_iso
from ..models import Conversation, Shipment
from ..security import mask_customer_name_for_prompt
from ..tms_client import TmsClientError

router = APIRouter(prefix="/api", tags=["tms"])


async def _upsert_ndr(db: Any, rec: dict[str, Any], source: str) -> str:
    awb = rec["awb"]
    async with db.session_factory() as session:
        if await session.get(Shipment, awb):
            return awb
        city = (rec.get("address") or {}).get("city", "Mumbai")
        pin = str((rec.get("address") or {}).get("pincode", "400001"))
        customer = rec.get("customer") or {}
        brand = rec.get("brand", "Dellivery Brand")
        reason_code = rec.get("reason_code", "CUSTOMER_NOT_REACHABLE")
        lang = customer.get("preferred_language") or ("ta" if city in ("Chennai", "Coimbatore") else "hinglish")
        now = utc_now_iso()
        conv_id = f"conv-{awb}"

        session.add(
            Shipment(
                awb=awb,
                ndr_id=rec.get("ndr_id", f"NDR-{awb}"),
                brand=brand,
                customer_alias=mask_customer_name_for_prompt(customer.get("name")),
                reason_code=reason_code,
                attempt_no=int(rec.get("attempt_no", 1)),
                cod_amount=float(rec.get("cod_amount", 0)),
                city=city,
                state_name=CITY_STATES.get(city, "India"),
                pincode=pin,
                language=lang,
                state="AWAITING_INTENT",
                created_at=now,
                updated_at=now,
                last_message_preview="Awaiting first AI outreach",
                conversation_id=conv_id,
            )
        )
        await session.flush()
        session.add(
            Conversation(
                conversation_id=conv_id,
                awb=awb,
                source=source,
                address_line1=(rec.get("address") or {}).get("line1", ""),
                city=city,
                pincode=pin,
                created_at=now,
                updated_at=now,
            )
        )
        await session.commit()

    await db.append_event(
        awb=awb,
        event_type="NDR_INGESTED",
        actor="tms",
        title=f"NDR ingested via {source} ({reason_code})",
        detail=rec.get("courier_remark", "Queued for AI rescue"),
        status="ok",
    )
    return awb


@router.post("/webhooks/tms")
async def tms_webhook(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    rec = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    if not rec.get("awb"):
        raise HTTPException(status_code=400, detail="Missing 'awb' in webhook payload")
    awb = await _upsert_ndr(request.app.state.db, rec, source="webhook")
    return {"status": "accepted", "awb": awb}


@router.post("/tms/sync")
async def sync_from_tms(request: Request, max_pages: int = 2) -> dict[str, Any]:
    api_key = request.app.state.settings.tms_api_key.strip()
    if not api_key:
        raise HTTPException(status_code=400, detail="TMS_API_KEY is not configured")
    try:
        items = await request.app.state.tms.list_ndrs_paginated(
            api_key, status="open", per_page=50, max_pages=max_pages
        )
    except TmsClientError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    ingested = [
        await _upsert_ndr(request.app.state.db, rec, source="poll")
        for rec in items
        if isinstance(rec, dict) and rec.get("awb")
    ]
    return {"fetched": len(items), "ingested_awbs": ingested}


@router.post("/tms/webhooks/register")
async def register_tms_webhook(payload: dict[str, Any], request: Request) -> dict[str, Any]:
    """Register our webhook receiver URL on the Dellivery TMS sandbox (POST /v1/webhooks)."""
    url = str(payload.get("url") or "").strip()
    if not url.startswith(("https://", "http://")):
        raise HTTPException(status_code=400, detail="Valid http(s) webhook 'url' is required")
    api_key = str(payload.get("tms_api_key") or request.app.state.settings.tms_api_key).strip()
    if not api_key:
        raise HTTPException(status_code=400, detail="TMS_API_KEY is not configured")
    try:
        res = await request.app.state.tms.register_webhook(url, api_key)
    except TmsClientError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"status": "registered", "url": url, "tms_response": res}
