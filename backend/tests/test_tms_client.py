import json

import httpx
import pytest

from app.tms_client import TmsClient, make_idempotency_key


@pytest.mark.asyncio
async def test_retries_5xx_and_preserves_idempotency_key_on_lost_response():
    seen_keys = []
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        seen_keys.append(request.headers.get("Idempotency-Key"))
        if calls == 1:
            return httpx.Response(500, json={"error": "simulated failure"})
        if calls == 2:
            # Simulate dropped response after write succeeded
            raise httpx.ReadTimeout("connection dropped", request=request)
        return httpx.Response(200, json={"status": "ok", "deduped": True})

    client = TmsClient(
        base_url="https://tms.test",
        max_rpm=100,
        max_retries=3,
        transport=httpx.MockTransport(handler),
    )
    res = await client.schedule_reattempt(
        "AWB123",
        "key-abc",
        target_date="2026-12-28",
        slot="morning",
    )
    assert calls == 3
    assert res["attempts"] == 3
    assert len(set(seen_keys)) == 1
    assert seen_keys[0] == make_idempotency_key(
        "AWB123",
        "reattempt",
        {"date": "2026-12-28", "slot": "morning", "note": "Confirmed via Dellivery AI Rescue"},
    )


@pytest.mark.asyncio
async def test_honors_429_retry_after():
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            return httpx.Response(429, headers={"Retry-After": "0.1"}, json={"error": "rate limit"})
        return httpx.Response(200, json={"serviceable": True})

    client = TmsClient(
        base_url="https://tms.test",
        max_rpm=100,
        max_retries=2,
        transport=httpx.MockTransport(handler),
    )
    pin = await client.check_pincode("560038", "key-abc")
    assert calls == 2
    assert pin["serviceable"] is True


@pytest.mark.asyncio
async def test_pagination_follows_next_page():
    def handler(request: httpx.Request) -> httpx.Response:
        page = request.url.params.get("page")
        if page == "1":
            return httpx.Response(200, json={"items": [{"awb": "A1"}, {"awb": "A2"}], "next_page": 2})
        return httpx.Response(200, json={"items": [{"awb": "A3"}], "next_page": None})

    client = TmsClient(
        base_url="https://tms.test",
        max_rpm=100,
        transport=httpx.MockTransport(handler),
    )
    items = await client.list_ndrs_paginated("key-abc", per_page=2, max_pages=5)
    assert [x["awb"] for x in items] == ["A1", "A2", "A3"]
