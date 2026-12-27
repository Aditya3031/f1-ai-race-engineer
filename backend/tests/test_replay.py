"""Race replay: position reconstruction, race events and the motion file format."""
import numpy as np
import pytest

from app.services.replay import build, codec, fusion, pitlane, timing

RADIUS, SPEED = 300.0, 60.0


def _drive(t):
    a = SPEED * t / RADIUS
    return RADIUS * np.cos(a), RADIUS * np.sin(a)


class Feeds:
    """The two things the event builders use: tables, and a clock that is already race time."""

    def __init__(self, **tables):
        self.tables = tables

    @staticmethod
    def clock(dates):
        return np.array([np.nan if d is None else float(d) for d in dates])


def test_fused_path_beats_the_raw_samples():
    """The feed's error is mostly its uneven clock (~0.03 s, 2 m at speed), plus some position noise."""
    grid, ts = np.arange(0.5, 19.5, 0.1), np.arange(0, 20, 0.25)
    gx, gy = _drive(grid)
    ux, uy = gx / RADIUS, gy / RADIUS
    across, along = {"fused": [], "raw": []}, {"fused": [], "raw": []}
    for seed in range(8):
        rng = np.random.default_rng(seed)
        t = np.sort(rng.uniform(0, 20, 80))
        x, y = _drive(t + rng.normal(0, 0.03, len(t)))
        x, y = x + rng.normal(0, 0.15, len(t)), y + rng.normal(0, 0.15, len(t))
        track = fusion.fuse_track(grid, t, x, y, ts, np.full(len(ts), SPEED))
        for name, px, py in (("fused", track.x, track.y), ("raw", np.interp(grid, t, x), np.interp(grid, t, y))):
            across[name].append(((px - gx) * ux + (py - gy) * uy)[10:-10])
            along[name].append(((py - gy) * ux - (px - gx) * uy)[10:-10])
    rms = lambda v: np.sqrt(np.mean(np.square(v)))  # noqa: E731
    assert rms(along["fused"]) < 0.3 * rms(along["raw"])
    assert rms(across["fused"]) < 0.4 * rms(across["raw"])


def test_fused_path_needs_samples():
    with pytest.raises(ValueError):
        fusion.fuse_track(np.arange(0, 5, 0.1), np.array([1.0]), np.array([0.0]), np.array([0.0]), np.array([0.0, 5.0]), np.array([1.0, 1.0]))


def _channels(n, **over):
    t = np.arange(n) / build.OUT_HZ
    x, y = _drive(t)
    base = {"x": x, "y": y, "speed": np.full(n, 216.0), "throttle": np.full(n, 80.0), "rpm": np.full(n, 11000.0), "flags": np.full(n, 7 | codec.FLAG_MEASURED)}
    return {**base, **over}


def test_motion_file_round_trip():
    cars = {1: _channels(400), 44: _channels(400, x=np.linspace(-3000, 3000, 400), flags=np.arange(400) % 256)}
    header, back = codec.decode(codec.encode(-30.0, 0.2, cars))
    assert header["t0"] == -30.0 and header["cars"] == [1, 44]
    for number, car in cars.items():
        for key, tolerance in (("x", 0.011), ("y", 0.011), ("speed", 0.51), ("throttle", 0.51), ("rpm", 13), ("flags", 0)):
            assert np.abs(back[number][key] - car[key]).max() <= tolerance


def test_neighbouring_chunks_agree_where_they_join():
    n = int(round((build.CHUNK_S + 2 * build.OVERLAP_S) * build.OUT_HZ)) + 1
    span = int(round(build.CHUNK_S * build.OUT_HZ))
    x = np.linspace(0, 9000, span + n)
    a = _channels(n, x=x[:n])
    b = _channels(n, x=x[span:] + 0.4, y=_channels(span + n)["y"][span:])     # solved separately, 40 cm apart
    (ha, ca), (hb, cb) = (codec.decode(blob) for blob in build.stitch([{1: a}, {1: b}]))
    join = hb["t0"] + build.EDGE_S
    ta = ha["t0"] + np.arange(ha["n"]) * ha["dt"]
    tb = hb["t0"] + np.arange(hb["n"]) * hb["dt"]
    at = np.array([join - 0.2, join, join + 0.2])
    assert np.interp(at, ta, ca[1]["x"]) == pytest.approx(np.interp(at, tb, cb[1]["x"]), abs=0.03)


def test_dead_transmitter_is_told_apart_from_a_pit_stop():
    t = np.arange(0, 120, 0.25)
    speed = np.full(len(t), 50.0)
    x = 50.0 * t
    x[t > 40] = x[t > 40][0]
    lost = build._frozen(t, x, np.zeros(len(t)), t, speed)
    assert not lost[t < 35].any() and lost[(t > 45) & (t < 115)].all()

    stopped = np.where((t > 40) & (t < 70), 0.0, speed)                      # really standing still
    assert not build._frozen(t, np.cumsum(stopped) * 0.25, np.zeros(len(t)), t, stopped).any()


