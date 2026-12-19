"""Feature engineering for the race-outcome model.

Like pace_features.py, this module is shared by training
(ml/train_results_model.py) and serving (results_model.py): one code path,
no drift. Data comes from the Ergast/Jolpica API via FastF1 — whole seasons
of results in a couple of HTTP calls, no heavyweight session loads.

Every feature for a race is computed strictly from races BEFORE it
(walk-forward), so training rows contain exactly what serving would have
known on race morning.
"""
from collections import defaultdict, deque
from dataclasses import dataclass, field

RESULTS_FEATURE_NAMES = [
    "grid",                   # starting position (imputed from form when unknown)
    "grid_known",             # 1 = real grid/quali, 0 = imputed
    "avg_finish_last5",       # driver form across seasons
    "avg_grid_last5",
    "dnf_rate_last10",
    "team_avg_finish_last5",  # both cars of the constructor, rolling
    "team_season_avg_finish", # team pace THIS season — dominant after a reg change
    "season_avg_finish",      # driver's own season so far
    "track_avg_finish",       # this driver at this event, past seasons
    "round_number",
    "career_races",           # experience; also flags rookies to the model
    "quali_gap_s",            # gap to pole in qualifying — P2 at +0.05s is not P2 at +0.8s
    "fp_longrun_gap_s",       # free-practice long-run pace gap — the car THIS weekend
]

# Median-ish gap when qualifying is unknown (pre-quali forecast or missing data).
QUALI_GAP_UNKNOWN = 1.2
# Midfield-ish long-run gap when practice data is unavailable.
FP_GAP_UNKNOWN = 1.0

# A driver with no history starts assumed midfield.
MIDFIELD = 11.0


@dataclass
class RaceEntry:
    """One driver's line in one race's classification."""

    season: int
    round: int
    event: str            # event/circuit identifier, stable across seasons
    driver: str           # driver code, e.g. "VER"
    team: str
    grid: int | None      # None or 0 = unknown/pit-lane
    position: int         # classification order (DNFs ranked by laps done)
    dnf: bool
    points: float = 0.0   # championship points scored (incl. sprints via Ergast)


@dataclass
class _DriverHistory:
    finishes: deque = field(default_factory=lambda: deque(maxlen=5))
    grids: deque = field(default_factory=lambda: deque(maxlen=5))
    dnfs: deque = field(default_factory=lambda: deque(maxlen=10))
    season_finishes: list = field(default_factory=list)
    season_of: int | None = None
    by_event: dict = field(default_factory=lambda: defaultdict(list))
    races: int = 0


def _mean(xs) -> float | None:
    xs = list(xs)
    return sum(xs) / len(xs) if xs else None


class FormTracker:
    """Walk races chronologically; ask it for features BEFORE updating it."""

    def __init__(self) -> None:
        self._drivers: dict[str, _DriverHistory] = defaultdict(_DriverHistory)
        self._team_finishes: dict[str, deque] = defaultdict(lambda: deque(maxlen=10))
        self._team_season: dict[tuple[str, int], list] = defaultdict(list)

    def features_for(
        self,
        driver: str,
        team: str,
        event: str,
        season: int,
        round_number: int,
        grid: int | None,
        quali_gap: float | None = None,
        fp_gap: float | None = None,
    ) -> list[float]:
        h = self._drivers[driver]
        avg_finish = _mean(h.finishes)
        form = avg_finish if avg_finish is not None else MIDFIELD

        season_fins = h.season_finishes if h.season_of == season else []
        track_hist = [p for s, p in h.by_event[event] if s < season][-3:]

        grid_known = grid is not None and grid > 0
        return [
            float(grid) if grid_known else form,
            1.0 if grid_known else 0.0,
            form,
            _mean(h.grids) or form,
            _mean(h.dnfs) or 0.0,
            _mean(self._team_finishes[team]) or form,
            _mean(self._team_season[(team, season)]) or form,
            _mean(season_fins) or form,
            _mean(track_hist) or form,
            float(round_number),
            float(h.races),
            quali_gap if quali_gap is not None else QUALI_GAP_UNKNOWN,
            fp_gap if fp_gap is not None else FP_GAP_UNKNOWN,
        ]

    def update(self, entry: RaceEntry) -> None:
        h = self._drivers[entry.driver]
        h.finishes.append(entry.position)
        if entry.grid is not None and entry.grid > 0:
            h.grids.append(entry.grid)
        h.dnfs.append(1.0 if entry.dnf else 0.0)
        if h.season_of != entry.season:
            h.season_of = entry.season
            h.season_finishes = []
        h.season_finishes.append(entry.position)
        h.by_event[entry.event].append((entry.season, entry.position))
        h.races += 1
        self._team_finishes[entry.team].append(entry.position)
        self._team_season[(entry.team, entry.season)].append(entry.position)


