"""Brevo transactional email wrapper (wired and ready; opt-in triggers only)."""

from __future__ import annotations

import logging
from typing import Any

import httpx

logger = logging.getLogger(__name__)


class BrevoEmailService:
    """Thin async client for Brevo v3 transactional email API."""

    def __init__(
        self,
        *,
        api_key: str = "",
        sender_email: str = "",
        sender_name: str = "Dellivery NDR Rescue",
        default_ops_email: str = "",
    ) -> None:
        self.api_key = (api_key or "").strip()
        self.sender_email = (sender_email or "").strip()
        self.sender_name = (sender_name or "Dellivery NDR Rescue").strip()
        self.default_ops_email = (default_ops_email or "").strip()

    @property
    def enabled(self) -> bool:
        return bool(self.api_key and self.sender_email)

    async def send_email(
        self,
        *,
        to_email: str | None = None,
        subject: str,
        html_content: str,
        text_content: str | None = None,
    ) -> dict[str, Any]:
        """Send a transactional email via Brevo API v3."""
        if not self.enabled:
            raise RuntimeError("Brevo is not configured (set BREVO_API_KEY and BREVO_SENDER_EMAIL)")
        recipient = (to_email or self.default_ops_email).strip()
        if not recipient:
            raise ValueError("Recipient email is required (pass to_email or configure OPS_ALERT_EMAIL)")

        payload: dict[str, Any] = {
            "sender": {"name": self.sender_name, "email": self.sender_email},
            "to": [{"email": recipient}],
            "subject": subject,
            "htmlContent": html_content,
        }
        if text_content:
            payload["textContent"] = text_content

        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                "https://api.brevo.com/v3/smtp/email",
                headers={
                    "api-key": self.api_key,
                    "accept": "application/json",
                    "content-type": "application/json",
                },
                json=payload,
            )
            if resp.status_code >= 400:
                raise RuntimeError(f"Brevo HTTP {resp.status_code}: {resp.text[:200]}")
            return resp.json() if resp.text else {"status": "sent"}
