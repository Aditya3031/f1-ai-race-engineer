"""Swap the LightGBM object in a saved artifact for a numpy TreeEnsemble.

The training script already saves the portable form; this converts an
artifact trained before that change, without retraining, and proves the
predictions are unchanged before overwriting anything.

    python ml/make_portable.py ml/artifacts/results_model.joblib
"""
import sys
from pathlib import Path

import joblib
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.services.tree_ensemble import TreeEnsemble  # noqa: E402


def main(path: str) -> None:
    artifact = joblib.load(path)
    model = artifact["model"]
    if isinstance(model, TreeEnsemble):
        print(f"{path}: already portable")
        return
    portable = TreeEnsemble.from_lightgbm(model)
    X = np.random.default_rng(0).normal(size=(2000, portable.n_features)) * 3
    X[np.random.default_rng(1).random(X.shape) < 0.1] = np.nan
    diff = np.abs(portable.predict(X) - model.predict(X)).max()
    if diff > 1e-9:
        raise SystemExit(f"Portable model disagrees with LightGBM (max diff {diff}) — not saving")
    artifact["model"] = portable
    joblib.dump(artifact, path)
    print(f"{path}: converted {len(portable.trees)} trees, max prediction diff {diff:.1e}")


if __name__ == "__main__":
    main(sys.argv[1])
