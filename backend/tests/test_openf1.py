"""OpenF1 fallback transforms — offline, with rows shaped like the live API."""
import pandas as pd
import pytest

from app.services import openf1

DRIVERS = {1: "NOR", 3: "VER"}
START = "2026-12-06T13:00:00+00:00"


def _lap(n, number, start, duration, pit_out=False):
    return {"driver_number": n, "lap_number": number, "date_start": start, "lap_duration": duration, "is_pit_out_lap": pit_out}


LAPS = [
    _lap(3, 1, "2026-12-06T13:03:00.000+00:00", None),
    _lap(3, 2, "2026-12-06T13:04:40.5+00:00", 90.0),
    _lap(3, 3, "2026-12-06T13:06:10.5+00:00", 95.0, pit_out=True),
    _lap(1, 1, "2026-12-06T13:03:00.2+00:00", None),
    _lap(1, 2, "2026-12-06T13:04:41.0+00:00", 91.0),
    _lap(1, 3, "2026-12-06T13:06:12+00:00", 90.5),
    _lap(99, 1, "2026-12-06T13:03:00+00:00", 99.0),  # not in the driver list → dropped
]
STINTS = [
    {"driver_number": 3, "stint_number": 1, "lap_start": 1, "lap_end": 2, "compound": "MEDIUM", "tyre_age_at_start": 0},
    {"driver_number": 3, "stint_number": 2, "lap_start": 3, "lap_end": 3, "compound": "HARD", "tyre_age_at_start": 2},
    {"driver_number": 1, "stint_number": 1, "lap_start": 1, "lap_end": 3, "compound": "medium", "tyre_age_at_start": 3},
]
PITS = [{"driver_number": 3, "lap_number": 2}]
POSITIONS = [
    {"driver_number": 3, "date": "2026-12-06T13:02:00+00:00", "position": 2},
    {"driver_number": 1, "date": "2026-12-06T13:02:00.000001+00:00", "position": 1},
    {"driver_number": 3, "date": "2026-12-06T13:04:00+00:00", "position": 1},
    {"driver_number": 1, "date": "2026-12-06T13:04:00+00:00", "position": 2},
]
RACE_CONTROL = [
    {"date": "2026-12-06T13:05:00+00:00", "lap_number": 2, "category": "SafetyCar", "message": "VSC DEPLOYED"},
    {"date": "2026-12-06T13:05:30+00:00", "lap_number": 2, "category": "SafetyCar", "message": "VSC ENDING"},
]


@pytest.fixture
def laps():
    return openf1.build_laps(LAPS, STINTS, PITS, POSITIONS, RACE_CONTROL, DRIVERS, START)


def test_build_laps_shape_and_columns(laps):
    assert len(laps) == 6
    assert set(laps["Driver"]) == {"NOR", "VER"}
    for col in ("LapNumber", "LapTime", "Compound", "TyreLife", "Stint", "Position", "PitInTime", "PitOutTime", "TrackStatus", "Time"):
        assert col in laps.columns


def test_lap_one_time_from_next_lap_start(laps):
    ver = laps.pick_drivers("VER").set_index("LapNumber")
    assert ver.loc[1.0, "LapTime"] == pd.Timedelta(seconds=100.5)
    assert ver.loc[2.0, "LapTime"] == pd.Timedelta(seconds=90)


def test_stints_compounds_tyre_life(laps):
    ver = laps.pick_drivers("VER").set_index("LapNumber")
    assert list(ver["Compound"]) == ["MEDIUM", "MEDIUM", "HARD"]
    assert list(ver["TyreLife"]) == [1, 2, 3]
    assert list(ver["Stint"]) == [1, 1, 2]
    nor = laps.pick_drivers("NOR").set_index("LapNumber")
    assert nor.loc[1.0, "Compound"] == "MEDIUM" and nor.loc[1.0, "TyreLife"] == 4


def test_pit_markers(laps):
    ver = laps.pick_drivers("VER").set_index("LapNumber")
    assert pd.notna(ver.loc[2.0, "PitInTime"]) and pd.isna(ver.loc[1.0, "PitInTime"])
    assert pd.notna(ver.loc[3.0, "PitOutTime"]) and pd.isna(ver.loc[2.0, "PitOutTime"])


