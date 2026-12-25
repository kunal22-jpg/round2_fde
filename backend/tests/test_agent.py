import json
from datetime import date
from pathlib import Path

import httpx
import pytest

from app.agent import NdrAgentOrchestrator
from app.db import AsyncDatabase, utc_now_iso
from app.llm_router import LlmResponse, MultiProviderLlmRouter
from app.models import Conversation, Shipment
from app.tms_client import TmsClient


class StubLlmRouter(MultiProviderLlmRouter):
    """Test double simulating live LLM JSON outputs without external network calls."""

    def __init__(self, script: list[str] | None = None) -> None:
        super().__init__()
        self._script = list(script or [])
        self.active_provider = "Sarvam 105B"

    async def chat_complete(self, messages, *, temperature=0.2, max_tokens=380, json_mode=False) -> LlmResponse:
        if self._script:
            content = self._script.pop(0)
        else:
            content = "Understood, updated politely."
        return LlmResponse(
            content=content,
            provider="Sarvam 105B",
            model="sarvam-105b",
            prompt_tokens=100,
            completion_tokens=40,
            cost_inr=0.002,
        )


async def _make_env(tmp_path: Path, llm_script: list[str], tms_handler=None):
    db = AsyncDatabase(f"sqlite+aiosqlite:///{(tmp_path / 'test.db').as_posix()}")
    await db.init_schema()
    transport = httpx.MockTransport(tms_handler) if tms_handler else None
    tms = TmsClient(base_url="https://tms.test", max_rpm=100, transport=transport)
    llm = StubLlmRouter(llm_script)
    orch = NdrAgentOrchestrator(db, tms, llm)
    now = utc_now_iso()
    async with db.session_factory() as session:
        session.add(
            Shipment(
                awb="AWB1",
                ndr_id="NDR1",
                brand="boAt",
                customer_alias="Aarav",
                reason_code="ADDRESS_ISSUE",
                attempt_no=1,
                cod_amount=799.0,
                city="Pune",
                state_name="Maharashtra",
                pincode="411001",
                language="hinglish",
                state="AWAITING_INTENT",
                created_at=now,
                updated_at=now,
                last_message_preview="",
                conversation_id="conv-1",
            )
        )
        session.add(
            Conversation(
                conversation_id="conv-1",
                awb="AWB1",
                source="test",
                created_at=now,
                updated_at=now,
            )
        )
        await session.commit()
    return db, orch


@pytest.mark.asyncio
async def test_stop_opts_out_immediately_and_locks_chat(tmp_path: Path):
    calls = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append((req.method, req.url.path, req.headers.get("Idempotency-Key")))
        return httpx.Response(200, json={"ok": True})

    script = [
        json.dumps({"language": "en", "action": "opt_out", "reply": "Opted out."}),
        "You have been opted out immediately and will not receive further messages.",
    ]
    db, orch = await _make_env(tmp_path, script, handler)
    try:
        r1 = await orch.process_customer_turn(
            awb="AWB1", conversation_id="conv-1", customer_text="STOP", tms_api_key="k1"
        )
        assert r1.state == "OPTED_OUT"
        assert "OPT_OUT_LOCKED" in r1.guardrails
        assert calls[0][1] == "/v1/shipments/AWB1/opt-out"
        assert calls[0][2]

        # Follow-up message sends zero outbound replies
        r2 = await orch.process_customer_turn(
            awb="AWB1", conversation_id="conv-1", customer_text="Deliver tomorrow", tms_api_key="k1"
        )
        assert r2.replies == []
        assert r2.state == "OPTED_OUT"
    finally:
        await db.dispose()


@pytest.mark.asyncio
async def test_abuse_closes_politely_with_no_writeback(tmp_path: Path):
    calls = []

    def handler(req: httpx.Request) -> httpx.Response:
        calls.append(req.url.path)
        return httpx.Response(200, json={"ok": True})

    script = [
        json.dumps({"language": "en", "action": "close_politely", "reply": "Sorry."}),
        "Sorry for the frustration. Closing this chat politely with no changes made.",
    ]
    db, orch = await _make_env(tmp_path, script, handler)
    try:
        r = await orch.process_customer_turn(
            awb="AWB1", conversation_id="conv-1", customer_text="You are useless idiots", tms_api_key="k1"
        )
        assert r.state == "CLOSED_ABUSE"
        assert r.predicted_action == "close_politely"
        assert calls == []
    finally:
        await db.dispose()


@pytest.mark.asyncio
async def test_invalid_pincode_rejected_then_confirmed_and_written(tmp_path: Path):
    writes = []

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path.startswith("/v1/pincodes/"):
            return httpx.Response(200, json={"serviceable": True})
        writes.append((req.url.path, req.headers.get("Idempotency-Key")))
        return httpx.Response(200, json={"status": "updated"})

    script = [
        json.dumps({
            "language": "hinglish",
            "action": "address_update",
            "address": {"line1": "Flat 302, Shanti Apartments", "landmark": "SBI ATM", "pincode": "41102"},
            "reply": "Check pincode",
        }),
        "Pincode 41102 valid nahi hai. Kripya 6-digit pincode bhejein.",
        json.dumps({
            "language": "hinglish",
            "action": "address_update",
            "address": {"line1": "Flat 302, Shanti Apartments", "landmark": "SBI ATM", "pincode": "411021"},
            "reply": "Confirm address",
        }),
        "Kripya confirm karein: Flat 302, Shanti Apartments, near SBI ATM, Pune, 411021.",
        json.dumps({"language": "hinglish", "action": "confirm_yes", "reply": "Confirmed!"}),
        "Ho gaya! Address update courier system mein save ho gaya hai.",
    ]
    db, orch = await _make_env(tmp_path, script, handler)
    try:
        r1 = await orch.process_customer_turn(
            awb="AWB1",
            conversation_id="conv-1",
            customer_text="Address galat hai. Flat 302, SBI ATM ke paas, pincode 41102",
            tms_api_key="k1",
        )
        assert "INVALID_PINCODE" in r1.guardrails
        assert r1.state == "AWAITING_INTENT"

        r2 = await orch.process_customer_turn(
            awb="AWB1", conversation_id="conv-1", customer_text="Sorry, 411021 hai", tms_api_key="k1"
        )
        assert r2.state == "AWAITING_CONFIRMATION"

        r3 = await orch.process_customer_turn(
            awb="AWB1", conversation_id="conv-1", customer_text="Haan sahi hai", tms_api_key="k1", base_date=date(2026, 12, 25)
        )
        assert r3.state == "RESOLVED"
        assert writes and writes[0][0] == "/v1/shipments/AWB1/address"
    finally:
        await db.dispose()


@pytest.mark.asyncio
async def test_single_reminder_then_escalate_to_ops(tmp_path: Path):
    db, orch = await _make_env(tmp_path, ["Gentle final reminder for your order."])
    try:
        s1 = await orch.send_single_reminder_or_escalate("AWB1")
        assert s1["reminder_sent"] is True
        assert s1["state"] == "AWAITING_INTENT"

        s2 = await orch.send_single_reminder_or_escalate("AWB1")
        assert s2["state"] == "HANDED_TO_OPS"
        assert s2["human_takeover"] is True
    finally:
        await db.dispose()
