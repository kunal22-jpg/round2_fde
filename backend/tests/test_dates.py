from datetime import date

from app.dates import clamp_reattempt_date, parse_day_offset, parse_slot


def test_sunday_shifts_to_monday():
    # 2026-12-25 is Friday; +2 days = Sunday 2026-12-27 -> must shift to Monday 2026-12-28
    base = date(2026, 12, 25)
    target, shifted = clamp_reattempt_date(day_offset=2, base_date=base)
    assert shifted is True
    assert target == date(2026, 12, 28)
    assert target.weekday() != 6


def test_clamps_to_max_three_days():
    base = date(2026, 12, 21)  # Monday
    target, shifted = clamp_reattempt_date(day_offset=10, base_date=base)
    assert shifted is False
    assert target == date(2026, 12, 24)


def test_multilingual_day_and_slot_parsing():
    assert parse_day_offset("parso subah theek hai") == 2
    assert parse_slot("parso subah theek hai") == "morning"
    assert parse_day_offset("कल दोपहर भेजो") == 1
    assert parse_slot("कल दोपहर भेजो") == "afternoon"
    assert parse_day_offset("நாளை மாலை") == 1
    assert parse_slot("நாளை மாலை") == "evening"
