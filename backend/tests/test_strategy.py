"""Strategy engine tests — each rule exercised in isolation."""
from app.services.strategy import RaceContext, recommend
from app.services.tyre_model import DegradationEstimate


def tyres(life_used: float, deg: float = 0.1, remaining: int = 10) -> DegradationEstimate:
    return DegradationEstimate(
        degradation_s_per_lap=deg,
        estimated_life_laps=30,
        laps_remaining=remaining,
        life_used_pct=life_used,
        confidence=0.8,
        reasoning=["test"],
    )


def ctx(**kw) -> RaceContext:
    defaults = dict(lap=30, total_laps=57, gap_ahead_s=None, gap_behind_s=None)
    defaults.update(kw)
    return RaceContext(**defaults)


class TestRules:
    def test_critical_wear_pits_now(self):
        d = recommend(tyres(95.0), ctx(), tyre_age=28)
        assert d.action == "PIT_NOW"
        assert d.confidence >= 0.8

    def test_undercut_when_gap_inside_pit_window(self):
        d = recommend(tyres(60.0), ctx(gap_ahead_s=10.0, rival_ahead_tyre_age=20), tyre_age=18)
        assert d.action == "UNDERCUT"
        assert d.expected_gain_s > 0

    def test_no_undercut_when_gap_too_big(self):
        d = recommend(tyres(60.0), ctx(gap_ahead_s=35.0), tyre_age=18)
        assert d.action == "STAY_OUT"

    def test_overcut_against_older_tyres_behind(self):
        d = recommend(
            tyres(40.0),
            ctx(gap_behind_s=5.0, rival_behind_tyre_age=25),
            tyre_age=10,
        )
        assert d.action == "OVERCUT"

    def test_stay_out_default(self):
        d = recommend(tyres(30.0), ctx(), tyre_age=9)
        assert d.action == "STAY_OUT"

    def test_no_pointless_stop_near_finish(self):
        d = recommend(tyres(95.0), ctx(lap=55, total_laps=57), tyre_age=30)
        assert d.action == "STAY_OUT"
        assert d.confidence >= 0.9

    def test_every_decision_explains_itself(self):
        for life in (20.0, 60.0, 95.0):
            d = recommend(tyres(life), ctx(gap_ahead_s=15.0), tyre_age=15)
            assert d.reasoning, f"no reasoning at life={life}"
            assert d.assumptions
            assert 0.0 <= d.confidence <= 1.0
