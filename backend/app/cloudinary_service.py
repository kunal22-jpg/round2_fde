"""Signed Cloudinary REST uploader for voice rescue audio and uploaded assets."""

from __future__ import annotations

import hashlib
import logging
import time
from typing import Any

import httpx

logger = logging.getLogger(__name__)


class CloudinaryService:
    """Zero-SDK signed Cloudinary uploader (no C-ext deps, works on Python 3.11-3.14)."""

    def __init__(
        self,
        *,
        cloud_name: str = "",
        api_key: str = "",
        api_secret: str = "",
        folder: str = "dellivery-ndr-rescue",
    ) -> None:
        self.cloud_name = (cloud_name or "").strip()
        self.api_key = (api_key or "").strip()
        self.api_secret = (api_secret or "").strip()
        self.folder = (folder or "dellivery-ndr-rescue").strip("/")

    @property
    def enabled(self) -> bool:
        return bool(self.cloud_name and self.api_key and self.api_secret)

    def _sign(self, params: dict[str, Any]) -> str:
        to_sign = "&".join(f"{k}={params[k]}" for k in sorted(params) if params[k] not in (None, ""))
        return hashlib.sha1(f"{to_sign}{self.api_secret}".encode("utf-8")).hexdigest()

    async def upload_bytes(
        self,
        content: bytes,
        *,
        filename: str,
        public_id: str | None = None,
        resource_type: str = "video",  # Cloudinary serves audio under resource_type=video
        subfolder: str = "voice",
    ) -> dict[str, str]:
        """Upload audio or raw files to Cloudinary and return {secure_url, public_id}."""
        if not self.enabled:
            raise RuntimeError("Cloudinary is not configured (set CLOUDINARY_* env vars)")

        timestamp = int(time.time())
        folder = f"{self.folder}/{subfolder}".strip("/")
        sign_params: dict[str, Any] = {"folder": folder, "timestamp": timestamp}
        if public_id:
            sign_params["public_id"] = public_id
        signature = self._sign(sign_params)

        url = f"https://api.cloudinary.com/v1_1/{self.cloud_name}/{resource_type}/upload"
        form_data: dict[str, Any] = {
            "api_key": self.api_key,
            "timestamp": str(timestamp),
            "folder": folder,
            "signature": signature,
        }
        if public_id:
            form_data["public_id"] = public_id

        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                url,
                data=form_data,
                files={"file": (filename, content)},
            )
            if resp.status_code >= 400:
                raise RuntimeError(f"Cloudinary upload HTTP {resp.status_code}: {resp.text[:200]}")
            data = resp.json()
            return {
                "secure_url": data["secure_url"],
                "public_id": data["public_id"],
            }
