import numpy as np
import pytest

from app.services.tree_ensemble import TreeEnsemble

lgb = pytest.importorskip("lightgbm")


def _data(seed=0, n=600):
    rng = np.random.default_rng(seed)
    X = rng.normal(size=(n, 6))
    X[rng.random(X.shape) < 0.1] = np.nan       # missing values take the default branch
    X[rng.random(X.shape) < 0.05] = 0.0
    y = np.nan_to_num(X[:, 0]) * 2 - np.nan_to_num(X[:, 3]) + rng.normal(0, 0.1, n)
    return X, y


def test_regressor_matches_lightgbm():
    X, y = _data()
    model = lgb.LGBMRegressor(n_estimators=60, num_leaves=15, verbose=-1).fit(X, y)
    portable = TreeEnsemble.from_lightgbm(model)
    np.testing.assert_allclose(portable.predict(X), model.predict(X), rtol=0, atol=1e-9)


def test_ranker_matches_lightgbm_with_zero_as_missing():
    X, y = _data(seed=1)
    groups = [20] * 30
    rel = np.clip(np.round(y - y.min()), 0, 30).astype(int)
    model = lgb.LGBMRanker(n_estimators=40, num_leaves=7, zero_as_missing=True, verbose=-1)
    model.fit(X, rel, group=groups)
    portable = TreeEnsemble.from_lightgbm(model)
    X_new, _ = _data(seed=2, n=200)
    np.testing.assert_allclose(portable.predict(X_new), model.predict(X_new), rtol=0, atol=1e-9)


def test_rejects_wrong_feature_count():
    X, y = _data()
    portable = TreeEnsemble.from_lightgbm(lgb.LGBMRegressor(n_estimators=3, verbose=-1).fit(X, y))
    with pytest.raises(ValueError):
        portable.predict(X[:, :4])
