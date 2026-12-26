"""FastAPI entrypoint serving API routes, exact eval hooks, and built Vite SPA."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .agent import NdrAgentOrchestrator
from .cloudinary_service import CloudinaryService
from .config import get_settings
from .db import AsyncDatabase
from .email_service import BrevoEmailService
from .llm_router import MultiProviderLlmRouter
from .routes import eval_hooks, ops, voice, webhooks
from .security import KeyEncryptor
from .tms_client import TmsClient

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    db = AsyncDatabase(settings.async_database_url)
    try:
        await db.init_schema()
        if settings.seed_on_startup:
            seeded = await db.seed_from_pilot_pack(settings.resolved_data_dir, sample_limit=settings.seed_limit)
            if seeded:
                logger.info("Seeded %d pilot shipments into database", seeded)
    except Exception as exc:
        logger.warning(
            "Startup DB init skipped due to transient error (will retry on DB requests): %s",
            type(exc).__name__,
        )

    tms = TmsClient(
        base_url=settings.tms_base_url,
        max_rpm=settings.tms_max_rpm,
        timeout_seconds=settings.tms_timeout_seconds,
        max_retries=settings.tms_max_retries,
    )
    llm = MultiProviderLlmRouter(
        sarvam_api_key=settings.sarvam_api_key,
        sarvam_base_url=settings.sarvam_base_url,
        sarvam_llm_model=settings.sarvam_llm_model,
        sarvam_prism_model=settings.sarvam_prism_model,
        sarvam_stt_model=settings.sarvam_stt_model,
        sarvam_tts_model=settings.sarvam_tts_model,
        sarvam_tts_speaker=settings.sarvam_tts_speaker,
        sarvam_translate_model=settings.sarvam_translate_model,
        groq_api_key=settings.groq_api_key,
        groq_base_url=settings.groq_base_url,
        groq_model=settings.groq_model,
        gemini_api_key=settings.gemini_api_key,
        gemini_model=settings.gemini_model,
        elevenlabs_api_key=settings.elevenlabs_api_key,
        elevenlabs_voice_id=settings.elevenlabs_voice_id,
        elevenlabs_model=settings.elevenlabs_model,
        timeout_seconds=settings.sarvam_timeout_seconds,
    )
    cloudinary = CloudinaryService(
        cloud_name=settings.cloudinary_cloud_name,
        api_key=settings.cloudinary_api_key,
        api_secret=settings.cloudinary_api_secret,
        folder=settings.cloudinary_folder,
    )
    brevo = BrevoEmailService(
        api_key=settings.brevo_api_key,
        sender_email=settings.brevo_sender_email,
        sender_name=settings.brevo_sender_name,
        default_ops_email=settings.ops_alert_email,
    )
    encryptor = KeyEncryptor(settings.eval_key_secret)
    agent = NdrAgentOrchestrator(db=db, tms=tms, llm=llm)

    app.state.settings = settings
    app.state.db = db
    app.state.tms = tms
    app.state.llm = llm
    app.state.cloudinary = cloudinary
    app.state.brevo = brevo
    app.state.encryptor = encryptor
    app.state.agent = agent

    logger.info(
        "API started | eval_hooks=%s | llm=%s | cloudinary=%s | brevo=%s",
        settings.enable_eval_hooks,
        llm.status_summary(),
        cloudinary.enabled,
        brevo.enabled,
    )
    try:
        yield
    finally:
        await db.dispose()


app = FastAPI(title="Dellivery NDR Rescue API", version="2.0.0", lifespan=lifespan)

settings = get_settings()
app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health", tags=["health"])
async def health() -> dict[str, str]:
    """Pure in-process health check for Render/UptimeRobot keep-alive."""
    return {"status": "ok"}


app.include_router(eval_hooks.router)
app.include_router(ops.router)
app.include_router(voice.router)
app.include_router(webhooks.router)

dist_dir = Path(settings.resolved_frontend_dist_dir)
if dist_dir.exists() and (dist_dir / "index.html").exists():
    assets_dir = dist_dir / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        candidate = (dist_dir / full_path).resolve()
        if full_path and candidate.is_file() and dist_dir.resolve() in candidate.parents:
            return FileResponse(str(candidate))
        return FileResponse(str(dist_dir / "index.html"))
