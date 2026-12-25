"""Resilient async client for Dellivery TMS API.

Handles:
- Per-API-key sliding-window rate limiting (default 28 rpm, under 30 rpm cap)
- Exponential backoff with jitter on 5xx and timeouts
- Respecting HTTP 429 Retry-After headers
- Full pagination via `next_page`
- Deterministic `Idempotency-Key` generation on every write call
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import random
import time
from collections import defaultdict, deque
from typing import Any

import httpx

logger = logging.getLogger(__name__)


def make_idempotency_key(awb: str, action: str, payload: dict[str, Any]) -> str:
    """Create a deterministic SHA-256 idempotency key for a TMS write."""
    canonical = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    digest = hashlib.sha256(f"{awb}|{action}|{canonical}".encode("utf-8")).hexdigest()
    return f"ndr-{awb}-{action}-{digest[:20]}"


class _KeyRateLimiter:
    """Async sliding-window limiter ensuring <= max_rpm requests per 60s per key."""

    def __init__(self, max_rpm: int = 28) -> None:
        self.max_rpm = max(1, max_rpm)
        self._windows: dict[str, deque[float]] = defaultdict(deque)
        self._locks: dict[str, asyncio.Lock] = defaultdict(asyncio.Lock)

    async def acquire(self, key_fingerprint: str) -> None:
        lock = self._locks[key_fingerprint]
        async with lock:
            while True:
                now = time.monotonic()
                q = self._windows[key_fingerprint]
                while q and now - q[0] >= 60.0:
                    q.popleft()
                if len(q) < self.max_rpm:
                    q.append(now)
                    return
                wait_for = max(0.05, 60.0 - (now - q[0]) + 0.05)
                logger.info("TMS rate limit guard sleeping %.2fs (cap=%d rpm)", wait_for, self.max_rpm)
                await asyncio.sleep(wait_for)

    def current_rpm(self, key_fingerprint: str | None = None) -> int:
        now = time.monotonic()
        if key_fingerprint:
            q = self._windows[key_fingerprint]
            while q and now - q[0] >= 60.0:
                q.popleft()
            return len(q)
        total = 0
        for q in self._windows.values():
            while q and now - q[0] >= 60.0:
                q.popleft()
            total = max(total, len(q))
        return total


class TmsClientError(RuntimeError):
    """Raised when TMS fails after retries or rejects a request (4xx)."""

    def __init__(self, message: str, status_code: int | None = None, body: Any = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.body = body


class TmsClient:
    """Async client for Dellivery's flaky, rate-limited TMS sandbox."""

    def __init__(
        self,
        base_url: str,
        max_rpm: int = 28,
        timeout_seconds: float = 12.0,
        max_retries: int = 4,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.max_retries = max_retries
        self.timeout_seconds = timeout_seconds
        self.limiter = _KeyRateLimiter(max_rpm=max_rpm)
        self._transport = transport
        self.last_status: str = "healthy"
        self.total_retries: int = 0

    def _fingerprint(self, api_key: str) -> str:
        return hashlib.sha256(api_key.encode("utf-8")).hexdigest()[:12]

    def get_rpm_stats(self) -> dict[str, Any]:
        return {
            "rpm_used": self.limiter.current_rpm(),
            "rpm_cap": self.limiter.max_rpm,
            "status": self.last_status,
            "total_retries": self.total_retries,
        }

    async def _request(
        self,
        method: str,
        path: str,
        api_key: str,
        *,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
        require_auth: bool = True,
    ) -> tuple[Any, int]:
        """Execute an HTTP call with rate-limiting, retries, and Retry-After handling.

        Returns (parsed_json_or_text, attempts_used).
        """
        url = f"{self.base_url}{path}"
        headers = {"Accept": "application/json"}
        if require_auth:
            headers["Authorization"] = f"Bearer {api_key}"
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key

        fp = self._fingerprint(api_key or "anon")
        last_exc: Exception | None = None

        async with httpx.AsyncClient(
            timeout=self.timeout_seconds,
            transport=self._transport,
        ) as client:
            for attempt in range(1, self.max_retries + 2):
                await self.limiter.acquire(fp)
                try:
                    resp = await client.request(
                        method,
                        url,
                        headers=headers,
                        params=params,
                        json=json_body,
                    )
                except (httpx.TimeoutException, httpx.TransportError) as exc:
                    last_exc = exc
                    self.last_status = "degraded"
                    if attempt <= self.max_retries:
                        self.total_retries += 1
                        backoff = min(8.0, (0.35 * (2 ** (attempt - 1))) + random.uniform(0.05, 0.25))
                        logger.warning(
                            "TMS %s %s network error (%s), retry %d/%d in %.2fs",
                            method, path, type(exc).__name__, attempt, self.max_retries, backoff,
                        )
                        await asyncio.sleep(backoff)
                        continue
                    raise TmsClientError(f"TMS network failure after {attempt} attempts: {exc}") from exc

                if resp.status_code == 429:
                    self.last_status = "degraded"
                    if attempt <= self.max_retries:
                        self.total_retries += 1
                        ra = resp.headers.get("Retry-After", "")
                        try:
                            wait_s = min(15.0, max(0.5, float(ra)))
                        except ValueError:
                            wait_s = min(8.0, 0.8 * (2 ** (attempt - 1)))
                        logger.warning("TMS 429 on %s %s, honoring Retry-After=%.2fs", method, path, wait_s)
                        await asyncio.sleep(wait_s)
                        continue
                    raise TmsClientError("TMS rate limit exceeded (429)", status_code=429, body=resp.text)

                if 500 <= resp.status_code < 600:
                    self.last_status = "degraded"
                    if attempt <= self.max_retries:
                        self.total_retries += 1
                        backoff = min(8.0, (0.35 * (2 ** (attempt - 1))) + random.uniform(0.05, 0.25))
                        logger.warning(
                            "TMS %d on %s %s, retry %d/%d in %.2fs",
                            resp.status_code, method, path, attempt, self.max_retries, backoff,
                        )
                        await asyncio.sleep(backoff)
                        continue
                    raise TmsClientError(
                        f"TMS server error {resp.status_code} after {attempt} attempts",
                        status_code=resp.status_code,
                        body=resp.text,
                    )

                self.last_status = "healthy"
                if resp.status_code >= 400:
                    try:
                        err_body = resp.json()
                    except Exception:
                        err_body = resp.text
                    raise TmsClientError(
                        f"TMS rejected {method} {path} ({resp.status_code}): {err_body}",
                        status_code=resp.status_code,
                        body=err_body,
                    )

                try:
                    return resp.json(), attempt
                except Exception:
                    return resp.text, attempt

        raise TmsClientError(f"TMS request exhausted retries: {last_exc}")

    # ---------- Read endpoints ----------

    async def get_ndr_by_awb(self, awb: str, api_key: str) -> dict[str, Any] | None:
        data, _ = await self._request("GET", "/v1/ndr", api_key, params={"awb": awb})
        if isinstance(data, dict):
            items = data.get("items") or data.get("ndrs") or data.get("data") or []
            if isinstance(items, list):
                for item in items:
                    if isinstance(item, dict) and item.get("awb") == awb:
                        return item
                return items[0] if items else None
            if data.get("awb") == awb:
                return data
        if isinstance(data, list) and data:
            return data[0]
        return None

    async def list_ndrs_paginated(
        self,
        api_key: str,
        *,
        status: str = "open",
        per_page: int = 50,
        max_pages: int = 20,
    ) -> list[dict[str, Any]]:
        """Paginate GET /v1/ndr following `next_page` until null or max_pages."""
        results: list[dict[str, Any]] = []
        page = 1
        while page <= max_pages:
            data, _ = await self._request(
                "GET",
                "/v1/ndr",
                api_key,
                params={"status": status, "page": page, "per_page": per_page},
            )
            if isinstance(data, list):
                results.extend(data)
                break
            if not isinstance(data, dict):
                break
            items = data.get("items") or data.get("ndrs") or data.get("data") or []
            if isinstance(items, list):
                results.extend(items)
            next_page = data.get("next_page")
            if not next_page:
                break
            page = int(next_page) if isinstance(next_page, (int, str)) and str(next_page).isdigit() else page + 1
        return results

    async def get_shipment(self, awb: str, api_key: str) -> dict[str, Any]:
        data, _ = await self._request("GET", f"/v1/shipments/{awb}", api_key)
        return data if isinstance(data, dict) else {"raw": data}

    async def check_pincode(self, pincode: str, api_key: str) -> dict[str, Any]:
        """Validate 6-digit Indian pincode serviceability with TMS."""
        pin = "".join(ch for ch in str(pincode) if ch.isdigit())
        if len(pin) != 6:
            return {"pincode": pin, "serviceable": False, "reason": "Pincode must be exactly 6 digits"}
        try:
            data, _ = await self._request("GET", f"/v1/pincodes/{pin}", api_key)
            if isinstance(data, dict):
                serviceable = bool(data.get("serviceable", data.get("cod_available", True)))
                return {"pincode": pin, "serviceable": serviceable, **data}
            return {"pincode": pin, "serviceable": True}
        except TmsClientError as exc:
            if exc.status_code == 404:
                return {"pincode": pin, "serviceable": False, "reason": "Pincode not found / unserviceable"}
            raise

    # ---------- Idempotent write endpoints ----------

    async def schedule_reattempt(
        self,
        awb: str,
        api_key: str,
        *,
        target_date: str,
        slot: str,
        note: str = "Confirmed via Dellivery AI Rescue",
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        payload = {"date": target_date, "slot": slot.lower(), "note": note}
        key = idempotency_key or make_idempotency_key(awb, "reattempt", payload)
        data, attempts = await self._request(
            "POST", f"/v1/shipments/{awb}/reattempt", api_key, json_body=payload, idempotency_key=key
        )
        return {"idempotency_key": key, "attempts": attempts, "response": data}

    async def update_address(
        self,
        awb: str,
        api_key: str,
        *,
        line1: str,
        landmark: str,
        city: str,
        pincode: str,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        payload = {"line1": line1, "landmark": landmark, "city": city, "pincode": pincode}
        key = idempotency_key or make_idempotency_key(awb, "address", payload)
        data, attempts = await self._request(
            "POST", f"/v1/shipments/{awb}/address", api_key, json_body=payload, idempotency_key=key
        )
        return {"idempotency_key": key, "attempts": attempts, "response": data}

    async def switch_to_prepaid(
        self,
        awb: str,
        api_key: str,
        *,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        payload = {"mode": "prepaid"}
        key = idempotency_key or make_idempotency_key(awb, "payment-mode", payload)
        data, attempts = await self._request(
            "POST", f"/v1/shipments/{awb}/payment-mode", api_key, json_body=payload, idempotency_key=key
        )
        return {"idempotency_key": key, "attempts": attempts, "response": data}

    async def mark_rto(
        self,
        awb: str,
        api_key: str,
        *,
        reason: str = "Customer refused / cancelled delivery",
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        payload = {"reason": reason}
        key = idempotency_key or make_idempotency_key(awb, "rto", payload)
        data, attempts = await self._request(
            "POST", f"/v1/shipments/{awb}/rto", api_key, json_body=payload, idempotency_key=key
        )
        return {"idempotency_key": key, "attempts": attempts, "response": data}

    async def opt_out(
        self,
        awb: str,
        api_key: str,
        *,
        idempotency_key: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {}
        key = idempotency_key or make_idempotency_key(awb, "opt-out", payload)
        data, attempts = await self._request(
            "POST", f"/v1/shipments/{awb}/opt-out", api_key, json_body=payload, idempotency_key=key
        )
        return {"idempotency_key": key, "attempts": attempts, "response": data}

    async def register_webhook(
        self,
        url: str,
        api_key: str,
    ) -> dict[str, Any]:
        """Register webhook URL with Dellivery TMS (POST /v1/webhooks)."""
        data, _ = await self._request(
            "POST",
            "/v1/webhooks",
            api_key,
            json_body={"url": url},
        )
        return data if isinstance(data, dict) else {"raw": data}

    # ---------- Sandbox helpers ----------

    async def create_sandbox_tenant(self, name: str) -> dict[str, Any]:
        data, _ = await self._request(
            "POST", "/v1/sandbox/tenants", "", json_body={"name": name}, require_auth=False
        )
        return data if isinstance(data, dict) else {"raw": data}

    async def create_sandbox_ndr(
        self,
        api_key: str,
        *,
        reason_code: str,
        language: str = "hinglish",
        customer_name: str = "Aarav Sharma",
    ) -> dict[str, Any]:
        data, _ = await self._request(
            "POST",
            "/v1/sandbox/ndr",
            api_key,
            json_body={
                "reason_code": reason_code,
                "language": language,
                "customer_name": customer_name,
            },
        )
        return data if isinstance(data, dict) else {"raw": data}
