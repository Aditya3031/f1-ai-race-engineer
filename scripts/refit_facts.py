"""
Carries the grid, the sector lines and the DRS zones over to a corrected road, then rewrites the table of the game.

    python scripts/refit_facts.py REV        REV: the commit whose circuit files the distances were read from

They are metres along the middle of the road. When the middle is measured again the lap grows or shrinks by a few
metres, so every place is looked up on the old middle and found again on the new one.
Distances along the pit lane stay: its path is not touched.
"""
import gzip
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

import circuit_table as table

ROOT = Path(__file__).resolve().parents[1]
FILES = "frontend/public/replay/circuits"


def middle(raw: bytes) -> tuple[np.ndarray, float]:
    f = json.loads(gzip.decompress(raw))
    c = np.array(f["centre_cm"], float).reshape(-1, 2) / 100
    return c, len(c) * f["step_m"]


class Move:
    def __init__(self, key: int, rev: str):
        old = subprocess.run(["git", "show", f"{rev}:{FILES}/{key}.json.gz"], cwd=ROOT, capture_output=True, check=True).stdout
        (self.a, self.la), (b, self.lb) = middle(old), middle((ROOT / FILES / f"{key}.json.gz").read_bytes())
        self.b, self.tree, self.worst = b, cKDTree(b), 0.0

    def __call__(self, s: float) -> float:
        n = len(self.a)
        u = (s % self.la) / self.la * n
        i = int(u)
        p = self.a[i % n] + (self.a[(i + 1) % n] - self.a[i % n]) * (u - i)
        # the nearest station that is also about as far round the lap: roads run side by side in places
        d, k = self.tree.query(p, k=min(24, len(self.b)))
        want = (s % self.la) / self.la * len(self.b)
        off = np.abs((k - want + len(self.b) / 2) % len(self.b) - len(self.b) / 2)
        ok = off * self.lb / len(self.b) < 120
        j = int(k[ok][0]) if ok.any() else int(round(want)) % len(self.b)
        q, nx = self.b[j], self.b[(j + 1) % len(self.b)]
        t = (nx - q) / max(1e-6, float(np.hypot(*(nx - q))))
        out = (j * self.lb / len(self.b) + float((p - q) @ t)) % self.lb
        self.worst = max(self.worst, abs((out - s + self.lb / 2) % self.lb - self.lb / 2))
        return out


def main(rev: str) -> None:
    # what the published table says stays: the pole side, and the grip (set in the table itself for the thin mountain air)
    was = subprocess.run(["git", "show", f"{rev}:frontend/lib/game/circuits.ts"], cwd=ROOT, capture_output=True, check=True).stdout.decode("utf-8")
    side = dict(re.findall(r"key: (\d+),.*?poleSide: (-?1)", was))
    grips = json.loads((table.DATA / "grip.json").read_text())
    grips.update({k: float(g) for k, g in re.findall(r"key: (\d+),.*?grip: ([\d.]+)", was) if k in grips})
    (table.DATA / "grip.json").write_text(json.dumps(grips), encoding="utf-8", newline="\n")
    for path in sorted(table.DATA.glob("[0-9]*.json"), key=lambda p: int(p.stem)):
        f = json.loads(path.read_text(encoding="utf-8"))
        if not (ROOT / FILES / f"{path.stem}.json.gz").is_file() or "sectors" not in f:
            continue
        if path.stem in side and f.get("poleSide") != int(side[path.stem]):
            f["poleSide"] = int(side[path.stem])
            path.write_text(json.dumps(f), encoding="utf-8", newline="\n")
        now = middle((ROOT / FILES / f"{path.stem}.json.gz").read_bytes())[1]
        if round(now) == round(f["length"]):
            continue                                                    # done before, or the road is as it was
        if f.get("modelled"):                                           # sector lines of the past are thirds of the lap
            f["sectors"], f["drs"] = [round(now / 3), round(now * 2 / 3)], []
        else:
            m = Move(int(path.stem), rev)
            f["gridS"] = round(m(f["gridS"]), 1) if f["gridS"] >= 0 else f["gridS"]
            f["sectors"] = [round(m(s)) for s in f["sectors"]]
            f["drs"] = [[round(m(a)), round(m(b))] for a, b in f["drs"]]
            print(path.stem, f["name"], f"{f['length']} -> {now:.0f} m, places moved up to {m.worst:.0f} m")
        f["length"] = round(now)
        path.write_text(json.dumps(f), encoding="utf-8", newline="\n")
    s = table.OUT.read_text(encoding="utf-8")
    head = s.split("  // --- written by scripts/circuit_table.py\n")[0]
    new = head
    for line in head.splitlines():                                      # the three set by hand
        k = re.match(r"  \{ key: (\d+),", line)
        if not k:
            continue
        m = Move(int(k[1]), rev)
        q = next(r for r in was.splitlines() if r.startswith(k[0]))             # from the published row, so a second run changes nothing
        q = re.sub(r"gridS: ([\d.]+)", lambda g: f"gridS: {round(m(float(g[1])), 1):g}", q)
        q = re.sub(r"sectors: \[(\d+), (\d+)\]", lambda g: f"sectors: [{round(m(int(g[1])))}, {round(m(int(g[2])))}]", q)
        q = re.sub(r"(detect|from|to): (\d+)", lambda g: f"{g[1]}: {round(m(int(g[2])))}", q)
        print(k[1], f"{m.la:.0f} -> {m.lb:.0f} m, places moved up to {m.worst:.0f} m")
        new = new.replace(line, q)
    table.OUT.write_text(new + s[len(head):], encoding="utf-8", newline="\n")
    table.main()


if __name__ == "__main__":
    main(sys.argv[1])
