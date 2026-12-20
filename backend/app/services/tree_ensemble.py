"""A trained LightGBM model as plain numpy arrays.

LightGBM's compiled library needs the system OpenMP runtime (libgomp), which
serverless Python runtimes such as Vercel's do not ship, so unpickling a
LightGBM model there fails and the forecast endpoints went dark. Training
still uses LightGBM; the saved artifact holds this class instead, which walks
the exact same trees with numpy and gives identical predictions
(tests/test_tree_ensemble.py checks this against LightGBM itself).

Only numerical "<=" splits are supported, which is all this project's models
use; conversion refuses anything else rather than predict wrongly.
"""
from __future__ import annotations

import numpy as np

_MISSING = {"None": 0, "Zero": 1, "NaN": 2}
_ZERO = 1e-35  # LightGBM's kZeroThreshold


class TreeEnsemble:
    def __init__(self, trees: list[dict], n_features: int, objective: str):
        self.trees = trees
        self.n_features = n_features
        self.objective = objective

    # --- conversion ----------------------------------------------------------

    @classmethod
    def from_lightgbm(cls, model) -> "TreeEnsemble":
        booster = getattr(model, "booster_", model)
        dump = booster.dump_model()
        trees = [cls._flatten(t["tree_structure"]) for t in dump["tree_info"]]
        return cls(trees, int(dump["max_feature_idx"]) + 1, str(dump.get("objective", "")))

    @staticmethod
    def _flatten(root: dict) -> dict:
        feature, threshold, default_left, missing, left, right, leaves = [], [], [], [], [], [], []

        def visit(node: dict) -> int:
            if "leaf_value" in node:
                leaves.append(float(node["leaf_value"]))
                return -len(leaves)              # leaves are encoded as -(index + 1)
            if node.get("decision_type") != "<=":
                raise ValueError(f"Unsupported split type {node.get('decision_type')!r}")
            i = len(feature)
            feature.append(int(node["split_feature"]))
            threshold.append(float(node["threshold"]))
            default_left.append(bool(node["default_left"]))
            missing.append(_MISSING[node.get("missing_type", "None")])
            left.append(0)
            right.append(0)
            left[i] = visit(node["left_child"])
            right[i] = visit(node["right_child"])
            return i

        visit(root)
        return {
            "feature": np.array(feature, dtype=np.int32),
            "threshold": np.array(threshold),
            "default_left": np.array(default_left, dtype=bool),
            "missing": np.array(missing, dtype=np.int8),
            "left": np.array(left, dtype=np.int32),
            "right": np.array(right, dtype=np.int32),
            "leaves": np.array(leaves),
        }

    # --- inference -----------------------------------------------------------

    def predict(self, X) -> np.ndarray:
        X = np.asarray(X, dtype=float)
        if X.ndim == 1:
            X = X[None, :]
        if X.shape[1] != self.n_features:
            raise ValueError(f"Expected {self.n_features} features, got {X.shape[1]}")
        rows = np.arange(len(X))
        out = np.zeros(len(X))
        for tree in self.trees:
            if len(tree["feature"]) == 0:        # a single-leaf tree
                out += tree["leaves"][0]
                continue
            node = np.zeros(len(X), dtype=np.int64)
            active = node >= 0
            while active.any():
                idx = node[active]
                x = X[rows[active], tree["feature"][idx]]
                miss = tree["missing"][idx]
                nan = np.isnan(x)
                go_left = np.where(nan & (miss == 0), 0.0, x) <= tree["threshold"][idx]
                use_default = (nan & (miss == 2)) | ((miss == 1) & (nan | (np.abs(x) <= _ZERO)))
                go_left = np.where(use_default, tree["default_left"][idx], go_left)
                node[active] = np.where(go_left, tree["left"][idx], tree["right"][idx])
                active = node >= 0
            out += tree["leaves"][-node - 1]
        return out
