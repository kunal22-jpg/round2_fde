"""Explicit Asia/Kolkata (IST) date math and multilingual day/slot resolution."""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

# India Standard Time does not observe DST; fall back safely on Windows without tzdata
try:
    IST = ZoneInfo("Asia/Kolkata")
except ZoneInfoNotFoundError:
    IST = timezone(timedelta(hours=5, minutes=30), name="IST")

VALID_SLOTS = ("morning", "afternoon", "evening")

_WEEKDAY_MAP = {
    "monday": 0, "mon": 0, "somwar": 0, "somvaar": 0, "सोमवार": 0, "திங்கள்": 0,
    "tuesday": 1, "tue": 1, "mangalwar": 1, "mangalvaar": 1, "मंगलवार": 1, "செவ்வாய்": 1,
    "wednesday": 2, "wed": 2, "budhwar": 2, "budhvaar": 2, "बुधवार": 2, "புதன்": 2,
    "thursday": 3, "thu": 3, "guruwar": 3, "guruvaar": 3, "गुरुवार": 3, "வியாழன்": 3,
    "friday": 4, "fri": 4, "shukrawar": 4, "shukravaar": 4, "शुक्रवार": 4, "வெள்ளி": 4,
    "saturday": 5, "sat": 5, "shaniwar": 5, "shanivaar": 5, "शनिवार": 5, "சனி": 5,
    "sunday": 6, "sun": 6, "raviwar": 6, "ravivaar": 6, "रविवार": 6, "ஞாயிறு": 6,
}

_SLOT_LABELS = {
    "morning": "Morning (9 AM–1 PM)",
    "afternoon": "Afternoon (1–5 PM)",
    "evening": "Evening (5–9 PM)",
}


def now_ist() -> datetime:
    return datetime.now(IST)


def today_ist() -> date:
    return now_ist().date()


def clamp_reattempt_date(
    requested: date | None = None,
    day_offset: int | None = None,
    base_date: date | None = None,
) -> tuple[date, bool]:
    """Clamp re-attempt date into [today, today+3] IST and shift Sundays to Monday.

    Returns (final_date, was_sunday_shifted).
    """
    today = base_date or today_ist()
    if requested is not None:
        target = requested
    elif day_offset is not None:
        target = today + timedelta(days=day_offset)
    else:
        target = today + timedelta(days=1)

    # Enforce TMS window: [today, today + 3 days]
    max_date = today + timedelta(days=3)
    if target < today:
        target = today
    if target > max_date:
        target = max_date

    sunday_shifted = False
    if target.weekday() == 6:  # Sunday
        # Move to Monday; if that exceeds +3, shift to Saturday instead.
        if target + timedelta(days=1) <= max_date:
            target = target + timedelta(days=1)
        else:
            target = target - timedelta(days=1)
        sunday_shifted = True

    return target, sunday_shifted


def parse_slot(text: str) -> str | None:
    """Detect delivery slot in English, Hinglish, Hindi, and Tamil."""
    t = text.lower()
    if any(k in t for k in ("morning", "subah", "savere", "am", "सुबह", "सवेरे", "காலை")):
        return "morning"
    if any(k in t for k in ("afternoon", "dopahar", "dopaher", "noon", "दोपहर", "மதியம்", "பிற்பகல்")):
        return "afternoon"
    if any(k in t for k in ("evening", "shaam", "sham", "raat", "pm", "शाम", "रात", "மாலை", "இரவு")):
        return "evening"
    return None


def parse_day_offset(text: str, base_date: date | None = None) -> int | None:
    """Detect relative day offset in English, Hinglish, Hindi, and Tamil."""
    t = text.lower()
    today = base_date or today_ist()

    # Check day-after-tomorrow BEFORE tomorrow (parso vs kal, etc.)
    if any(
        k in t
        for k in (
            "day after tomorrow",
            "day after",
            "parso",
            "parson",
            "परसों",
            "நாளை மறுநாள்",
            "மறுநாள்",
            "2 days",
            "in two days",
        )
    ):
        return 2
    if any(
        k in t
        for k in (
            "tomorrow",
            "next day",
            "kal ",
            "kal,",
            "kal.",
            "कल",
            "நாளை",
        )
    ) or re.search(r"\bkal\b", t):
        return 1
    if any(k in t for k in ("3 days", "three days", "in 3 days", "after 3 days")):
        return 3
    if any(k in t for k in ("today", "aaj", "आज", "இன்று", "இன்னைக்கு")):
        return 0

    for name, wd in _WEEKDAY_MAP.items():
        if name in t:
            diff = (wd - today.weekday()) % 7
            return diff if diff <= 3 else 3

    # Explicit YYYY-MM-DD fallback
    m = re.search(r"\b(20\d{2}-\d{2}-\d{2})\b", text)
    if m:
        try:
            d = date.fromisoformat(m.group(1))
            return max(0, min(3, (d - today).days))
        except ValueError:
            pass
    return None


def format_date_human(d: date) -> str:
    return d.strftime("%a, %d %b")


def format_slot_human(slot: str) -> str:
    return _SLOT_LABELS.get(slot, slot.title())
