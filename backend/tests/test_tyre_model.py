"""Tyre model tests — pure functions, no FastF1/network needed."""
from app.services.tyre_model import clean_stint_laps, estimate_degradation, fit_degradation_rate


def make_stint(base: float, deg: float, laps: int) -> list[float]:
    return [base + deg * i for i in range(laps)]


class TestCleanStintLaps:
    def test_removes_outliers(self):
        laps = [90.0, 90.2, 90.1, 105.0, 90.3]  # 105s = traffic/safety car
        assert 105.0 not in clean_stint_laps(laps)

    def test_keeps_normal_laps(self):
        laps = make_stint(90.0, 0.1, 10)
        assert len(clean_stint_laps(laps)) == 10

    def test_empty(self):
        assert clean_stint_laps([]) == []


class TestFitDegradationRate:
    def test_recovers_known_slope(self):
        slope = fit_degradation_rate(make_stint(90.0, 0.12, 15))
        assert abs(slope - 0.12) < 0.01

    def test_too_few_laps_returns_none(self):
        assert fit_degradation_rate([90.0, 90.1]) is None

    def test_negative_slope_detected(self):
        assert fit_degradation_rate(make_stint(92.0, -0.1, 10)) < 0


class TestEstimateDegradation:
    def test_high_deg_shortens_life(self):
        heavy = estimate_degradation("MEDIUM", 10, make_stint(90.0, 0.30, 12))
        light = estimate_degradation("MEDIUM", 10, make_stint(90.0, 0.05, 12))
        assert heavy.estimated_life_laps < light.estimated_life_laps

    def test_short_stint_falls_back_with_low_confidence(self):
        est = estimate_degradation("SOFT", 2, [90.0, 90.1])
        assert est.confidence <= 0.5
        assert est.reasoning  # must always explain itself

    def test_life_used_capped_at_100(self):
        est = estimate_degradation("SOFT", 60, make_stint(90.0, 0.2, 20))
        assert est.life_used_pct <= 100.0

    def test_unknown_compound_uses_default(self):
        est = estimate_degradation(None, 5, make_stint(90.0, 0.08, 10))
        assert est.estimated_life_laps > 0

    def test_always_explains(self):
        est = estimate_degradation("HARD", 15, make_stint(91.0, 0.06, 15))
        assert len(est.reasoning) >= 1
        assert 0.0 <= est.confidence <= 1.0