# --- Field context -------------------------------------------------------------

# Features a driver is judged on RELATIVE to the rest of the field that day.
# A P5 form average means little on its own; being 2nd-best form in this
# particular field is what wins races. Shared by training and serving.
FIELD_CONTEXT_SOURCES = [
    "grid",
    "avg_finish_last5",
    "team_season_avg_finish",
    "season_avg_finish",
    "quali_gap_s",
    "team_avg_finish_last5",
]
FIELD_CONTEXT_NAMES = [f"{n}_field_rank" for n in FIELD_CONTEXT_SOURCES] + [
    f"{n}_vs_best" for n in FIELD_CONTEXT_SOURCES
]
RANKER_FEATURE_NAMES = RESULTS_FEATURE_NAMES + FIELD_CONTEXT_NAMES


def add_field_context(X, race_ids=None):
    """Append within-race rank and gap-to-best for the context features.

    ``X`` is (n_rows, len(RESULTS_FEATURE_NAMES)); ``race_ids`` groups rows into
    races (omit for a single race). Lower is better for every source column.
    """
    import numpy as np

    X = np.asarray(X, dtype=float)
    cols = [RESULTS_FEATURE_NAMES.index(n) for n in FIELD_CONTEXT_SOURCES]
    if race_ids is None:
        race_ids = np.zeros(len(X))
    race_ids = np.asarray(race_ids)
    extra = np.zeros((len(X), 2 * len(cols)))
    for race in np.unique(race_ids):
        mask = race_ids == race
        sub = X[mask][:, cols]
        rank = np.argsort(np.argsort(sub, axis=0, kind="stable"), axis=0, kind="stable") + 1
        extra[mask] = np.hstack([rank, sub - sub.min(axis=0)])
    return np.hstack([X, extra])


# --- Ergast fetching (network) ------------------------------------------------

# Statuses that count as classified running at the flag; everything else is a
# DNF/DSQ for the dnf-rate feature. Ergast uses "Finished" and "+N Lap(s)".
def _is_dnf(status: str) -> bool:
    return not (status == "Finished" or status.startswith("+"))


_season_cache: dict[tuple[str, int], tuple[float, object]] = {}
_season_cache_lock = __import__("threading").Lock()
CURRENT_SEASON_TTL_S = 3600.0


def _cached_by_season(kind: str, season: int, fetch):
    """Completed seasons never change — keep them for the process lifetime.
    The current season refreshes hourly so new results flow in."""
    import time
    from datetime import date

    now = time.monotonic()
    key = (kind, season)
    with _season_cache_lock:
        hit = _season_cache.get(key)
    if hit is not None and (season < date.today().year or now - hit[0] < CURRENT_SEASON_TTL_S):
        return hit[1]
    value = fetch(season)
    with _season_cache_lock:
        _season_cache[key] = (now, value)
    return value


def fetch_season_entries(season: int) -> list[RaceEntry]:
    """All race classifications for a season (cached; see ``_cached_by_season``)."""
    return _cached_by_season("entries", season, _fetch_season_entries)