def test_a_short_freeze_lasts_until_the_feed_has_caught_up():
    t = np.arange(0, 60, 0.25)
    true = t * 70.0
    x = np.where((t >= 20) & (t < 30), 20 * 70.0, true)            # stuck for ten seconds
    x = np.where((t >= 30) & (t < 40), 20 * 70.0 + (t - 30) * 70.0, x)    # then ten seconds late, until it leaps
    lost = build._frozen(t, x, np.zeros(len(t)), t, np.full(len(t), 70.0))
    assert lost[(t >= 20.5) & (t < 40)].all()
    assert not lost[(t < 19.5) | (t > 40.5)].any()


def test_pit_entry_is_the_feed_time_minus_the_lane_time():
    feeds = Feeds(pit=[{"driver_number": 4, "date": 1000.0, "lap_number": 12, "lane_duration": 24.0, "stop_duration": 2.4}])
    assert build.pit_windows(feeds) == {4: [{"t": 976.0, "lap": 12, "lane_s": 24.0, "stop_s": 2.4}]}


def test_passes_are_labelled_by_how_they_happened():
    rows = [(10, 1, 2), (500, 3, 4), (985, 5, 4), (2000, 6, 7)]
    feeds = Feeds(overtakes=[{"date": float(t), "overtaking_driver_number": a, "overtaken_driver_number": b, "position": 3} for t, a, b in rows])
    pits = {4: [{"t": 976.0, "lap": 12, "lane_s": 24.0, "stop_s": 2.4}]}
    out = build.overtakes(feeds, pits, [[0, "GREEN"], [1900, "SC"], [2100, "GREEN"]])
    assert [o["kind"] for o in out] == ["start", "track", "pit", "neutral"]


def test_the_support_car_that_drives_is_the_safety_car():
    parked, driving = _channels(50, x=np.zeros(50), y=np.zeros(50)), _channels(50)
    parts = [{1: _channels(50), 241: parked, 242: driving}]
    build.one_safety_car(parts)
    assert set(parts[0]) == {1, 241} and parts[0][241] is driving


def test_pit_entry_follows_the_lane_not_the_racing_line():
    """The feed keeps the car on the racing line, then jumps it into the lane."""
    step = 2.0
    line = np.r_[np.c_[np.arange(0, 1000, step), np.zeros(500)], np.c_[np.arange(1000, 0, -step), np.full(500, 400.0)]]
    s = np.arange(300, 701, step)
    lane = np.c_[s, 15 * np.clip(np.minimum(s - 300, 700 - s) / 60, 0, 1)]
    t = np.arange(0, 50, 0.1)
    v = np.full(len(t), 20.0)
    true = np.c_[v[0] * t, np.interp(v[0] * t, lane[:, 0], lane[:, 1], left=0, right=0)]
    feed = true.copy()
    late = (feed[:, 0] > 300) & (feed[:, 0] < 400)
    feed[late, 1] = 0.0
    x, y, guess = pitlane.drive(t, feed[:, 0], feed[:, 1], v, t[::3], feed[::3, 0], feed[::3, 1], pitlane.route(line, lane), line)
    inside = (true[:, 0] > 340) & (true[:, 0] < 660)
    assert np.hypot(x - true[:, 0], y - true[:, 1])[inside].max() < 3.0
    assert np.abs(np.diff(y)).max() < 1.0                                    # no sideways jump
    assert guess[late].any() and not guess[t < 10].any()


def test_lap_starts_use_exact_lap_times():
    laps = [{"driver_number": 1, "lap_number": n, "date_start": d, "lap_duration": s} for n, d, s in ((1, 0.0, None), (2, 95.04, 90.0), (3, 184.98, 89.5))]
    times = timing.line_crossings(laps, Feeds.clock)[1]
    assert times[3] - times[2] == pytest.approx(90.0) and times[4] - times[3] == pytest.approx(89.5)
    assert times[2] == pytest.approx(95.01, abs=0.05)


def test_pit_boxes_ignore_cars_queueing_in_the_lane():
    order = ["A", "B", "C", "D", "E"]
    stops = {t: [100 + 24 * k, 101 + 24 * k] for k, t in enumerate(order)}
    stops["B"].append(231.0)      # waiting at the exit under a red flag
    stops["D"] = []               # never stopped
    got = pitlane.boxes(stops)
    assert [b[0] for b in got] == order
    assert abs(got[1][1] - 124.5) < 1.5 and got[1][2] == 2
    assert got[3][2] == 0 and abs(got[3][1] - 172) < 4
