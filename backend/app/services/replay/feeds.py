"""OpenF1 rows for one race, as arrays on the race clock (t = 0 at lights out)."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd

from app.services import openf1
from app.services.replay import fusion

SUPPORT_CARS = range(241, 250)     # the feed numbers the safety and medical cars from 241
TABLES = ("drivers", "laps", "position", "intervals", "pit", "stints", "race_control", "weather", "session_result", "overtakes")


def epoch(values) -> np.ndarray:
    """ISO strings -> seconds since 1970 (NaN for missing)."""
    s = pd.Series(list(values), dtype="object")
    ts = pd.to_datetime(s, utc=True, format="ISO8601").astype("datetime64[ns, UTC]")
    out = ts.astype("int64").to_numpy() / 1e9
    return np.where(ts.isna(), np.nan, out)


@dataclass
class RaceFeeds:
    """Everything OpenF1 has for a race. Heavy feeds are fetched per window."""

    session: dict
    tables: dict[str, list[dict]] = field(default_factory=dict)
    get: callable = None              # (endpoint, query) -> rows; injected so tests run offline
    zero: float = 0.0                 # epoch of lights out

    @classmethod
    def load(cls, session: dict, get=None) -> "RaceFeeds":
        get = get or openf1._get
        q = f"session_key={session['session_key']}"
        tables = {name: get(name, q) for name in TABLES}
        feeds = cls(session, tables, get)
        starts = epoch([l["date_start"] for l in tables["laps"] if l["lap_number"] == 1 and l.get("date_start")])
        if not len(starts):
            raise ValueError("No lap timing for this race")
        feeds.zero = float(np.median(starts))
        return feeds

    def clock(self, values) -> np.ndarray:
        return epoch(values) - self.zero

    def _iso(self, t: float) -> str:
        return (datetime.fromtimestamp(self.zero, timezone.utc) + timedelta(seconds=t)).strftime("%Y-%m-%dT%H:%M:%S.%f")

    def window(self, t0: float, t1: float) -> tuple[fusion.Batches | None, fusion.Batches | None]:
        """Position and car-data batches between two race-clock times."""
        q = f"session_key={self.session['session_key']}&date>={self._iso(t0)}&date<{self._iso(t1)}"
        loc, car = self.get("location", q), self.get("car_data", q)
        return self.location_batches(loc), self.car_batches(car)

    def location_batches(self, rows: list[dict]) -> fusion.Batches | None:
        if not rows:
            return None
        f = pd.DataFrame(rows)
        moved = (f["x"] != 0) | (f["y"] != 0)      # 0,0 = transponder not reporting
        f = f[moved]
        if f.empty:
            return None
        return fusion.to_batches(self.clock(f["date"]), f["driver_number"], {a: f[a].astype(float) / 10 for a in "xyz"})

    def car_batches(self, rows: list[dict]) -> fusion.Batches | None:
        if not rows:
            return None
        f = pd.DataFrame(rows)
        num = lambda k: pd.to_numeric(f[k], errors="coerce") if k in f else np.full(len(f), np.nan)  # noqa: E731
        return fusion.to_batches(
            self.clock(f["date"]),
            f["driver_number"],
            {
                "speed": num("speed") / 3.6,
                "throttle": np.clip(num("throttle"), 0, 100),
                "brake": num("brake"),
                "gear": num("n_gear"),
                "rpm": num("rpm"),
                "drs": num("drs"),
            },
        )
