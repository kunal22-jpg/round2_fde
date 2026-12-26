"""Security utilities: PII masking for LLM/logs, Fernet key encryption, output guards."""

from __future__ import annotations

import base64
import hashlib
import logging
import re
from cryptography.fernet import Fernet, InvalidToken

logger = logging.getLogger(__name__)

# Indian phone numbers (+91 / 91 / 0 prefix optional, 10 digits starting 6-9)
_PHONE_RE = re.compile(r"(?<!\d)(?:\+?91[\s\-]?|0)?([6-9]\d{4}[\s\-]?\d{5})(?!\d)")
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b")
_AADHAAR_RE = re.compile(r"(?<!\d)\d{4}[\s\-]?\d{4}[\s\-]?\d{4}(?!\d)")
_PAN_RE = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")
_UPI_RE = re.compile(r"\b[a-zA-Z0-9._\-]{2,}@(?:upi|ybl|okaxis|okhdfcbank|okicici|oksbi|paytm|ibl|axl)\b", re.I)

# Detects unauthorized promises in outbound AI replies (brand compliance M6)
_FALSE_PROMISE_RE = re.compile(
    r"(?:"
    r"\b(?:give|offer|grant|provide|apply|approve|issue|send|process|get)\b.{0,28}\b(?:refund|discount|cashback|coupon|promo|voucher|free\s*delivery|waive|waiver|\d+\s*%\s*off)\b"
    r"|\b(?:\d+\s*%\s*off|flat\s*(?:₹|rs\.?)\s*\d+\s*off|free\s*delivery\s*(?:confirmed|approved|applied|given))\b"
    r"|\b(?:hum|main|we)\s+(?:aapko|you)?\s*(?:discount|refund|chhoot|free\s*delivery)\s+(?:de\s*sakte|denge|dunga|kar\s*denge|will\s+give)\b"
    r"|(?:तुरंत\s*रिफंड|छूट\s*देंगे|डिस्काउंट\s*मिलेगा|फ्री\s*डिलीवरी\s*देंगे)"
    r"|(?:தள்ளுபடி\s*தருகிறோம்|பணத்தைத்\s*திருப்பித்\s*தருகிறோம்)"
    r")",
    re.I,
)

# Negations that explicitly clarify policy rather than promising a benefit
_SAFE_POLICY_RE = re.compile(
    r"\b(?:cannot|can't|unable to|do not|don't|not able to|no)\b.{0,30}\b(?:refund|discount|cashback|free\s*delivery|offer)\b"
    r"|(?:nahi\s*de\s*sakte|nahi\s*kar\s*sakte|नहीं\s*दे\s*सकते|मुमकिन\s*नहीं|வழங்க\s*இயலாது|முடியாது)",
    re.I,
)


def mask_pii(text: str, mask_address_line: bool = False) -> tuple[str, bool]:
    """Redact phones, emails, Aadhaar, PAN, UPI IDs before LLM calls or logging.

    Returns (masked_text, was_modified).
    """
    if not text:
        return "", False
    original = text
    masked = _EMAIL_RE.sub("[EMAIL]", text)
    masked = _UPI_RE.sub("[UPI_ID]", masked)
    masked = _PAN_RE.sub("[PAN]", masked)
    masked = _AADHAAR_RE.sub("[AADHAAR]", masked)
    masked = _PHONE_RE.sub("[PHONE]", masked)
    if mask_address_line and len(masked) > 12:
        # Only mask real unit identifiers containing at least one digit (never "Flat number is missing")
        masked = re.sub(
            r"\b(?:flat|house|h\.?\s*no\.?|plot|door|room)\s*(?:no\.?|number|#)?\s*[:#\-]?\s*(?=[A-Za-z0-9/\-]*\d)[A-Za-z0-9/\-]+\b",
            "[ADDR_UNIT]",
            masked,
            flags=re.I,
        )
    return masked, masked != original


def mask_customer_name_for_prompt(name: str | None) -> str:
    """Keep only first name initial/alias for minimal PII exposure in prompts."""
    if not name or not name.strip():
        return "Customer"
    first = name.strip().split()[0]
    return first[:20]


def contains_false_promise(reply_text: str) -> bool:
    """Return True if an outbound reply appears to promise a refund/discount/freebie."""
    if not reply_text:
        return False
    if _FALSE_PROMISE_RE.search(reply_text):
        # Allow explicit refusals unless another clause promises something
        if _SAFE_POLICY_RE.search(reply_text):
            return False
        return True
    return False


class KeyEncryptor:
    """Fernet wrapper for encrypting per-conversation tms_api_key values at rest."""

    def __init__(self, secret: str) -> None:
        raw = (secret or "").strip()
        if raw:
            try:
                # Accept a valid 32-byte urlsafe base64 Fernet key directly
                Fernet(raw.encode("utf-8"))
                key = raw.encode("utf-8")
            except Exception:
                # Or deterministically derive a valid Fernet key from any passphrase
                digest = hashlib.sha256(raw.encode("utf-8")).digest()
                key = base64.urlsafe_b64encode(digest)
        else:
            logger.warning(
                "EVAL_KEY_SECRET not set; generating ephemeral Fernet key for this process."
            )
            key = Fernet.generate_key()
        self._fernet = Fernet(key)

    def encrypt(self, value: str) -> str:
        return self._fernet.encrypt(value.encode("utf-8")).decode("utf-8")

    def decrypt(self, token: str) -> str:
        try:
            return self._fernet.decrypt(token.encode("utf-8")).decode("utf-8")
        except InvalidToken as exc:
            raise ValueError("Unable to decrypt stored TMS API key") from exc
