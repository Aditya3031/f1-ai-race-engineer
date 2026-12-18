"""Rule-based pit strategy engine.

Decision rules in priority order (first match wins):
  1. Tyres critically worn            -> PIT_NOW
  2. Undercut window on car ahead     -> UNDERCUT
  3. Fresher tyres than car behind    -> OVERCUT
  4. Otherwise                        -> STAY_OUT

Pure functions; thresholds are named constants that become learned parameters
in the strategy optimizer. Confidence reflects how decisively thresholds are crossed.
"""
from dataclasses import dataclass, field

from app.services.tyre_model import DegradationEstimate

CRITICAL_LIFE_PCT = 90.0      # beyond this the tyre is a liability
UNDERCUT_TYRE_ADVANTAGE = 5   # laps fresher the rival's tyres can be before undercut is off
OVERCUT_FRESHNESS_MARGIN = 8  # our tyres must be this many laps fresher to overcut


@dataclass
class RaceContext:
    """Snapshot of one driver's situation on a given lap."""

    lap: int
    total_laps: int
    gap_ahead_s: float | None      # None = leading
    gap_behind_s: float | None     # None = last
    rival_ahead_tyre_age: int | None = None
    rival_behind_tyre_age: int | None = None
    pit_loss_s: float = 22.0


@dataclass
class StrategyDecision:
    action: str
    confidence: float
    expected_gain_s: float | None
    reasoning: list[str]
    assumptions: list[str] = field(default_factory=list)


def recommend(tyres: DegradationEstimate, ctx: RaceContext, tyre_age: int) -> StrategyDecision:
    assumptions = [
        f"pit_loss={ctx.pit_loss_s:.1f}s",
        "no rain forecast",
        "no safety car",
    ]
    laps_left = ctx.total_laps - ctx.lap

    # Rule 0: not enough race left to gain from stopping.
    if laps_left <= 3:
        return StrategyDecision(
            action="STAY_OUT",
            confidence=0.95,
            expected_gain_s=None,
            reasoning=[f"Only {laps_left} laps remain — a stop cannot pay back {ctx.pit_loss_s:.0f}s pit loss"],
            assumptions=assumptions,
        )

    # Rule 1: critical wear overrides everything.
    if tyres.life_used_pct >= CRITICAL_LIFE_PCT:
        overshoot = tyres.life_used_pct - CRITICAL_LIFE_PCT
        return StrategyDecision(
            action="PIT_NOW",
            confidence=round(min(0.95, 0.8 + overshoot / 50), 2),
            expected_gain_s=round(tyres.degradation_s_per_lap * laps_left, 1),
            reasoning=[
                f"Tyres at {tyres.life_used_pct:.0f}% of estimated life — past the {CRITICAL_LIFE_PCT:.0f}% critical threshold",
                f"Staying out loses ~{tyres.degradation_s_per_lap:.2f} s/lap and risks a cliff",
            ],
            assumptions=assumptions,
        )

    # Rule 2: undercut — we pit first and jump the car ahead on fresh-tyre pace.
    if ctx.gap_ahead_s is not None and ctx.gap_ahead_s < ctx.pit_loss_s:
        rival_age = ctx.rival_ahead_tyre_age
        if rival_age is None or rival_age >= tyre_age - UNDERCUT_TYRE_ADVANTAGE:
            # Fresh tyres are worth roughly the rival's ongoing deg over an out-lap cycle.
            gain = round(max(ctx.pit_loss_s - ctx.gap_ahead_s, 0) * 0.15 + tyres.degradation_s_per_lap * 3, 1)
            closeness = 1 - ctx.gap_ahead_s / ctx.pit_loss_s  # closer = stronger undercut
            return StrategyDecision(
                action="UNDERCUT",
                confidence=round(0.55 + 0.3 * closeness, 2),
                expected_gain_s=gain,
                reasoning=[
                    f"Gap ahead ({ctx.gap_ahead_s:.1f}s) is inside the pit window ({ctx.pit_loss_s:.0f}s) — track position is winnable",
                    f"Fresh-tyre advantage estimated at {gain:.1f}s over the pit cycle",
                    f"Current degradation {tyres.degradation_s_per_lap:.2f} s/lap supports stopping early",
                ],
                assumptions=assumptions,
            )

    # Rule 3: overcut — rival behind on older tyres likely stops first; we extend.
    if (
        ctx.gap_behind_s is not None
        and ctx.gap_behind_s < ctx.pit_loss_s
        and ctx.rival_behind_tyre_age is not None
        and ctx.rival_behind_tyre_age >= tyre_age + OVERCUT_FRESHNESS_MARGIN
        and tyres.life_used_pct < 70
    ):
        margin = ctx.rival_behind_tyre_age - tyre_age
        return StrategyDecision(
            action="OVERCUT",
            confidence=round(min(0.85, 0.55 + margin * 0.02), 2),
            expected_gain_s=round(margin * 0.05, 1),
            reasoning=[
                f"Rival behind is {margin} laps older on tyres and within {ctx.gap_behind_s:.1f}s — they must stop first",
                f"Our tyres at {tyres.life_used_pct:.0f}% can extend and gain track position when they pit",
            ],
            assumptions=assumptions,
        )

    # Rule 4: default.
    return StrategyDecision(
        action="STAY_OUT",
        confidence=round(0.6 + 0.3 * (1 - tyres.life_used_pct / 100), 2),
        expected_gain_s=None,
        reasoning=[
            f"Tyres at {tyres.life_used_pct:.0f}% with ~{tyres.laps_remaining} laps of life remaining",
            "No undercut or overcut opportunity within the pit window",
            f"Degradation stable at {tyres.degradation_s_per_lap:.2f} s/lap",
        ],
        assumptions=assumptions,
    )
