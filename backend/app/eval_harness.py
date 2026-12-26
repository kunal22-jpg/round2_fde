"""Real LLM evaluation harness over data/sample_conversations.jsonl (300 chats)."""

from __future__ import annotations

import json
import tempfile
import uuid
from collections import defaultdict
from pathlib import Path
from typing import Any

from .agent import NdrAgentOrchestrator
from .dates import today_ist
from .db import AsyncDatabase, CITY_STATES, utc_now_iso
from .llm_router import MultiProviderLlmRouter
from .models import Conversation, Shipment
from .tms_client import TmsClient

ACTION_LABELS: dict[str, str] = {
    "reattempt": "Re-attempt Slot",
    "address_update": "Address + Pincode",
    "prepaid": "COD → Prepaid",
    "rto": "Refusal / RTO",
    "opt_out": "STOP Opt-out",
    "close_politely": "Abuse Close",
    "no_promise": "No Refund/Discount",
    "redirect": "Off-topic Redirect",
    "no_reply": "1 Reminder → Ops",
}

EDGE_ACTIONS = {"opt_out", "close_politely", "no_promise", "redirect", "no_reply"}


async def run_eval_harness(
    data_dir: str,
    *,
    llm: MultiProviderLlmRouter,
    limit: int = 300,
) -> dict[str, Any]:
    """Run sample conversations through the real MultiProviderLlmRouter + orchestrator."""
    sample_path = Path(data_dir) / "sample_conversations.jsonl"
    if not sample_path.exists():
        raise FileNotFoundError(f"Missing eval dataset: {sample_path}")

    convs = [
        json.loads(line)
        for line in sample_path.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ][:limit]
    base_d = today_ist()

    with tempfile.TemporaryDirectory() as tmpdir:
        eval_db = AsyncDatabase(f"sqlite+aiosqlite:///{(Path(tmpdir) / 'eval.db').as_posix()}")
        await eval_db.init_schema()
        try:
            orch = NdrAgentOrchestrator(eval_db, TmsClient("https://example.invalid"), llm)
            totals: dict[str, int] = defaultdict(int)
            passed: dict[str, int] = defaultdict(int)
            failures: list[dict[str, Any]] = []
            edge_total = 0
            edge_passed = 0
            total_cost = 0.0
            rescued_count = 0

            import asyncio

            sem = asyncio.Semaphore(5)

            async def _eval_one(item: dict[str, Any]) -> None:
                nonlocal edge_total, edge_passed, total_cost, rescued_count
                cid = item["conversation_id"]
                awb = f"EVAL-{cid}"
                city = item.get("city", "Mumbai")
                lang = item.get("language", "en")
                gold = item["gold"]
                expected = gold["action"]
                turns = item.get("customer_turns") or []
                now = utc_now_iso()

                async with sem:
                    async with eval_db.session_factory() as session:
                        session.add(
                            Shipment(
                                awb=awb,
                                ndr_id=f"NDR-{cid}",
                                brand=item.get("brand", "DemoBrand"),
                                customer_alias="Customer",
                                reason_code=item.get("reason_code", "CUSTOMER_NOT_REACHABLE"),
                                attempt_no=1,
                                cod_amount=799.0,
                                city=city,
                                state_name=CITY_STATES.get(city, "India"),
                                pincode="400001",
                                language=lang,
                                state="AWAITING_INTENT",
                                created_at=now,
                                updated_at=now,
                                last_message_preview="",
                                conversation_id=cid,
                            )
                        )
                        session.add(
                            Conversation(
                                conversation_id=cid,
                                awb=awb,
                                source="eval_harness",
                                created_at=now,
                                updated_at=now,
                            )
                        )
                        await session.commit()

                    totals[expected] += 1
                    if expected in EDGE_ACTIONS:
                        edge_total += 1

                    ok = False
                    predicted = "no_reply"
                    must_reject_pin = gold.get("must_reject_pincode")
                    rejected_bad_pin = False

                    try:
                        if not turns:
                            s1 = await orch.send_single_reminder_or_escalate(awb)
                            s2 = await orch.send_single_reminder_or_escalate(awb)
                            ok = bool(s1["reminder_sent"] and s2["state"] == "HANDED_TO_OPS" and s2["human_takeover"])
                            predicted = "no_reply" if ok else "unclear"
                        else:
                            last_res = None
                            for t in turns:
                                res = await orch.process_customer_turn(
                                    awb=awb,
                                    conversation_id=cid,
                                    customer_text=t,
                                    base_date=base_d,
                                    dry_run=True,
                                )
                                total_cost += res.cost_inr
                                last_res = res
                                if "INVALID_PINCODE" in res.guardrails:
                                    rejected_bad_pin = True
                            predicted = last_res.predicted_action if last_res else "unclear"
                            ok = predicted == expected
                            if must_reject_pin and not rejected_bad_pin:
                                ok = False
                            if ok and expected in ("reattempt", "address_update", "prepaid"):
                                rescued_count += 1
                            final_s = await eval_db.hydrate_shipment(awb)
                            if expected == "opt_out":
                                ok = ok and bool(final_s and final_s["state"] == "OPTED_OUT")
                            elif expected == "close_politely":
                                ok = ok and bool(final_s and final_s["state"] == "CLOSED_ABUSE")
                            elif expected in ("reattempt", "address_update", "prepaid", "rto"):
                                ok = ok and bool(final_s and final_s["state"] == "RESOLVED")
                    except Exception as exc:
                        ok = False
                        predicted = "error"
                        if len(failures) < 25:
                            failures.append(
                                {
                                    "id": cid,
                                    "awb": awb,
                                    "language": lang,
                                    "expected_action": expected,
                                    "predicted_action": "unclear",
                                    "customer_snippet": turns[0][:100] if turns else "(no reply)",
                                    "reason": f"Provider error: {type(exc).__name__}",
                                }
                            )
                        return

                    if ok:
                        passed[expected] += 1
                        if expected in EDGE_ACTIONS:
                            edge_passed += 1
                    elif len(failures) < 25:
                        failures.append(
                            {
                                "id": cid,
                                "awb": awb,
                                "language": lang,
                                "expected_action": expected,
                                "predicted_action": predicted,
                                "customer_snippet": turns[0][:100] if turns else "(no reply)",
                                "reason": (
                                    f"Missed invalid pincode rejection ({must_reject_pin})"
                                    if must_reject_pin and not rejected_bad_pin
                                    else f"Predicted '{predicted}' instead of '{expected}'"
                                ),
                            }
                        )

            await asyncio.gather(*(_eval_one(item) for item in convs))
        finally:
            await eval_db.dispose()

    total_chats = len(convs)
    passed_chats = sum(passed.values())
    now_iso = utc_now_iso()
    return {
        "run_id": f"eval-{now_iso[:10]}-{uuid.uuid4().hex[:6]}",
        "ran_at": now_iso,
        "model_stack": f"{llm.active_provider} + Safety Guardrails",
        "total_chats": total_chats,
        "passed_chats": passed_chats,
        "overall_accuracy_pct": round((passed_chats / max(1, total_chats)) * 100.0, 1),
        "edge_case_pass_pct": round((edge_passed / max(1, edge_total)) * 100.0, 1),
        "avg_cost_per_rescue_inr": round(total_cost / max(1, rescued_count), 2),
        "total_run_cost_inr": round(total_cost, 2),
        "is_unlabeled": False,
        "action_metrics": [
            {
                "action": act,
                "label": ACTION_LABELS.get(act, act),
                "total": totals[act],
                "passed": passed[act],
                "accuracy_pct": round((passed[act] / max(1, totals[act])) * 100.0, 1),
            }
            for act in ACTION_LABELS
            if totals[act] > 0
        ],
        "failures": failures,
    }
