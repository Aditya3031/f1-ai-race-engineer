# ml/ — training pipelines

Three trainers, one pattern: features live in `backend/app/services/` and are
shared with serving, evaluation is strictly on data the model never trained
on, and artifacts land in `artifacts/` (committed, ~1.5 MB, so a fresh clone
serves real models with no training step).

| Trainer | Model | Evaluation |
|---|---|---|
| `train_results_model.py` | Race outcome — LightGBM LambdaRank (ridge and GBM regression candidates) | Walk-forward over the test season, retrained before every race |
| `train_tyre_model.py` | Per-compound degradation curves (used by the strategy optimizer and undercut pricing) | GroupKFold by race |
| `train_pace_model.py` | Next-lap pace (gradient boosting) | Held-out races vs persistence and rule baselines |

## Race outcome

`python ml/train_results_model.py --rows data/results_rows.npz`

- **Rows**: one per driver per race, 2018 → test season (≈4,000 rows). Every feature uses only races
  before it: rolling driver/team form, season form, track history, DNF rate, experience, grid,
  qualifying gap to pole.
- **Field context** (`add_field_context`): each driver's rank and gap-to-best within that race's field
  for the key features. The model decides *who beats whom today*, so relative features matter more
  than absolute ones.
- **Candidates**: ridge and gradient boosting regress the correction to the grid slot; the LambdaRank
  ranker optimises each race's finishing order directly (relevance = 21 − position, one query per race).
- **Selection**: best mean of Spearman and podium overlap across the walk-forward races — the product
  is an order, so MAE alone is the wrong target.
- **Probabilities**: predicted order → Monte Carlo with team-correlated noise and per-driver DNF rolls;
  the noise level is chosen by Brier score on P(win) and P(podium).

2026 season, 23 races, walk-forward:

| model | MAE | Spearman | winner hit | podium overlap |
|---|---|---|---|---|
| grid-as-finish | 3.53 | 0.652 | 65% | 59% |
| form-last5 | 3.74 | 0.637 | 17% | 39% |
| ridge | **3.36** | 0.692 | 43% | 59% |
| gbm | 3.51 | 0.682 | 52% | 52% |
| **lgbm-ranker** | 3.46 | **0.696** | **74%** | **68%** |

## Tyre curves

`train_tyre_model.py`: ~47k clean laps across 2024–2026, as a function of tyre age, fuel load and
track temperature; GroupKFold MAE ≈ 0.80 s/lap. Trees extrapolate flat, so the optimizer adds a
stint-length guard (no stint beyond 125% of typical compound life).

## Negative results

Documented so they aren't re-tried blindly:

- **Recency-weighting** the results training (3× current season): ridge unchanged, GBM regressed. Rejected.
- **Practice long-run pace** as a forecast feature: flat with the real grid (the grid already encodes
  weekend pace) and flat in a dedicated pre-qualifying backtest (MAE 4.73 with vs 4.71 without). Kept
  only as a displayed factor.
- **Wet/intermediate tyre curves**: ~1,075 intermediate laps in the cache but ~80% from one race and
  only 19 full-wet laps — a curve would memorise Montreal, not model rain. Not built.

## Lap pace


```bash
cd backend && .venv\Scripts\activate     # deps live in the backend venv
python ../ml/train_pace_model.py --train 2024:1-14 --test 2024:15-19
```

Race specs are `YEAR:A-B` or `YEAR:A,B,C`; pass several to mix seasons
(`--train 2023:1-22 2024:1-14`). Sessions are downloaded and cached on first
use (~1 min each), instant afterwards.

### Results (train 2024 R1–14, test 2024 R15–19, 10 935 / 4 544 samples)

| predictor | MAE (s/lap) | P90 |
|---|---|---|
| persistence (next = last lap) | 0.422 | 1.001 |
| rule baseline (last lap + fitted slope) | 0.429 | 1.014 |
| ridge | 0.482 | 1.159 |
| **gbm (selected)** | **0.400** | **0.826** |

Top permutation importances: `mean3_delta_s`, `last_delta_s`, `deg_slope_s_per_lap`, `stint_clean_laps` — recent pace carries most signal, as expected.

The headline win is modest on MAE but large at the tail (P90 0.83s vs 1.01s):
the model is much less wrong than linear extrapolation when a stint's
behaviour changes. Adding a second season to `--train` is the easiest next
improvement.

### Design notes

- Target is the next lap's **delta vs the stint clean-lap median**, not absolute time — removes track/car/driver base pace so the model generalizes to unseen circuits.
- Targets only from green-flag, dry, non-pit laps. Feature inputs are the raw stint exactly as the API sees it; the 107% outlier rule inside the feature builder absorbs SC/traffic noise.
- The artifact embeds its feature list; serving rejects a mismatch and falls back to the rule baseline, so a stale model can never silently mis-predict.