def _fetch_season_entries(season: int) -> list[RaceEntry]:
    """All race classifications for a season, in round order.

    Jolpica caps responses at 100 rows (~4.5 races), so page with offset until
    total_results is exhausted. A round split across a page boundary simply
    contributes entries from both pages.
    """
    from fastf1.ergast import Ergast

    ergast = Ergast()
    pages = []
    offset = 0
    while True:
        response = ergast.get_race_results(season=season, limit=100, offset=offset)
        pages.append(response)
        offset += sum(len(frame) for frame in response.content)
        if offset >= int(getattr(response, "total_results", 0) or 0):
            break

    entries: list[RaceEntry] = []
    for response in pages:
        for desc, frame in zip(response.description.itertuples(), response.content):
            _append_entries(entries, season, desc, frame)
    return entries


def _append_entries(entries: list[RaceEntry], season: int, desc, frame) -> None:
    for row in frame.itertuples():
        code = getattr(row, "driverCode", None)
        if not isinstance(code, str) or not code:
            code = str(getattr(row, "driverId", "UNK"))[:3].upper()
        grid = int(row.grid) if row.grid and row.grid > 0 else None
        entries.append(
            RaceEntry(
                season=season,
                round=int(desc.round),
                event=str(desc.raceName),
                driver=code,
                team=str(row.constructorName),
                grid=grid,
                position=int(row.position),
                dnf=_is_dnf(str(row.status)),
                points=float(getattr(row, "points", 0.0) or 0.0),
            )
        )


def _best_q_seconds(row) -> float | None:
    """Fastest of a driver's Q1/Q2/Q3 laps, in seconds."""
    import pandas as pd

    best = None
    for q in ("Q1", "Q2", "Q3"):
        value = getattr(row, q, None)
        if value is not None and pd.notna(value) and hasattr(value, "total_seconds"):
            seconds = value.total_seconds()
            if seconds > 0 and (best is None or seconds < best):
                best = seconds
    return best


def _gaps_from_frame(frame) -> dict[str, float]:
    times: dict[str, float] = {}
    for row in frame.itertuples():
        code = getattr(row, "driverCode", None)
        seconds = _best_q_seconds(row)
        if isinstance(code, str) and code and seconds:
            times[code] = seconds
    if not times:
        return {}
    pole = min(times.values())
    return {code: round(seconds - pole, 3) for code, seconds in times.items()}


def fetch_season_quali_gaps(season: int) -> dict[tuple[int, str], float]:
    """(round, driver) -> gap to pole in seconds, for a whole season. Paginated."""
    from fastf1.ergast import Ergast

    ergast = Ergast()
    gaps: dict[tuple[int, str], float] = {}
    offset = 0
    while True:
        response = ergast.get_qualifying_results(season=season, limit=100, offset=offset)
        got = sum(len(frame) for frame in response.content)
        for desc, frame in zip(response.description.itertuples(), response.content):
            for code, gap in _gaps_from_frame(frame).items():
                gaps[(int(desc.round), code)] = gap
        offset += got
        if got == 0 or offset >= int(getattr(response, "total_results", 0) or 0):
            break
    return gaps


def fetch_round_quali_gaps(season: int, round_number: int) -> dict[str, float]:
    """driver -> gap to pole for one round; empty when quali hasn't happened."""
    from fastf1.ergast import Ergast

    try:
        response = Ergast().get_qualifying_results(
            season=season, round=round_number, limit=100
        )
        return _gaps_from_frame(response.content[0])
    except Exception:
        return {}


def fetch_qualifying_grid(season: int, round_number: int) -> dict[str, int]:
    """driver code -> quali position; empty dict when quali hasn't happened."""
    from fastf1.ergast import Ergast

    try:
        response = Ergast().get_qualifying_results(
            season=season, round=round_number, limit=100
        )
        frame = response.content[0]
    except Exception:
        return {}
    grid: dict[str, int] = {}
    for row in frame.itertuples():
        code = getattr(row, "driverCode", None)
        if isinstance(code, str) and code:
            grid[code] = int(row.position)
    return grid
