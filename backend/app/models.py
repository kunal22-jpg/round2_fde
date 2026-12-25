"""SQLAlchemy 2.0 ORM models for Dellivery NDR Rescue (Supabase PostgreSQL)."""

from __future__ import annotations

from sqlalchemy import (
    Boolean,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class Shipment(Base):
    __tablename__ = "shipments"

    awb: Mapped[str] = mapped_column(String(64), primary_key=True)
    ndr_id: Mapped[str] = mapped_column(String(64), nullable=False)
    brand: Mapped[str] = mapped_column(String(120), nullable=False, index=True)
    customer_alias: Mapped[str] = mapped_column(String(80), nullable=False)
    reason_code: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    attempt_no: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    cod_amount: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    city: Mapped[str] = mapped_column(String(80), nullable=False)
    state_name: Mapped[str] = mapped_column(String(80), nullable=False)
    pincode: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    language: Mapped[str] = mapped_column(String(24), nullable=False, default="hinglish")
    state: Mapped[str] = mapped_column(String(40), nullable=False, default="AWAITING_INTENT", index=True)
    fake_attempt_flag: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    fake_attempt_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    human_takeover: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    reminder_sent: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    llm_cost_inr: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    voice_cost_inr: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    first_contact_mins: Mapped[float] = mapped_column(Float, nullable=False, default=4.0)
    resolution_mins: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    last_message_preview: Mapped[str] = mapped_column(Text, nullable=False, default="")
    pending_action_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    conversation_id: Mapped[str] = mapped_column(String(80), nullable=False)


class Conversation(Base):
    __tablename__ = "conversations"

    conversation_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    awb: Mapped[str] = mapped_column(String(64), ForeignKey("shipments.awb", ondelete="CASCADE"), nullable=False, index=True)
    source: Mapped[str] = mapped_column(String(32), nullable=False, default="ops")
    # Fernet-encrypted per-conversation TMS API key (never plaintext!)
    tms_api_key_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    address_line1: Mapped[str | None] = mapped_column(Text, nullable=True)
    landmark: Mapped[str | None] = mapped_column(Text, nullable=True)
    city: Mapped[str | None] = mapped_column(String(80), nullable=True)
    pincode: Mapped[str | None] = mapped_column(String(16), nullable=True)
    turn_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    reminder_sent: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class Message(Base):
    __tablename__ = "messages"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    conversation_id: Mapped[str] = mapped_column(
        String(80), ForeignKey("conversations.conversation_id", ondelete="CASCADE"), nullable=False, index=True
    )
    sender: Mapped[str] = mapped_column(String(24), nullable=False)  # customer | ai | ops
    text_masked: Mapped[str] = mapped_column(Text, nullable=False)
    channel: Mapped[str] = mapped_column(String(16), nullable=False, default="chat")  # chat | voice
    intent_hint: Mapped[str | None] = mapped_column(String(48), nullable=True)
    provider: Mapped[str | None] = mapped_column(String(48), nullable=True)
    audio_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    guardrails_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)

    __table_args__ = (Index("idx_messages_conv_created", "conversation_id", "created_at"),)


class ShipmentEvent(Base):
    """Append-only immutable audit timeline for every shipment."""

    __tablename__ = "shipment_events"

    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    awb: Mapped[str] = mapped_column(String(64), ForeignKey("shipments.awb", ondelete="CASCADE"), nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(48), nullable=False)
    actor: Mapped[str] = mapped_column(String(24), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    detail: Mapped[str] = mapped_column(Text, nullable=False)
    idempotency_key: Mapped[str | None] = mapped_column(String(160), nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="ok")
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)

    __table_args__ = (Index("idx_events_awb_created", "awb", "created_at"),)


class TmsOutboxEvent(Base):
    """Durable idempotent outbox for TMS write-backs."""

    __tablename__ = "tms_outbox_events"

    idempotency_key: Mapped[str] = mapped_column(String(160), primary_key=True)
    awb: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    action: Mapped[str] = mapped_column(String(48), nullable=False)
    endpoint: Mapped[str] = mapped_column(String(200), nullable=False)
    payload_json: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    response_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(64), nullable=False)


class BrandConfig(Base):
    __tablename__ = "brand_configs"

    brand_name: Mapped[str] = mapped_column(String(120), primary_key=True)
    tone: Mapped[str] = mapped_column(String(32), nullable=False, default="warm")
    allow_prepaid_switch: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    supported_languages_json: Mapped[str] = mapped_column(Text, nullable=False)
    active_ndrs: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    rto_rate_pct: Mapped[float] = mapped_column(Float, nullable=False, default=28.0)
    avg_order_value: Mapped[float] = mapped_column(Float, nullable=False, default=899.0)


class EvalRun(Base):
    __tablename__ = "eval_runs"

    run_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    ran_at: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    summary_json: Mapped[str] = mapped_column(Text, nullable=False)


class MediaAsset(Base):
    """Cloudinary cache so replaying voice prompts never re-bills Bulbul TTS credits."""

    __tablename__ = "media_assets"

    cache_key: Mapped[str] = mapped_column(String(128), primary_key=True)
    awb: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    asset_type: Mapped[str] = mapped_column(String(32), nullable=False, default="tts_audio")
    language: Mapped[str] = mapped_column(String(24), nullable=False, default="en")
    secure_url: Mapped[str] = mapped_column(Text, nullable=False)
    public_id: Mapped[str] = mapped_column(String(200), nullable=False)
    created_at: Mapped[str] = mapped_column(String(64), nullable=False)
