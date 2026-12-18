"""Duel analysis tests on synthetic telemetry with a known story:
driver A is quick everywhere; driver B brakes too early into T1, carries less
apex speed, and gets on the power later — the analysis must find exactly that.
"""
from app.services.duel import (
    WEAK_THRESHOLD_S,
    analyze_duel,
    corner_metrics,
    segment_bounds,
)

LAP_LEN = 1000.0
CORNERS = [
    {"number": 1, "letter": "", "x": 0.0, "y": 0.0, "distance_m": 300.0},
    {"number": 2, "letter": "", "x": 10.0, "y": 10.0, "distance_m": 700.0},
]


def make_samples(brake_at: float, apex_speed: float, throttle_at: float, pace: float):
    """5m-grid lap. Brakes from brake_at to the T1 apex (300m), minimum speed
    at the apex, full throttle again at throttle_at. T2 is identical for both
    drivers. `pace` scales overall time so total lap times differ."""
    samples = []
    t = 0.0
    for i in range(0, int(LAP_LEN / 5) + 1):
        d = i * 5.0
        braking = brake_at <= d <= 300 or 650 <= d <= 700
        near_apex1 = abs(d - 300) <= 40
        near_apex2 = abs(d - 700) <= 40
        speed = apex_speed if near_apex1 else (120.0 if near_apex2 else 250.0)
        throttle = 0.0 if braking else (100.0 if d >= throttle_at or d < brake_at else 60.0)
        # time to cover 5m at `speed` km/h, scaled by pace
        t += (5.0 / (speed / 3.6)) * pace
        samples.append(
            {
                "t": round(t, 4),
                "x": d,
                "y": 0.0,
                "speed_kmh": speed,
                "throttle_pct": throttle,
                "brake": braking,
                "gear": 4,
                "distance_m": d,
            }
        )
    return samples


def duel_input():
    fast = {
        "driver_code": "AAA",
        "samples": make_samples(brake_at=250, apex_speed=140, throttle_at=340, pace=1.0),
    }
    slow = {
        "driver_code": "BBB",
        "samples": make_samples(brake_at=200, apex_speed=120, throttle_at=380, pace=1.0),
    }
    return [fast, slow]


class TestSegments:
    def test_bounds_cover_the_lap(self):
        bounds = segment_bounds([300.0, 700.0], LAP_LEN)
        assert bounds == [(0.0, 500.0), (500.0, 1000.0)]

    def test_corner_metrics_read_the_mechanics(self):
        samples = make_samples(brake_at=250, apex_speed=140, throttle_at=340, pace=1.0)
        m = corner_metrics(samples, 300.0)
        assert m.brake_onset_m == 250.0
        assert m.apex_speed_kmh == 140.0
        assert m.full_throttle_m == 340.0


class TestAnalysis:
    def test_finds_the_weak_corner_and_explains_it(self):
        result = analyze_duel(CORNERS, duel_input())
        t1 = result["corners"][0]
        assert t1["best_driver"] == "AAA"
        assert t1["times"]["BBB"] > t1["times"]["AAA"] + WEAK_THRESHOLD_S

        bbb = next(a for a in result["analyses"] if a["driver_code"] == "BBB")
        assert any(w["corner"] == "T1" for w in bbb["weaknesses"])
        tip = next(w for w in bbb["weaknesses"] if w["corner"] == "T1")
        assert tip["vs_driver"] == "AAA"
        # The three mechanics we planted must all be called out.
        assert "brakes 50m later" in tip["suggestion"]
        assert "20 km/h more" in tip["suggestion"]
        assert "40m earlier" in tip["suggestion"]

    def test_strengths_assigned_to_the_faster_driver(self):
        result = analyze_duel(CORNERS, duel_input())
        aaa = next(a for a in result["analyses"] if a["driver_code"] == "AAA")
        assert "T1" in aaa["strengths"]

    def test_three_driver_duel_ranks_against_best(self):
        drivers = duel_input() + [
            {
                "driver_code": "CCC",
                "samples": make_samples(brake_at=240, apex_speed=135, throttle_at=350, pace=1.02),
            }
        ]
        result = analyze_duel(CORNERS, drivers)
        assert all(len(r["times"]) == 3 for r in result["corners"])
        ccc = next(a for a in result["analyses"] if a["driver_code"] == "CCC")
        assert all(w["vs_driver"] == "AAA" for w in ccc["weaknesses"])
