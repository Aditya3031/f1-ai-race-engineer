import pandas as pd

from app.services import jolpica

DRIVERS = {"hamilton": ("HAM", "44"), "bottas": ("BOT", "77")}
LAPS = [
    {"driver_id": d, "lap": n, "time_s": t, "position": p}
    for n in range(1, 6)
    for d, t, p in [("hamilton", 100.0 + n, 2), ("bottas", 99.0 + n, 1)]
] + [{"driver_id": "unknown", "lap": 1, "time_s": 120.0, "position": 20}]
PITS = [{"driver_id": "hamilton", "lap": 3, "stop": 1}]


def test_seconds_parsing():
    assert jolpica._seconds("1:41.711") == 101.711
    assert jolpica._seconds("59.5") == 59.5
    assert jolpica._seconds(None) is None


def test_build_laps_shape_and_unknown_drivers_dropped():
    laps = jolpica.build_laps(LAPS, PITS, DRIVERS)
    assert set(laps["Driver"]) == {"HAM", "BOT"}
    assert len(laps) == 10
    ham = laps.pick_drivers("HAM").sort_values("LapNumber")
    assert ham["Time"].iloc[-1] == pd.Timedelta(seconds=sum(100.0 + n for n in range(1, 6)))
    assert laps.pick_drivers("BOT").pick_fastest()["LapNumber"] == 1.0


def test_pit_stop_splits_stints():
    ham = jolpica.build_laps(LAPS, PITS, DRIVERS).pick_drivers("HAM").sort_values("LapNumber")
    assert list(ham["Stint"]) == [1, 1, 1, 2, 2]
    assert list(ham["PitInTime"].notna()) == [False, False, True, False, False]
    assert list(ham["PitOutTime"].notna()) == [False, False, False, True, False]
    assert list(ham["TyreLife"]) == [1, 2, 3, 1, 2]
    assert ham["Compound"].isna().all()          # unknown, never guessed


def test_ensure_laps_keeps_sessions_that_already_have_laps():
    class Loaded:
        laps = pd.DataFrame({"LapNumber": [1]})

    s = Loaded()
    assert jolpica.ensure_laps(s, 2018, 16) is s


def test_ensure_laps_fills_from_jolpica(monkeypatch):
    class Empty:
        event = {"EventName": "Russian Grand Prix"}
        results = pd.DataFrame([{"DriverId": "hamilton", "Abbreviation": "HAM", "DriverNumber": "44"},
                                {"DriverId": "bottas", "Abbreviation": "BOT", "DriverNumber": "77"}])

        @property
        def laps(self):
            raise RuntimeError("not loaded")

    monkeypatch.setattr(jolpica, "fetch_lap_rows", lambda y, r: LAPS)
    monkeypatch.setattr(jolpica, "fetch_pit_rows", lambda y, r: PITS)
    s = jolpica.ensure_laps(Empty(), 2018, 16)
    assert isinstance(s, jolpica.JolpicaSession)
    assert s.total_laps == 5 and len(s.results) == 2


def test_seed_files_are_used_before_the_network(tmp_path, monkeypatch):
    import json

    (tmp_path / "2019-03.json").write_text(json.dumps({"laps": [["hamilton", 1, 95.5, 1]], "pits": [["hamilton", 1, 1]]}))
    monkeypatch.setattr(jolpica, "SEED_DIR", tmp_path)
    monkeypatch.setattr(jolpica, "_get", lambda path: (_ for _ in ()).throw(AssertionError("network used")))
    assert jolpica.fetch_lap_rows(2019, 3) == [{"driver_id": "hamilton", "lap": 1, "time_s": 95.5, "position": 1}]
    assert jolpica.fetch_pit_rows(2019, 3) == [{"driver_id": "hamilton", "lap": 1, "stop": 1}]


def test_failed_fallback_raises_so_it_is_not_memoised(monkeypatch):
    import pytest

    class Empty:
        results = pd.DataFrame([{"DriverId": "hamilton", "Abbreviation": "HAM", "DriverNumber": "44"}])

        @property
        def laps(self):
            raise RuntimeError("not loaded")

    def limited(y, r):
        raise jolpica.JolpicaError("HTTP 429")

    monkeypatch.setattr(jolpica, "SEED_DIR", jolpica.SEED_DIR / "missing")
    monkeypatch.setattr(jolpica, "fetch_lap_rows", limited)
    with pytest.raises(jolpica.JolpicaError, match="temporarily unavailable"):
        jolpica.ensure_laps(Empty(), 2020, 5)
