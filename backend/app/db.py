"""Async SQLAlchemy database manager targeting Supabase PostgreSQL (PgBouncer-safe)."""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import func, insert, select
from sqlalchemy.pool import NullPool
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from .models import (
    Base,
    BrandConfig,
    Conversation,
    EvalRun,
    MediaAsset,
    Message,
    Shipment,
    ShipmentEvent,
    TmsOutboxEvent,
)

CITY_COORDS: dict[str, tuple[float, float, str]] = {
    "Mumbai": (19.0760, 72.8777, "Mumbai West Hub"),
    "Delhi": (28.6139, 77.2090, "Okhla Central Hub"),
    "Bengaluru": (12.9716, 77.5946, "Koramangala Hub"),
    "Hyderabad": (17.3850, 78.4867, "Madhapur Hub"),
    "Pune": (18.5204, 73.8567, "Hinjewadi Hub"),
    "Lucknow": (26.8467, 80.9462, "Gomti Nagar Hub"),
    "Patna": (25.5941, 85.1376, "Boring Road Hub"),
    "Chennai": (13.0827, 80.2707, "Guindy Hub"),
    "Coimbatore": (11.0168, 76.9558, "Peelamedu Hub"),
    "Jaipur": (26.9124, 75.7873, "Malviya Nagar Hub"),
}

