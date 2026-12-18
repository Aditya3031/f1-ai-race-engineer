"""Pydantic response models — the API contract.

Every AI/strategy response inherits ExplainableResponse: predictions without
reasoning are not allowed by the schema itself. This contract stays stable
as rule-based logic is swapped for learned models.
"""
from enum import Enum

from pydantic import BaseModel, Field


class ExplainableResponse(BaseModel):
    """Base for any model/heuristic output. Explainability is mandatory."""

    confidence: float = Field(ge=0.0, le=1.0, description="0-1 confidence score")
    reasoning: list[str] = Field(description="Human-readable reasons, most important first")
    data_used: list[str] = Field(description="Which data sources informed this output")
    assumptions: list[str] = Field(default_factory=list)


class SessionInfo(BaseModel):
    year: int
    round: int
    event_name: str
    country: str
    session_type: str
    date: str | None = None


class DriverResult(BaseModel):
    position: int | None
    driver_code: str
    full_name: str
    team: str
    team_color: str | None = None
    grid_position: int | None = None
    status: str | None = None
    points: float | None = None


class Lap(BaseModel):
    lap_number: int
    lap_time_s: float | None
    compound: str | None
    tyre_life: int | None
    stint: int | None
    position: int | None
    is_pit_out: bool = False
    is_pit_in: bool = False
    track_status: str | None = None


class TyreAnalysis(ExplainableResponse):
    driver_code: str
    compound: str | None
    tyre_age_laps: int
    estimated_life_laps: int
    life_used_pct: float
    degradation_s_per_lap: float
    laps_remaining_estimate: int


class StrategyAction(str, Enum):
    PIT_NOW = "PIT_NOW"
    STAY_OUT = "STAY_OUT"
    UNDERCUT = "UNDERCUT"
    OVERCUT = "OVERCUT"


class StrategyRecommendation(ExplainableResponse):
    driver_code: str
    lap: int
    recommendation: StrategyAction
    expected_gain_s: float | None = None


class RaceStint(BaseModel):
    compound: str | None
    from_lap: int
    to_lap: int
    laps: int


class DriverRaceStints(BaseModel):
    driver_code: str
    position: int | None = None
    team: str
    team_color: str | None = None
    status: str | None = None
    stints: list[RaceStint]
    pit_laps: list[int]
    laps_completed: int


class RaceStintsResponse(BaseModel):
    """Actual strategies as raced — the ground truth the optimizer competes with."""

    event_name: str
    total_laps: int
    drivers: list[DriverRaceStints]


class ReplayDriver(BaseModel):
    driver_code: str
    team_color: str | None = None
    position: int | None = None
    clocks: list[float]  # cumulative seconds at the end of each completed lap


class RaceReplayResponse(BaseModel):
    event_name: str
    total_laps: int
    drivers: list[ReplayDriver]


class TelemetrySample(BaseModel):
    """One merged car+GPS telemetry sample (~5 Hz). x/y are track coordinates
    in decimetres; the frontend normalizes them into its own viewport."""

    t: float                # seconds since lap start
    x: float
    y: float
    speed_kmh: float
    throttle_pct: float
    brake: bool
    gear: int
    distance_m: float


class LapTelemetry(BaseModel):
    lap_number: int
    lap_time_s: float | None
    compound: str | None = None
    samples: list[TelemetrySample]


class TelemetryComparison(BaseModel):
    """Selected lap vs the driver's session-best lap. `best` is None when the
    selected lap IS the best lap. Raw data, not a model output — hence no
    ExplainableResponse contract."""

    driver_code: str
    team: str | None = None
    team_color: str | None = None
    event_name: str
    selected: LapTelemetry
    best: LapTelemetry | None = None


class DuelCorner(BaseModel):
    number: int
    letter: str = ""
    x: float
    y: float
    distance_m: float
    best_driver: str | None = None
    times: dict[str, float]  # driver code -> segment time (s)


class DuelWeakness(BaseModel):
    corner: str
    delta_s: float
    vs_driver: str
    suggestion: str


class DuelDriver(BaseModel):
    driver_code: str
    team: str | None = None
    team_color: str | None = None
    lap_number: int
    lap_time_s: float | None
    compound: str | None = None
    samples: list[TelemetrySample]
    strengths: list[str]
    weaknesses: list[DuelWeakness]


class DuelResponse(BaseModel):
    """Fastest-lap comparison between 2-4 drivers with per-corner analysis."""

    event_name: str
    corners: list[DuelCorner]
    drivers: list[DuelDriver]


class DriverTitleOut(BaseModel):
    driver_code: str
    team: str
    current_points: float
    expected_points: float
    p_title: float = Field(ge=0.0, le=1.0)


class TeamTitleOut(BaseModel):
    team: str
    current_points: float
    expected_points: float
    p_title: float = Field(ge=0.0, le=1.0)


class ChampionshipForecast(ExplainableResponse):
    """Season-end title probabilities from simulated remaining rounds."""

    year: int
    engine: str = "championship-sim"
    rounds_completed: int
    rounds_remaining: int
    drivers: list[DriverTitleOut]
    teams: list[TeamTitleOut]


class DriverForecast(BaseModel):
    driver_code: str
    team: str
    grid: int | None = None
    expected_finish: float
    p_win: float = Field(ge=0.0, le=1.0)
    p_podium: float = Field(ge=0.0, le=1.0)
    p_points: float = Field(ge=0.0, le=1.0)
    p_dnf: float | None = Field(default=None, ge=0.0, le=1.0)
    key_factors: list[str]


class ResultsForecast(ExplainableResponse):
    """Full-field race outcome forecast. Probabilities come from Monte
    Carlo simulation over the model's residual error, so p_win sums to ~1
    across the field by construction."""

    year: int
    round: int
    event_name: str
    engine: str = "race-outcome"
    stale: bool = False  # True when served from the stored history because live data was unavailable
    grid_known: bool
    drivers: list[DriverForecast]


class StrategyStint(BaseModel):
    compound: str
    laps: int


class StrategyPlan(BaseModel):
    stints: list[StrategyStint]
    pit_laps: list[int]
    stops: int
    expected_delta_s: float  # vs the best plan (Monte Carlo mean)
    p_best: float = Field(ge=0.0, le=1.0)


class StrategyForecast(ExplainableResponse):
    """Tyre-split optimization: ranked pit plans from learned deg curves
    at the forecast track temperature, Monte Carlo over deg + safety cars."""

    year: int
    round: int
    event_name: str
    engine: str = "strategy-optimizer"
    total_laps: int
    track_temp_c: float | None = None
    air_temp_c: float | None = None
    rain_probability: float | None = None
    weather_source: str
    plans: list[StrategyPlan]


class UndercutAnalysis(ExplainableResponse):
    """Learned undercut pricing against the actual car ahead."""

    driver_code: str
    lap: int
    verdict: str  # UNDERCUT_WORKS | MARGINAL | UNDERCUT_FAILS | NO_TARGET
    rival_ahead: str | None = None
    gap_ahead_s: float | None = None
    ev_s: float | None = None
    best_compound: str | None = None
    stay_out_drift_s: float | None = None


class PacePrediction(ExplainableResponse):
    """Next-lap pace prediction. `engine` says whether a trained model
    produced it or the baseline rule fallback did — the contract is identical."""

    driver_code: str
    lap: int
    engine: str
    predicted_next_lap_s: float
    predicted_delta_s: float
    baseline_s: float
    last_lap_s: float
    rule_next_lap_s: float | None = None
    model_mae_s: float | None = None