def test_positions_at_lap_end(laps):
    lap2 = laps[laps["LapNumber"] == 2].set_index("Driver")
    assert lap2.loc["VER", "Position"] == 1 and lap2.loc["NOR", "Position"] == 2


def test_track_status(laps):
    by_lap = laps.drop_duplicates("LapNumber").set_index("LapNumber")["TrackStatus"]
    assert by_lap[1.0] == openf1.GREEN and by_lap[2.0] == openf1.VSC


def test_safety_car_spans_laps():
    rc = [
        {"date": "a", "lap_number": 10, "category": "SafetyCar", "message": "SAFETY CAR DEPLOYED"},
        {"date": "b", "lap_number": 13, "category": "SafetyCar", "message": "SAFETY CAR IN THIS LAP"},
        {"date": "c", "lap_number": 30, "category": "Flag", "flag": "RED", "message": "RED FLAG"},
    ]
    status = openf1.track_status_by_lap(rc)
    assert [status[n] for n in (10, 11, 12, 13)] == [openf1.SAFETY_CAR] * 4
    assert status[30] == openf1.RED and 14 not in status


def test_pick_fastest(laps):
    assert laps.pick_drivers("VER").pick_fastest()["LapNumber"] == 2.0
    assert openf1.Laps(laps.iloc[0:0]).pick_fastest() is None


def test_telemetry_columns_and_distance():
    car = [
        {"date": "2026-12-06T13:04:40.5+00:00", "speed": 180, "throttle": 100, "brake": 0, "n_gear": 6},
        {"date": "2026-12-06T13:04:41.5+00:00", "speed": 180, "throttle": 104, "brake": 100, "n_gear": 5},
    ]
    loc = [{"date": "2026-12-06T13:04:40.6+00:00", "x": 10, "y": 20}, {"date": "2026-12-06T13:04:41.4+00:00", "x": 30, "y": 40}]
    tel = openf1.build_telemetry(car, loc, pd.Timestamp("2026-12-06T13:04:40.5+00:00"))
    # positions are interpolated to the car-data timestamps (40.5 s and 41.5 s)
    assert list(tel["X"]) == [10, 30]  # clamped at the ends of the location window
    assert tel["Distance"].iloc[-1] == pytest.approx(50.0)  # 180 km/h for 1 s
    assert tel["Throttle"].max() == 100 and list(tel["Brake"]) == [False, True]


def test_results_fill_team_colours():
    base = pd.DataFrame([{"Abbreviation": "VER", "TeamColor": ""}, {"Abbreviation": "NOR", "TeamColor": None}])
    drivers = [{"name_acronym": "VER", "team_colour": "3671C6"}, {"name_acronym": "NOR", "team_colour": "F47600"}]
    out = openf1._results_with_colours(base, drivers, [])
    assert list(out["TeamColor"]) == ["3671C6", "F47600"]


def test_results_from_openf1_when_jolpica_empty():
    drivers = [{"driver_number": 3, "name_acronym": "VER", "full_name": "Max VERSTAPPEN", "team_name": "Red Bull", "team_colour": "3671C6"}]
    out = openf1._results_with_colours(None, drivers, [{"driver_number": 3, "position": 1, "points": 25, "dnf": False}])
    row = out.iloc[0]
    assert (row["Abbreviation"], row["FullName"], row["Status"]) == ("VER", "Max Verstappen", "Finished")


def test_find_session_matches_weekend(monkeypatch):
    sessions = [
        {"session_key": 1, "date_start": "2026-11-29T16:00:00+00:00", "is_cancelled": False},
        {"session_key": 2, "date_start": "2026-12-06T13:00:00+00:00", "is_cancelled": False},
    ]
    monkeypatch.setattr(openf1, "_get", lambda *a, **k: sessions)
    assert openf1.find_session(2026, pd.Timestamp("2026-12-06"), "R")["session_key"] == 2
    with pytest.raises(openf1.OpenF1Error):
        openf1.find_session(2026, pd.Timestamp("2026-07-01"), "R")


def test_ensure_laps_keeps_fastf1_session_with_laps():
    class Loaded:
        laps = [1, 2, 3]

    session = Loaded()
    assert openf1.ensure_laps(session, 2026) is session