CITY_STATES: dict[str, str] = {
    "Mumbai": "Maharashtra",
    "Delhi": "Delhi NCR",
    "Bengaluru": "Karnataka",
    "Hyderabad": "Telangana",
    "Pune": "Maharashtra",
    "Lucknow": "Uttar Pradesh",
    "Patna": "Bihar",
    "Chennai": "Tamil Nadu",
    "Coimbatore": "Tamil Nadu",
    "Jaipur": "Rajasthan",
}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class AsyncDatabase:
    """Async SQLAlchemy wrapper tuned for Supabase Transaction Pooler (asyncpg)."""

    def __init__(self, database_url: str) -> None:
        connect_args: dict[str, Any] = {}
        engine_kwargs: dict[str, Any] = {"pool_pre_ping": True}
        if database_url.startswith("postgresql+asyncpg://"):
            if ":6543/" in database_url:
                # PgBouncer transaction pooler (port 6543): no prepared statements, delegate pooling
                connect_args = {
                    "ssl": "require",
                    "statement_cache_size": 0,
                    "prepared_statement_cache_size": 0,
                    "command_timeout": 30,
                    "timeout": 30,
                }
                engine_kwargs = {"poolclass": NullPool}
            else:
                # Supabase session pooler (port 5432) / direct: explicit TLS + warm pooled connections
                connect_args = {
                    "ssl": "require",
                    "command_timeout": 30,
                    "timeout": 30,
                }
                engine_kwargs = {
                    "pool_pre_ping": True,
                    "pool_size": 3,
                    "max_overflow": 5,
                    "pool_recycle": 300,
                }
        self.database_url = database_url
        self.engine: AsyncEngine = create_async_engine(
            database_url,
            connect_args=connect_args,
            **engine_kwargs,
        )
        self.session_factory = async_sessionmaker(
            self.engine, class_=AsyncSession, expire_on_commit=False
        )
        self._list_cache: dict[tuple[Any, ...], tuple[float, list[dict[str, Any]]]] = {}

    def invalidate_cache(self) -> None:
        self._list_cache.clear()

    async def init_schema(self) -> None:
        async with self.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

    async def dispose(self) -> None:
        await self.engine.dispose()

    async def count_shipments(self) -> int:
        async with self.session_factory() as session:
            val = await session.scalar(select(func.count()).select_from(Shipment))
            return int(val or 0)

    async def append_event(
        self,
        *,
        awb: str,
        event_type: str,
        actor: str,
        title: str,
        detail: str,
        idempotency_key: str | None = None,
        status: str = "ok",
        event_id: str | None = None,
        created_at: str | None = None,
    ) -> None:
        async with self.session_factory() as session:
            session.add(
                ShipmentEvent(
                    id=event_id or f"ev-{uuid.uuid4().hex[:10]}",
                    awb=awb,
                    event_type=event_type,
                    actor=actor,
                    title=title,
                    detail=detail,
                    idempotency_key=idempotency_key,
                    status=status,
                    created_at=created_at or utc_now_iso(),
                )
            )
            await session.commit()

    async def add_message(
        self,
        *,
        conversation_id: str,
        sender: str,
        text_masked: str,
        channel: str = "chat",
        intent_hint: str | None = None,
        provider: str | None = None,
        audio_url: str | None = None,
        guardrails: list[str] | None = None,
        msg_id: str | None = None,
        created_at: str | None = None,
    ) -> None:
        ts = created_at or utc_now_iso()
        async with self.session_factory() as session:
            session.add(
                Message(
                    id=msg_id or f"m-{uuid.uuid4().hex[:10]}",
                    conversation_id=conversation_id,
                    sender=sender,
                    text_masked=text_masked,
                    channel=channel,
                    intent_hint=intent_hint,
                    provider=provider,
                    audio_url=audio_url,
                    guardrails_json=json.dumps(guardrails or []),
                    created_at=ts,
                )
            )
            conv = await session.get(Conversation, conversation_id)
            if conv:
                conv.turn_count = (conv.turn_count or 0) + 1
                conv.updated_at = ts
            await session.commit()
        self.invalidate_cache()

    async def record_outbox(
        self,
        *,
        idempotency_key: str,
        awb: str,
        action: str,
        endpoint: str,
        payload: dict[str, Any],
        status: str,
        attempts: int,
        last_error: str | None = None,
        response: Any = None,
    ) -> None:
        ts = utc_now_iso()
        async with self.session_factory() as session:
            entry = await session.get(TmsOutboxEvent, idempotency_key)
            if entry is None:
                entry = TmsOutboxEvent(
                    idempotency_key=idempotency_key,
                    awb=awb,
                    action=action,
                    endpoint=endpoint,
                    payload_json=json.dumps(payload, ensure_ascii=False),
                    status=status,
                    attempts=attempts,
                    last_error=last_error,
                    response_json=json.dumps(response, ensure_ascii=False) if response is not None else None,
                    created_at=ts,
                    updated_at=ts,
                )
                session.add(entry)
            else:
                entry.status = status
                entry.attempts = attempts
                entry.last_error = last_error
                entry.response_json = json.dumps(response, ensure_ascii=False) if response is not None else None
                entry.updated_at = ts
            await session.commit()

    async def get_media_cache(self, cache_key: str) -> MediaAsset | None:
        async with self.session_factory() as session:
            return await session.get(MediaAsset, cache_key)

    async def save_media_cache(
        self,
        *,
        cache_key: str,
        awb: str | None,
        asset_type: str,
        language: str,
        secure_url: str,
        public_id: str,
    ) -> None:
        async with self.session_factory() as session:
            existing = await session.get(MediaAsset, cache_key)
            if existing:
                existing.secure_url = secure_url
                existing.public_id = public_id
            else:
                session.add(
                    MediaAsset(
                        cache_key=cache_key,
                        awb=awb,
                        asset_type=asset_type,
                        language=language,
                        secure_url=secure_url,
                        public_id=public_id,
                        created_at=utc_now_iso(),
                    )
                )
            await session.commit()

    async def hydrate_shipment(self, awb: str) -> dict[str, Any] | None:
        async with self.session_factory() as session:
            s = await session.get(Shipment, awb)
            if not s:
                return None
            return await self._serialize_shipment(session, s)

    async def _serialize_shipment(self, session: AsyncSession, s: Shipment) -> dict[str, Any]:
        msgs = (
            await session.scalars(
                select(Message)
                .where(Message.conversation_id == s.conversation_id)
                .order_by(Message.created_at.asc(), Message.id.asc())
            )
        ).all()
        events = (
            await session.scalars(
                select(ShipmentEvent)
                .where(ShipmentEvent.awb == s.awb)
                .order_by(ShipmentEvent.created_at.asc(), ShipmentEvent.id.asc())
            )
        ).all()
        return {
            "awb": s.awb,
            "ndr_id": s.ndr_id,
            "brand": s.brand,
            "customer_alias": s.customer_alias,
            "reason_code": s.reason_code,
            "attempt_no": s.attempt_no,
            "cod_amount": float(s.cod_amount),
            "city": s.city,
            "state_name": s.state_name,
            "pincode": s.pincode,
            "language": s.language,
            "state": s.state,
            "fake_attempt_flag": bool(s.fake_attempt_flag),
            "fake_attempt_reason": s.fake_attempt_reason,
            "human_takeover": bool(s.human_takeover),
            "reminder_sent": bool(s.reminder_sent),
            "llm_cost_inr": round(float(s.llm_cost_inr), 4),
            "voice_cost_inr": round(float(s.voice_cost_inr), 4),
            "first_contact_mins": float(s.first_contact_mins),
            "resolution_mins": float(s.resolution_mins) if s.resolution_mins is not None else None,
            "created_at": s.created_at,
            "updated_at": s.updated_at,
            "last_message_preview": s.last_message_preview,
            "pending_action": json.loads(s.pending_action_json) if s.pending_action_json else None,
            "conversation_id": s.conversation_id,
            "messages": [
                {
                    "id": m.id,
                    "conversation_id": m.conversation_id,
                    "sender": m.sender,
                    "text_masked": m.text_masked,
                    "channel": m.channel,
                    "intent_hint": m.intent_hint,
                    "provider": m.provider,
                    "audio_url": m.audio_url,
                    "guardrails": json.loads(m.guardrails_json or "[]"),
                    "created_at": m.created_at,
                }
                for m in msgs
            ],
            "timeline": [
                {
                    "id": e.id,
                    "awb": e.awb,
                    "event_type": e.event_type,
                    "actor": e.actor,
                    "title": e.title,
                    "detail": e.detail,
                    "idempotency_key": e.idempotency_key,
                    "status": e.status,
                    "created_at": e.created_at,
                }
                for e in events
            ],
        }

    async def list_shipments(
        self,
        *,
        status: str | None = None,
        brand: str | None = None,
        reason: str | None = None,
        language: str | None = None,
        fake_attempt: bool = False,
        q: str | None = None,
        limit: int = 200,
    ) -> list[dict[str, Any]]:
        stmt = select(Shipment)
        if status and status != "ALL":
            stmt = stmt.where(Shipment.state == status)
        if brand and brand != "ALL":
            stmt = stmt.where(Shipment.brand == brand)
        if reason and reason != "ALL":
            stmt = stmt.where(Shipment.reason_code == reason)
        if language and language != "ALL":
            stmt = stmt.where(Shipment.language == language)
        if fake_attempt:
            stmt = stmt.where(Shipment.fake_attempt_flag.is_(True))
        stmt = stmt.order_by(Shipment.updated_at.desc()).limit(limit)

        import time as _t

        cache_key = (status, brand, reason, language, fake_attempt, (q or "").strip().lower(), limit)
        cached = self._list_cache.get(cache_key)
        if cached and (_t.monotonic() - cached[0]) < 8.0:
            return cached[1]

        async with self.session_factory() as session:
            rows = (await session.scalars(stmt)).all()
            if q and q.strip():
                needle = q.strip().lower()
                rows = [
                    r
                    for r in rows
                    if needle
                    in " ".join(
                        [r.awb, r.ndr_id, r.brand, r.city, r.pincode, r.customer_alias, r.last_message_preview]
                    ).lower()
                ]
            if not rows:
                return []

            # Bulk-load ALL messages & timeline events in 2 queries (kills N+1: ~40s -> ~350ms!)
            conv_ids = [r.conversation_id for r in rows]
            awbs = [r.awb for r in rows]

            all_msgs = (
                await session.scalars(
                    select(Message)
                    .where(Message.conversation_id.in_(conv_ids))
                    .order_by(Message.created_at.asc(), Message.id.asc())
                )
            ).all()
            msgs_by_conv: dict[str, list[dict[str, Any]]] = {}
            for m in all_msgs:
                msgs_by_conv.setdefault(m.conversation_id, []).append(
                    {
                        "id": m.id,
                        "conversation_id": m.conversation_id,
                        "sender": m.sender,
                        "text_masked": m.text_masked,
                        "channel": m.channel,
                        "intent_hint": m.intent_hint,
                        "provider": m.provider,
                        "audio_url": m.audio_url,
                        "guardrails": json.loads(m.guardrails_json or "[]"),
                        "created_at": m.created_at,
                    }
                )

            all_events = (
                await session.scalars(
                    select(ShipmentEvent)
                    .where(ShipmentEvent.awb.in_(awbs))
                    .order_by(ShipmentEvent.created_at.asc(), ShipmentEvent.id.asc())
                )
            ).all()
            events_by_awb: dict[str, list[dict[str, Any]]] = {}
            for e in all_events:
                events_by_awb.setdefault(e.awb, []).append(
                    {
                        "id": e.id,
                        "awb": e.awb,
                        "event_type": e.event_type,
                        "actor": e.actor,
                        "title": e.title,
                        "detail": e.detail,
                        "idempotency_key": e.idempotency_key,
                        "status": e.status,
                        "created_at": e.created_at,
                    }
                )

            result_rows = [
                {
                    "awb": s.awb,
                    "ndr_id": s.ndr_id,
                    "brand": s.brand,
                    "customer_alias": s.customer_alias,
                    "reason_code": s.reason_code,
                    "attempt_no": s.attempt_no,
                    "cod_amount": float(s.cod_amount),
                    "city": s.city,
                    "state_name": s.state_name,
                    "pincode": s.pincode,
                    "language": s.language,
                    "state": s.state,
                    "fake_attempt_flag": bool(s.fake_attempt_flag),
                    "fake_attempt_reason": s.fake_attempt_reason,
                    "human_takeover": bool(s.human_takeover),
                    "reminder_sent": bool(s.reminder_sent),
                    "llm_cost_inr": round(float(s.llm_cost_inr), 4),
                    "voice_cost_inr": round(float(s.voice_cost_inr), 4),
                    "first_contact_mins": float(s.first_contact_mins),
                    "resolution_mins": float(s.resolution_mins) if s.resolution_mins is not None else None,
                    "created_at": s.created_at,
                    "updated_at": s.updated_at,
                    "last_message_preview": s.last_message_preview,
                    "pending_action": json.loads(s.pending_action_json) if s.pending_action_json else None,
                    "conversation_id": s.conversation_id,
                    "messages": msgs_by_conv.get(s.conversation_id, []),
                    "timeline": events_by_awb.get(s.awb, []),
                }
                for s in rows
            ]
            self._list_cache[cache_key] = (_t.monotonic(), result_rows)
            return result_rows

    async def save_eval_run(self, summary: dict[str, Any]) -> None:
        async with self.session_factory() as session:
            session.add(
                EvalRun(
                    run_id=summary["run_id"],
                    ran_at=summary["ran_at"],
                    summary_json=json.dumps(summary, ensure_ascii=False),
                )
            )
            await session.commit()

    async def get_latest_eval_run(self) -> dict[str, Any] | None:
        async with self.session_factory() as session:
            row = await session.scalar(select(EvalRun).order_by(EvalRun.ran_at.desc()).limit(1))
            return json.loads(row.summary_json) if row else None

    async def seed_from_pilot_pack(self, data_dir: str, sample_limit: int = 120) -> int:
        """Seed brands & pilot shipments from data/ndr_events.jsonl (idempotent, no fake AI replies)."""
        if await self.count_shipments() > 0:
            return 0
        ndr_path = Path(data_dir) / "ndr_events.jsonl"
        if not ndr_path.exists():
            return 0

        records = [
            json.loads(line)
            for line in ndr_path.read_text(encoding="utf-8").splitlines()
            if line.strip()
        ]
        if not records:
            return 0

        brand_counts: dict[str, int] = {}
        brand_cod_sum: dict[str, float] = {}
        for rec in records:
            b = rec.get("brand", "Unknown")
            brand_counts[b] = brand_counts.get(b, 0) + 1
            brand_cod_sum[b] = brand_cod_sum.get(b, 0.0) + float(rec.get("cod_amount", 699))

        tones = ["warm", "concise", "formal", "playful"]
        async with self.session_factory() as session:
            existing_brands = set((await session.scalars(select(BrandConfig.brand_name))).all())
            brand_rows = [
                {
                    "brand_name": bname,
                    "tone": tones[idx % len(tones)],
                    "allow_prepaid_switch": (idx % 5 != 4),
                    "supported_languages_json": json.dumps(["en", "hi", "hinglish", "ta"]),
                    "active_ndrs": count,
                    "rto_rate_pct": round(23.5 + (idx % 6) * 1.4, 1),
                    "avg_order_value": round(brand_cod_sum[bname] / max(1, count), 0),
                }
                for idx, (bname, count) in enumerate(sorted(brand_counts.items()))
                if bname not in existing_brands
            ]
            if brand_rows:
                await session.execute(insert(BrandConfig).values(brand_rows))

            ship_rows: list[dict[str, Any]] = []
            conv_rows: list[dict[str, Any]] = []
            event_rows: list[dict[str, Any]] = []
            for idx, rec in enumerate(records[:sample_limit]):
                awb = rec["awb"]
                conv_id = f"conv-seed-{idx+1:04d}"
                city = (rec.get("address") or {}).get("city", "Mumbai")
                pin = str((rec.get("address") or {}).get("pincode", "400001"))
                lang = (rec.get("customer") or {}).get("preferred_language") or (
                    "ta" if city in ("Chennai", "Coimbatore") else "hinglish"
                )
                first_name = ((rec.get("customer") or {}).get("name") or "Customer").split()[0]
                attempted_at = rec.get("attempted_at") or utc_now_iso()
                try:
                    ist_hour = (int(attempted_at[11:13]) + 5) % 24
                except Exception:
                    ist_hour = 12
                fake_flag = ist_hour < 6
                fake_reason = f"Attempt logged at {ist_hour:02d}:xx IST (off-hours anomaly)" if fake_flag else None

                ship_rows.append(
                    {
                        "awb": awb,
                        "ndr_id": rec["ndr_id"],
                        "brand": rec["brand"],
                        "customer_alias": first_name,
                        "reason_code": rec["reason_code"],
                        "attempt_no": int(rec.get("attempt_no", 1)),
                        "cod_amount": float(rec.get("cod_amount", 499)),
                        "city": city,
                        "state_name": CITY_STATES.get(city, "India"),
                        "pincode": pin,
                        "language": lang,
                        "state": "AWAITING_INTENT",
                        "fake_attempt_flag": fake_flag,
                        "fake_attempt_reason": fake_reason,
                        "human_takeover": False,
                        "reminder_sent": False,
                        "llm_cost_inr": 0.0,
                        "voice_cost_inr": 0.0,
                        "first_contact_mins": 0.0,
                        "resolution_mins": None,
                        "created_at": attempted_at,
                        "updated_at": attempted_at,
                        "last_message_preview": "Awaiting first AI outreach",
                        "pending_action_json": None,
                        "conversation_id": conv_id,
                    }
                )
                conv_rows.append(
                    {
                        "conversation_id": conv_id,
                        "awb": awb,
                        "source": "pilot_seed",
                        "tms_api_key_enc": None,
                        "address_line1": (rec.get("address") or {}).get("line1", ""),
                        "landmark": "",
                        "city": city,
                        "pincode": pin,
                        "turn_count": 0,
                        "reminder_sent": False,
                        "created_at": attempted_at,
                        "updated_at": attempted_at,
                    }
                )
                event_rows.append(
                    {
                        "id": f"ev-{conv_id}-ing",
                        "awb": awb,
                        "event_type": "NDR_INGESTED",
                        "actor": "tms",
                        "title": f"NDR ingested ({rec['reason_code']})",
                        "detail": f"Attempt #{rec.get('attempt_no', 1)} · {rec.get('courier_remark', '')}",
                        "idempotency_key": None,
                        "status": "warn" if fake_flag else "ok",
                        "created_at": attempted_at,
                    }
                )
                if fake_flag:
                    event_rows.append(
                        {
                            "id": f"ev-{conv_id}-fake",
                            "awb": awb,
                            "event_type": "FAKE_ATTEMPT_FLAG",
                            "actor": "system",
                            "title": "Off-hours attempt flagged for Ops review",
                            "detail": fake_reason or "",
                            "idempotency_key": None,
                            "status": "warn",
                            "created_at": attempted_at,
                        }
                    )
            # Single multi-row bulk INSERT per table (1 round-trip each on Supabase Postgres)
            if ship_rows:
                await session.execute(insert(Shipment).values(ship_rows))
            if conv_rows:
                await session.execute(insert(Conversation).values(conv_rows))
            if event_rows:
                await session.execute(insert(ShipmentEvent).values(event_rows))
            await session.commit()
        return len(ship_rows)
