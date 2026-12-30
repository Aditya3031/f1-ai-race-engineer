"""Humps in the road that no real circuit has: how hard the measured height throws a car at the speed it has there.

    python scripts/humps.py [limit in g]
"""
import gzip
import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parents[1]
limit = float(sys.argv[1]) if len(sys.argv) > 1 else 2.0
for path in sorted((HERE / "frontend/public/replay/circuits").glob("*.json.gz"), key=lambda p: int(p.name.split(".")[0])):
    d = json.loads(gzip.open(path).read())
    z, h = np.array(d["z_cm"], float) / 100, d["step_m"]
    c = np.array(d["centre_cm"], float).reshape(-1, 2) / 100
    e = np.roll(c, -5, 0) - c
    k = np.abs(np.angle(np.exp(1j * (np.roll(np.arctan2(e[:, 1], e[:, 0]), -5) - np.arctan2(e[:, 1], e[:, 0]))))) / (5 * h)
    v = np.minimum(80, np.sqrt(35 / np.maximum(k, 1e-4)))
    v = np.array([np.roll(v, s) for s in range(-8, 9)]).min(0)
    g = (np.roll(z, -2) - 2 * z + np.roll(z, 2)) / (2 * h) ** 2 * v**2 / 9.81
    spots, out = np.flatnonzero(np.abs(g) > limit), []
    for i in spots:
        if out and i - out[-1][1] < 15:
            out[-1][1] = i
            out[-1][2] = max(out[-1][2], abs(g[i]))
        else:
            out.append([i, i, abs(g[i])])
    if out:
        print(path.name.split(".")[0], d["name"], "; ".join(f"{a * h:.0f}-{b * h:.0f} m {m:.1f} g" for a, b, m in out[:9]), f"({len(out)})")
