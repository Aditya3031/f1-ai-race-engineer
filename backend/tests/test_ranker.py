"""Learning-to-rank artifact path — offline, synthetic data."""
import numpy as np
from lightgbm import LGBMRanker

from app.services.results_features import (
    RANKER_FEATURE_NAMES,
    RESULTS_FEATURE_NAMES,
    add_field_context,
)
from app.services.results_model import expected_positions

GRID = RESULTS_FEATURE_NAMES.index("grid")


def _field(rng, n=20):
    X = rng.normal(8, 3, size=(n, len(RESULTS_FEATURE_NAMES)))
    X[:, GRID] = rng.permutation(np.arange(1, n + 1))
    return X


def test_field_context_shape_and_ranks():
    X = _field(np.random.default_rng(0))
    Z = add_field_context(X)
    assert Z.shape[1] == len(RANKER_FEATURE_NAMES)
    grid_rank = Z[:, len(RESULTS_FEATURE_NAMES)]  # first context column = grid rank
    assert np.array_equal(grid_rank, X[:, GRID])
    assert Z[:, len(RESULTS_FEATURE_NAMES) + 6].min() == 0  # grid gap to best


def test_field_context_is_per_race():
    rng = np.random.default_rng(1)
    a, b = _field(rng), _field(rng)
    Z = add_field_context(np.vstack([a, b]), race_ids=[1] * 20 + [2] * 20)
    assert np.array_equal(Z[:20], add_field_context(a))
    assert np.array_equal(Z[20:], add_field_context(b))


def test_ranker_artifact_returns_finishing_order():
    rng = np.random.default_rng(2)
    races = [_field(rng) for _ in range(40)]
    X = np.vstack(races)
    y = np.clip(21 - X[:, GRID], 0, 30).astype(int)  # finish = grid
    model = LGBMRanker(n_estimators=50, min_child_samples=5, verbose=-1)
    model.fit(add_field_context(X, np.repeat(np.arange(40), 20)), y, group=[20] * 40)

    test = _field(rng)
    pos = expected_positions({"kind": "ranker", "model": model}, test)
    assert sorted(pos) == list(range(1, 21))
    assert pos[np.argmin(test[:, GRID])] == 1  # pole sitter predicted to win
