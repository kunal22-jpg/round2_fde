"""Multi-provider LLM router: Sarvam 105B (primary) -> Groq -> Gemini (circuit-breaker fallbacks).

ZERO hardcoded fake replies: every conversational message and structured intent extraction
comes from a live LLM provider. If no provider is configured or all fail, raises
AllProvidersFailedError clearly so nothing fails silently.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass
from typing import Any

import httpx

logger = logging.getLogger(__name__)

LANG_TO_BCP47: dict[str, str] = {
    "en": "en-IN",
    "hi": "hi-IN",
    "hinglish": "hi-IN",
    "ta": "ta-IN",
    "bn": "bn-IN",
    "te": "te-IN",
    "mr": "mr-IN",
    "gu": "gu-IN",
    "kn": "kn-IN",
    "ml": "ml-IN",
    "pa": "pa-IN",
}

# Approximate blended unit costs in INR (transparent unit-economics tracking)
PROVIDER_RATES_INR = {
    "sarvam": (10.0 / 1_000_000, 25.0 / 1_000_000),  # ₹10/1M in, ₹25/1M out (Sarvam 105B)
    "groq": (5.0 / 1_000_000, 15.0 / 1_000_000),     # nominal tracking (free tier = ₹0 billed)
    "gemini": (6.0 / 1_000_000, 20.0 / 1_000_000),   # nominal tracking (free tier = ₹0 billed)
}

COST_PRISM_CALL_INR = 0.01
COST_STT_TURN_INR = 0.45
COST_TTS_TURN_INR = 0.40


class AllProvidersFailedError(RuntimeError):
    """Raised when every configured LLM provider fails or none are configured."""


@dataclass
class LlmResponse:
    content: str
    provider: str
    model: str
    prompt_tokens: int
    completion_tokens: int
    cost_inr: float


def extract_json_object(raw: str) -> dict[str, Any]:
    """Extract JSON object from LLM text (handles optional markdown code fences)."""
    cleaned = raw.strip()
    fence = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", cleaned, re.S | re.I)
    if fence:
        cleaned = fence.group(1)
    else:
        brace = re.search(r"\{.*\}", cleaned, re.S)
        if brace:
            cleaned = brace.group(0)
    return json.loads(cleaned)


class MultiProviderLlmRouter:
    """Routes LLM calls across Sarvam 105B -> Groq -> Gemini with failover + Sarvam media APIs."""

    def __init__(
        self,
        *,
        sarvam_api_key: str = "",
        sarvam_base_url: str = "https://api.sarvam.ai",
        sarvam_llm_model: str = "sarvam-105b-conversations",
        sarvam_prism_model: str = "sarvam-prism",
        sarvam_stt_model: str = "saaras:v4",
        sarvam_tts_model: str = "bulbul:v4-flash",
        sarvam_tts_speaker: str = "aayan_hi_conversational",
        sarvam_translate_model: str = "mayura:v1",
        groq_api_key: str = "",
        groq_base_url: str = "https://api.groq.com/openai/v1",
        groq_model: str = "qwen/qwen3.8-27b",
        gemini_api_key: str = "",
        gemini_model: str = "gemini-4-hydrogen",
        elevenlabs_api_key: str = "",
        elevenlabs_voice_id: str = "EXAVITQu4vr4xnSDxMaL",
        elevenlabs_model: str = "eleven_flash_v2_5",
        timeout_seconds: float = 18.0,
    ) -> None:
        self.sarvam_api_key = (sarvam_api_key or "").strip()
        self.sarvam_base_url = sarvam_base_url.rstrip("/")
        self.sarvam_llm_model = sarvam_llm_model
        self.sarvam_prism_model = sarvam_prism_model
        self.sarvam_stt_model = sarvam_stt_model
        self.sarvam_tts_model = sarvam_tts_model
        self.sarvam_tts_speaker = sarvam_tts_speaker
        self.sarvam_translate_model = sarvam_translate_model

        self.groq_api_key = (groq_api_key or "").strip()
        self.groq_base_url = groq_base_url.rstrip("/")
        self.groq_model = groq_model

        self.gemini_api_key = (gemini_api_key or "").strip()
        self.gemini_model = gemini_model
        self.elevenlabs_api_key = (elevenlabs_api_key or "").strip()
        self.elevenlabs_voice_id = elevenlabs_voice_id or "EXAVITQu4vr4xnSDxMaL"
        self.elevenlabs_model = elevenlabs_model or "eleven_flash_v2_5"
        self.timeout_seconds = timeout_seconds

        self.active_provider: str = self._initial_provider_label()
        self.provider_errors: dict[str, str] = {}

    def _initial_provider_label(self) -> str:
        if self.sarvam_api_key:
            return "Sarvam 105B"
        if self.groq_api_key:
            return "Groq Fallback"
        if self.gemini_api_key:
            return "Gemini Fallback"
        return "Sarvam 105B"

    def status_summary(self) -> dict[str, Any]:
        return {
            "active_provider": self.active_provider,
            "sarvam_configured": bool(self.sarvam_api_key),
            "groq_configured": bool(self.groq_api_key),
            "gemini_configured": bool(self.gemini_api_key),
            "elevenlabs_configured": bool(self.elevenlabs_api_key),
            "last_errors": dict(self.provider_errors),
        }

    def _estimate_cost(self, provider: str, in_tok: int, out_tok: int) -> float:
        r_in, r_out = PROVIDER_RATES_INR.get(provider, (0.0, 0.0))
        return round(in_tok * r_in + out_tok * r_out, 5)

    async def chat_complete(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float = 0.2,
        max_tokens: int = 380,
        json_mode: bool = False,
    ) -> LlmResponse:
        """Execute chat completion with ordered failover: Sarvam 105B -> Groq -> Gemini."""
        errors: list[str] = []

        if self.sarvam_api_key:
            try:
                res = await self._call_openai_compat(
                    provider="sarvam",
                    label="Sarvam 105B",
                    url=f"{self.sarvam_base_url}/v2/chat/completions",
                    api_key=self.sarvam_api_key,
                    model=self.sarvam_llm_model,
                    messages=messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    json_mode=json_mode,
                    extra_headers={"api-subscription-key": self.sarvam_api_key},
                )
                self.active_provider = "Sarvam 105B"
                self.provider_errors.pop("sarvam", None)
                return res
            except Exception as exc:
                msg = f"sarvam: {exc}"
                logger.warning("LLM failover from %s", msg)
                self.provider_errors["sarvam"] = str(exc)[:180]
                errors.append(msg)

        if self.groq_api_key:
            try:
                res = await self._call_openai_compat(
                    provider="groq",
                    label="Groq Fallback",
                    url=f"{self.groq_base_url}/chat/completions",
                    api_key=self.groq_api_key,
                    model=self.groq_model,
                    messages=messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    json_mode=json_mode,
                )
                self.active_provider = "Groq Fallback"
                self.provider_errors.pop("groq", None)
                return res
            except Exception as exc:
                msg = f"groq: {exc}"
                logger.warning("LLM failover from %s", msg)
                self.provider_errors["groq"] = str(exc)[:180]
                errors.append(msg)

        if self.gemini_api_key:
            try:
                res = await self._call_gemini(
                    messages=messages,
                    temperature=temperature,
                    max_tokens=max_tokens,
                )
                self.active_provider = "Gemini Fallback"
                self.provider_errors.pop("gemini", None)
                return res
            except Exception as exc:
                msg = f"gemini: {exc}"
                logger.warning("LLM failover from %s", msg)
                self.provider_errors["gemini"] = str(exc)[:180]
                errors.append(msg)

        detail = "; ".join(errors) if errors else "No LLM API keys configured (set SARVAM_API_KEY, GROQ_API_KEY, or GEMINI_API_KEY)"
        raise AllProvidersFailedError(detail)

    async def _call_openai_compat(
        self,
        *,
        provider: str,
        label: str,
        url: str,
        api_key: str,
        model: str,
        messages: list[dict[str, str]],
        temperature: float,
        max_tokens: int,
        json_mode: bool = False,
        extra_headers: dict[str, str] | None = None,
    ) -> LlmResponse:
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            **(extra_headers or {}),
        }
        payload: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
        async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
            resp = await client.post(
                url,
                headers=headers,
                json=payload,
            )
            if resp.status_code >= 400:
                raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:160]}")
            data = resp.json()
            msg = data.get("choices", [{}])[0].get("message", {}) or {}
            content = (msg.get("content") or "").strip()
            if not content:
                raise RuntimeError("Empty response content")
            usage = data.get("usage") or {}
            in_tok = int(usage.get("prompt_tokens") or 0)
            out_tok = int(usage.get("completion_tokens") or 0)
            return LlmResponse(
                content=content,
                provider=label,
                model=model,
                prompt_tokens=in_tok,
                completion_tokens=out_tok,
                cost_inr=self._estimate_cost(provider, in_tok, out_tok),
            )

    async def _call_gemini(
        self,
        *,
        messages: list[dict[str, str]],
        temperature: float,
        max_tokens: int,
    ) -> LlmResponse:
        system_parts = [m["content"] for m in messages if m["role"] == "system"]
        convo_lines = [
            f"{'Customer' if m['role'] == 'user' else 'Assistant'}: {m['content']}"
            for m in messages
            if m["role"] != "system"
        ]
        prompt = ("\n\n".join(system_parts) + "\n\n" if system_parts else "") + "\n".join(convo_lines)

        async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
            # Support Gemini Interactions API (gemini-4-* / AQ.* keys) as primary Gemini path
            resp = await client.post(
                "https://generativelanguage.googleapis.com/v1beta/interactions",
                headers={
                    "Content-Type": "application/json",
                    "x-goog-api-key": self.gemini_api_key,
                },
                json={
                    "model": self.gemini_model,
                    "input": prompt,
                },
            )
            if resp.status_code >= 400:
                raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:160]}")
            data = resp.json()
            text = ""
            outputs = data.get("outputs") or []
            for item in outputs:
                if isinstance(item, dict) and item.get("text"):
                    text += str(item["text"])
            if not text and isinstance(data.get("output"), str):
                text = data["output"]
            if not text and data.get("candidates"):
                parts = (data["candidates"][0].get("content") or {}).get("parts") or []
                text = "".join(p.get("text", "") for p in parts)
            text = text.strip()
            if not text:
                raise RuntimeError(f"Empty Gemini response: {str(data)[:160]}")
            usage = data.get("usage") or data.get("usageMetadata") or {}
            in_tok = int(usage.get("total_input_tokens") or usage.get("promptTokenCount") or 0)
            out_tok = int(usage.get("total_output_tokens") or usage.get("candidatesTokenCount") or 0)
            return LlmResponse(
                content=text,
                provider="Gemini Fallback",
                model=self.gemini_model,
                prompt_tokens=in_tok,
                completion_tokens=out_tok,
                cost_inr=self._estimate_cost("gemini", in_tok, out_tok),
            )

    # ---------- Sarvam Specialized APIs ----------

    async def prism_decide(
        self,
        state_text: str,
        questions: dict[str, dict[str, Any]],
    ) -> tuple[dict[str, Any] | None, float]:
        if not self.sarvam_api_key:
            return None, 0.0
        try:
            async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
                resp = await client.post(
                    f"{self.sarvam_base_url}/v2/systemone",
                    headers={
                        "Authorization": f"Bearer {self.sarvam_api_key}",
                        "api-subscription-key": self.sarvam_api_key,
                        "Content-Type": "application/json",
                    },
                    json={"model": self.sarvam_prism_model, "state": state_text, "questions": questions},
                )
                if resp.status_code >= 400:
                    logger.warning("Sarvam Prism returned %d", resp.status_code)
                    return None, 0.0
                return resp.json(), COST_PRISM_CALL_INR
        except Exception as exc:
            logger.warning("Sarvam Prism error: %s", exc)
            return None, 0.0

    async def speech_to_text(
        self,
        audio_bytes: bytes,
        filename: str = "audio.wav",
        content_type: str = "audio/wav",
    ) -> tuple[str | None, str | None, float]:
        if not self.sarvam_api_key or not audio_bytes:
            return None, None, 0.0
        async with httpx.AsyncClient(timeout=self.timeout_seconds) as client:
            resp = await client.post(
                f"{self.sarvam_base_url}/speech-to-text",
                headers={"api-subscription-key": self.sarvam_api_key},
                files={"file": (filename, audio_bytes, content_type)},
                data={"model": self.sarvam_stt_model, "mode": "codemix"},
            )
            if resp.status_code >= 400:
                raise RuntimeError(f"Saaras STT HTTP {resp.status_code}: {resp.text[:160]}")
            data = resp.json()
            return (
                (data.get("transcript") or "").strip() or None,
                data.get("language_code"),
                COST_STT_TURN_INR,
            )

    async def text_to_speech(
        self,
        text: str,
        language: str = "hinglish",
    ) -> tuple[str | None, float]:
        """Fast natural TTS: ElevenLabs Flash v2.5 primary for all languages -> Sarvam Bulbul v4 Flash fallback."""
        if not text.strip():
            return None, 0.0
        import base64

        async def _try_elevenlabs() -> tuple[str | None, float]:
            if not self.elevenlabs_api_key:
                return None, 0.0
            try:
                async with httpx.AsyncClient(timeout=8.0) as client:
                    resp = await client.post(
                        "https://api.elevenlabs.io/v1/text-to-speech/CwhRBWXzGAHq8TQ4Fs17",
                        params={"output_format": "mp3_22050_32"},
                        headers={
                            "xi-api-key": self.elevenlabs_api_key,
                            "Content-Type": "application/json",
                            "Accept": "audio/mpeg",
                        },
                        json={
                            "text": text[:2000],
                            "model_id": self.elevenlabs_model,
                            "voice_settings": {
                                "stability": 0.48,
                                "similarity_boost": 0.78,
                            },
                        },
                    )
                    if resp.status_code < 400 and resp.content:
                        return base64.b64encode(resp.content).decode("ascii"), 0.15
                    logger.warning("ElevenLabs TTS returned %d: %s", resp.status_code, resp.text[:140])
            except Exception as exc:
                logger.warning("ElevenLabs TTS error: %s", exc)
            return None, 0.0

        async def _try_sarvam_bulbul() -> tuple[str | None, float]:
            if not self.sarvam_api_key:
                return None, 0.0
            lang_code = LANG_TO_BCP47.get(language, "hi-IN")
            try:
                async with httpx.AsyncClient(timeout=10.0) as client:
                    resp = await client.post(
                        f"{self.sarvam_base_url}/text-to-speech",
                        headers={
                            "api-subscription-key": self.sarvam_api_key,
                            "Content-Type": "application/json",
                        },
                        json={
                            "text": text[:2500],
                            "language_code": lang_code,
                            "model": self.sarvam_tts_model,
                            "speaker": self.sarvam_tts_speaker,
                        },
                    )
                    if resp.status_code < 400:
                        audios = resp.json().get("audios") or []
                        if audios:
                            return audios[0], COST_TTS_TURN_INR
                    logger.warning("Bulbul TTS HTTP %d: %s", resp.status_code, resp.text[:140])
            except Exception as exc:
                logger.warning("Bulbul TTS error: %s", exc)
            return None, 0.0

        b64, cost = await _try_elevenlabs()
        if b64:
            return b64, cost
        return await _try_sarvam_bulbul()
