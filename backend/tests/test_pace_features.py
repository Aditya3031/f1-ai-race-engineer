"""Feature engineering tests — the train/serve contract for the pace model."""
import numpy as np
import pytest

from app.services.pace_features import (
    FEATURE_NAMES,
    build_features,
    rule_based_next_lap,
)

# A tidy 5-lap stint degrading 0.1 s/lap.
STINT = [90.0, 90.1, 90.2, 90.3, 90.4]


class TestBuildFeatures:
    def test_feature_vector_matches_names(self):
        row = build_features("SOFT", 5, STINT, lap_number=10, total_laps=50)
        assert row is not None
        assert len(row.features) == len(FEATURE_NAMES)

    def test_values(self):
        row = build_features("SOFT", 5, STINT, lap_number=10, total_laps=50)
        f = dict(zip(FEATURE_NAMES, row.features))
        assert f["next_tyre_age"] == 6.0
        assert f["stint_clean_laps"] == 5.0
        assert f["last_delta_s"] == pytest.approx(0.2)          # 90.4 vs median 90.2
        assert f["deg_slope_s_per_lap"] == pytest.approx(0.1, abs=1e-6)
        assert f["race_progress"] == pytest.approx(0.2)
        assert (f["is_soft"], f["is_medium"], f["is_hard"]) == (1.0, 0.0, 0.0)
        assert row.baseline_s == pytest.approx(90.2)
        assert row.last_lap_s == pytest.approx(90.4)

    def test_too_short_stint_returns_none(self):
        assert build_features("MEDIUM", 2, [90.0, 90.1], 5, 50) is None
        assert build_features("MEDIUM", 0, [], 1, 50) is None

    def test_outlier_laps_are_cleaned(self):
        # Safety-car lap (115s) must not drag the baseline or the deltas.
        row = build_features("HARD", 8, STINT + [115.0], lap_number=12, total_laps=50)
        f = dict(zip(FEATURE_NAMES, row.features))
        assert f["stint_clean_laps"] == 5.0
        assert row.baseline_s == pytest.approx(90.2)
        assert row.last_lap_s == pytest.approx(90.4)

    def test_unknown_compound_gets_no_onehot(self):
        row = build_features("INTERMEDIATE", 5, STINT, 10, 50)
        f = dict(zip(FEATURE_NAMES, row.features))
        assert f["is_soft"] == f["is_medium"] == f["is_hard"] == 0.0

    def test_none_lap_times_are_ignored(self):
        row = build_features("SOFT", 5, [90.0, None, 90.1, 90.2, None, 90.3], 10, 50)
        assert row is not None
        assert dict(zip(FEATURE_NAMES, row.features))["stint_clean_laps"] == 4.0


class TestRuleBasedNextLap:
    def test_extrapolates_fitted_slope(self):
        assert rule_based_next_lap(STINT) == pytest.approx(90.5, abs=1e-3)

    def test_short_stint_repeats_last_lap(self):
        assert rule_based_next_lap([88.0, 88.2]) == pytest.approx(88.2)

    def test_improving_stint_does_not_predict_faster(self):
        # Track evolution: slope negative → clamp to zero, repeat last lap.
        improving = [91.0, 90.8, 90.6, 90.4, 90.2]
        assert rule_based_next_lap(improving) == pytest.approx(90.2)

    def test_empty_returns_none(self):
        assert rule_based_next_lap([]) is None
