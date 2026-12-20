import numpy as np
import pytest

from app.services import circuit3d, lab


def _oval_lap(n=600, r=500.0, hill=8.0, offset_m=0.0):
    """One anticlockwise lap of a circle in decimetres (F1 feed units)."""
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    rr = r + offset_m
    x, y = rr * np.cos(a) * 10, rr * np.sin(a) * 10
    z = hill * (1 + np.sin(a)) * 10
    return x, y, z


def test_centerline_is_closed_evenly_spaced_and_measured():
    c = circuit3d.build_centerline(*_oval_lap())
    assert c["length_m"] == pytest.approx(2 * np.pi * 500, rel=0.01)
    steps = np.hypot(*np.diff(c["points"][:, :2], axis=0).T)
    assert steps.std() < 0.2 and abs(steps.mean() - 4.0) < 0.2
    assert c["points"][:, 2].min() == pytest.approx(0.0)
    assert c["points"][:, 2].max() == pytest.approx(16.0, abs=1.5)   # smoothing trims the peak a little


def test_projection_gives_distance_and_side():
    c = circuit3d.build_centerline(*_oval_lap())
    inner = circuit3d.to_local(*_oval_lap(n=50, offset_m=-3.0), c["origin_m"])
    s, lat = circuit3d.project(c, inner[:, :2])
    assert np.allclose(lat, 3.0, atol=0.3)            # anticlockwise: the inside is on the left (+)
    assert np.all(np.diff(s[1:]) > 0)
    outer = circuit3d.to_local(*_oval_lap(n=50, offset_m=2.0), c["origin_m"])
    assert np.allclose(circuit3d.project(c, outer[:, :2])[1], -2.0, atol=0.3)


def test_unwrap_lap_distance_handles_the_start_line():
    out = circuit3d.unwrap_lap_distance(np.array([995.0, 2.0, 50.0, 990.0, 5.0]), 1000.0)
    assert list(out) == [-5.0, 2.0, 50.0, 990.0, 1005.0]


def test_corners_get_direction_and_order():
    c = circuit3d.build_centerline(*_oval_lap())
    corners = [{"number": 2, "x": 0.0, "y": 5000.0}, {"number": 1, "x": 5000.0, "y": 0.0}]
    out = circuit3d.locate_corners(c, corners)
    assert [k["number"] for k in out] == [1, 2]
    assert all(k["direction"] == "L" for k in out)


def test_drs_none_when_feed_has_none():
    assert circuit3d.drs_open(np.array([np.nan, np.nan])) is None
    assert circuit3d.drs_open(np.array([0, 8, 12, 14])) == [False, False, True, True]


def test_sector_flags_follow_timing_colours():
    flags = lab.sector_flags([20.0, 30.5, None], [20.0, 30.0, 25.0], [19.8, 30.5, 24.0])
    assert flags == ["personal", "session", None]


def test_delta_trace_ends_at_the_lap_time_difference():
    length = 1000.0
    s = np.linspace(5, 995, 100)
    ref = lab.anchored(s, s / 50.0, length, 20.0)                # 50 m/s
    slow = lab.anchored(s, s / 49.0, length, length / 49.0)      # 49 m/s
    d = lab.delta_trace(ref, slow, length)
    assert d["s"][0] == 0.0 and d["s"][-1] == length
    assert d["delta"][0] == 0.0
    assert d["delta"][-1] == pytest.approx(length / 49 - 20.0, abs=1e-3)
    assert all(b >= a for a, b in zip(d["delta"], d["delta"][1:]))


def test_line_crossing_interpolates_between_samples_either_side():
    s = np.array([-10.0, 10.0, 30.0])
    t = np.array([0.3, 0.5, 0.7])
    assert lab.line_crossing_time(s, t, np.array([360.0] * 3)) == pytest.approx(0.4)


def test_line_crossing_extrapolates_from_first_sample():
    s = np.array([20.0, 40.0])
    t = np.array([0.35, 0.55])
    assert lab.line_crossing_time(s, t, np.array([360.0, 360.0])) == pytest.approx(0.15)  # 20 m at 100 m/s


def test_speed_distance_ends_at_track_length():
    t = np.linspace(0.1, 19.9, 100)
    d = lab.speed_distance(t, np.full(100, 180.0), 20.0, 1000.0)   # 50 m/s for 20 s
    assert d[0] == pytest.approx(5.0, abs=0.01)
    assert d[-1] == pytest.approx(995.0, abs=0.01)
