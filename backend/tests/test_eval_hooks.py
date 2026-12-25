import json
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from app.agent import NdrAgentOrchestrator
from app.cloudinary_service import CloudinaryService
from app.config import Settings
from app.db import AsyncDatabase
from app.email_service import BrevoEmailService
from app.llm_router import LlmResponse, MultiProviderLlmRouter
from app.main import app
from app.models import Conversation
from app.security import KeyEncryptor
from app.tms_client import TmsClient


class _HookStubLlm(MultiProviderLlmRouter):
    def __init__(self) -> None:
        super().__init__()
        self._replies = [
            "Namaste Riya! Your Plum COD order couldn't be delivered. Share a slot or reply STOP.",
            json.dumps({"language": "hinglish", "action": "reattempt", "day_offset": 2, "slot": "morning", "reply": "confirm?"}),
            "Kripya confirm karein: Monday morning slot?",
            json.dumps({"language": "hinglish", "action": "confirm_yes", "reply": "done!"}),
            "Ho gaya! Re-attempt scheduled.",
        ]

    async def chat_complete(self, messages, *, temperature=0.2, max_tokens=380, json_mode=False) -> LlmResponse:
        txt = self._replies.pop(0) if self._replies else "OK"
        return LlmResponse(content=txt, provider="Sarvam 105B", model="sarvam-105b", prompt_tokens=50, completion_tokens=20, cost_inr=0.001)


def test_eval_hooks_exact_contract(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{(tmp_path / 'hook.db').as_posix()}")
    monkeypatch.setenv("ENABLE_EVAL_HOOKS", "true")
    monkeypatch.setenv("SEED_ON_STARTUP", "false")
    monkeypatch.setenv("EVAL_KEY_SECRET", "unit-test-secret")
    from app.config import get_settings
    get_settings.cache_clear()

    def mock_tms(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/v1/ndr":
            return httpx.Response(
                200,
                json={
                    "items": [
                        {
                            "ndr_id": "NDR-EV-1",
                            "awb": "DLVEV001",
                            "brand": "Plum",
                            "reason_code": "CUSTOMER_NOT_REACHABLE",
                            "attempt_no": 1,
                            "cod_amount": 599,
                            "customer": {"name": "Riya Verma", "preferred_language": "hinglish"},
                            "address": {"line1": "12 MG Road", "city": "Mumbai", "pincode": "400013"},
                        }
                    ],
                    "next_page": None,
                },
            )
        if req.url.path == "/v1/shipments/DLVEV001":
            return httpx.Response(200, json={"awb": "DLVEV001", "status": "ndr"})
        if req.url.path == "/v1/shipments/DLVEV001/reattempt":
            assert req.headers.get("Idempotency-Key")
            return httpx.Response(200, json={"status": "scheduled"})
        return httpx.Response(404)

    with TestClient(app) as client:
        db = app.state.db
        tms = TmsClient(base_url="https://tms.test", max_rpm=100, transport=httpx.MockTransport(mock_tms))
        llm = _HookStubLlm()
        app.state.tms = tms
        app.state.llm = llm
        app.state.cloudinary = CloudinaryService()
        app.state.brevo = BrevoEmailService()
        app.state.encryptor = KeyEncryptor("unit-test-secret")
        app.state.agent = NdrAgentOrchestrator(db, tms, llm)

        assert client.get("/health").json() == {"status": "ok"}

        r_start = client.post("/api/eval/conversations", json={"awb": "DLVEV001", "tms_api_key": "secret-tenant-key"})
        assert r_start.status_code == 200
        body = r_start.json()
        assert body["conversation_id"] and body["messages"][0]["text"]
        cid = body["conversation_id"]

        r_t1 = client.post(f"/api/eval/conversations/{cid}/messages", json={"text": "Parso subah theek hai"})
        assert r_t1.status_code == 200 and r_t1.json()["messages"][0]["text"]

        r_t2 = client.post(f"/api/eval/conversations/{cid}/messages", json={"text": "Haan sahi hai"})
        assert r_t2.status_code == 200 and r_t2.json()["messages"][0]["text"]

        # Verify gated when ENABLE_EVAL_HOOKS=false
        app.state.settings = Settings(enable_eval_hooks=False, database_url=f"sqlite+aiosqlite:///{(tmp_path / 'hook.db').as_posix()}")
        assert client.post("/api/eval/conversations", json={"awb": "X", "tms_api_key": "Y"}).status_code == 404

        # Verify providers status endpoint never leaks secrets
        prov = client.get("/api/ops/providers").json()
        assert "sarvam_api_key" not in json.dumps(prov).lower()
    get_settings.cache_clear()
