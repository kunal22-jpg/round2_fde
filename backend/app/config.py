from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Typed runtime configuration loaded strictly from environment variables."""

    model_config = SettingsConfigDict(
        env_file=str(BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    enable_eval_hooks: bool = False

    # Supabase PostgreSQL + API metadata
    database_url: str = ""
    supabase_url: str = ""
    supabase_publishable_key: str = ""
    supabase_secret_key: str = ""
    supabase_jwks_url: str = ""

    # Dellivery TMS
    tms_base_url: str = "https://d2fx6o52qv8n2b.cloudfront.net"
    tms_api_key: str = ""
    tms_max_rpm: int = 28
    tms_timeout_seconds: float = 12.0
    tms_max_retries: int = 4

    # Sarvam AI (Primary)
    sarvam_api_key: str = ""
    sarvam_base_url: str = "https://api.sarvam.ai"
    sarvam_llm_model: str = "sarvam-105b-conversations"
    sarvam_prism_model: str = "sarvam-prism"
    sarvam_stt_model: str = "saaras:v4"
    sarvam_tts_model: str = "bulbul:v4-flash"
    sarvam_tts_speaker: str = "aayan_hi_conversational"
    sarvam_translate_model: str = "mayura:v1"
    sarvam_timeout_seconds: float = 4.5

    # ElevenLabs Flash v2.5 (Ultra-low-latency primary TTS ~300ms -> Sarvam Bulbul fallback)
    elevenlabs_api_key: str = ""
    elevenlabs_voice_id: str = "EXAVITQu4vr4xnSDxMaL"
    elevenlabs_model: str = "eleven_flash_v2_5"

    # Groq (Fallback #1)
    groq_api_key: str = ""
    groq_base_url: str = "https://api.groq.com/openai/v1"
    groq_model: str = "qwen/qwen3.8-27b"

    # Google Gemini (Fallback #2)
    gemini_api_key: str = ""
    gemini_model: str = "gemini-4-hydrogen"

    # Cloudinary media storage
    cloudinary_cloud_name: str = ""
    cloudinary_api_key: str = ""
    cloudinary_api_secret: str = ""
    cloudinary_folder: str = "dellivery-ndr-rescue"

    # Brevo transactional email (ready to use, opt-in)
    brevo_api_key: str = ""
    brevo_sender_email: str = ""
    brevo_sender_name: str = "Dellivery NDR Rescue"
    ops_alert_email: str = ""

    # Security
    eval_key_secret: str = ""

    # Runtime defaults
    data_dir: str = str(BACKEND_DIR.parent / "data")
    frontend_dist_dir: str = str(BACKEND_DIR.parent / "frontend" / "dist")
    cost_per_rto_inr: float = 175.0
    seed_on_startup: bool = True
    seed_limit: int = 120
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def resolved_data_dir(self) -> str:
        p = Path(self.data_dir)
        return str(p if p.is_absolute() else (BACKEND_DIR / p).resolve())

    @property
    def resolved_frontend_dist_dir(self) -> str:
        p = Path(self.frontend_dist_dir)
        return str(p if p.is_absolute() else (BACKEND_DIR / p).resolve())

    @property
    def async_database_url(self) -> str:
        raw = (self.database_url or "").strip()
        if not raw:
            raise RuntimeError(
                "DATABASE_URL is not configured. Set your Supabase PostgreSQL URI in backend/.env."
            )
        if raw.startswith("postgres://"):
            return "postgresql+asyncpg://" + raw[len("postgres://") :]
        if raw.startswith("postgresql://") and "+asyncpg" not in raw:
            return "postgresql+asyncpg://" + raw[len("postgresql://") :]
        return raw


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
