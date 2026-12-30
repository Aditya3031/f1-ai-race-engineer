"""Lays a circuit over an aerial photograph, to check it against the real place.

    python scripts/aerial.py 151 out.jpg [--box x0 y0 x1 y1] [--px 1800] [--bare] [--source usgs]

The box is in track metres (east-ish, north-ish; default the whole circuit). USGS photographs
are public domain and cover the United States only. Nothing downloaded here goes into the game.
"""
import argparse, gzip, io, json, math, sys, time
from pathlib import Path

import numpy as np
import requests
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).parent))
from build_circuit import Geo

URL = "https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage"


class Place:
    def __init__(self, key: str):
        self.d = d = json.loads(gzip.open(Path(__file__).parents[1] / f"frontend/public/replay/circuits/{key}.json.gz").read())
        a = math.radians(d["north_deg"])
        self.R = np.array([[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]])
        self.geo = Geo(d["lat"], d["lon"])
        self.shift = self.fit(key)

    def ll(self, p):
        q = (np.asarray(p, float) + self.shift) @ self.R.T
        return self.geo.ll(q[:, 0], q[:, 1])

    def fit(self, key):
        """The file's own origin in map metres, from the mapped racing road (None mapped: no shift)."""
        from scipy.spatial import cKDTree
        e = json.load(open(Path(__file__).parents[1] / f"data/cache/circuits/osm-{key}.json", encoding="utf8"))["elements"]
        P = []
        for w in e:
            t = w.get("tags", {})
            if t.get("highway") == "raceway" and "pit" not in (t.get("name") or "").lower() and w.get("geometry"):
                q = self.geo.enu([g["lat"] for g in w["geometry"]], [g["lon"] for g in w["geometry"]])
                for a, b in zip(q, q[1:]):
                    n = max(2, int(np.hypot(*(b - a)) / 3))
                    P += [a + (b - a) * u for u in np.linspace(0, 1, n)]
        self.off = None
        if not P:
            return np.zeros(2)
        P, c = np.array(P) @ self.R, np.array(self.d["centre_cm"], float).reshape(-1, 2) / 100
        sh, tree = P.mean(0) - c.mean(0), cKDTree(P)
        for _ in range(80):
            d, i = tree.query(c + sh)
            sh = sh + (P[i] - c - sh)[d < np.percentile(d, 80)].mean(0)
        self.off = d
        return sh

    def edges(self):
        d = self.d
        c = np.array(d["centre_cm"], float).reshape(-1, 2) / 100
        t = np.roll(c, -1, 0) - np.roll(c, 1, 0)
        t /= np.linalg.norm(t, axis=1)[:, None]
        n = np.column_stack([-t[:, 1], t[:, 0]])
        return c, c + n * (np.array(d["left_cm"]) / 100)[:, None], c - n * (np.array(d["right_cm"]) / 100)[:, None]


def photo(pl: Place, box, px: int):
    """The photograph and a function from track metres to its pixels."""
    x0, y0, x1, y1 = box
    la, lo = pl.ll([[x0, y0], [x1, y0], [x1, y1], [x0, y1]])
    s, w, n, e = la.min(), lo.min(), la.max(), lo.max()
    hgt = round(px * (n - s) / (e - w))   # square degrees, or the server widens the box
    for go in range(6):   # the server is often busy
        try:
            r = requests.get(URL, params=dict(bbox=f"{w},{s},{e},{n}", bboxSR=4326, imageSR=4326, size=f"{px},{hgt}", format="jpgpng", f="image"), timeout=60)
            if r.ok:
                break
        except requests.RequestException:
            pass
        time.sleep(2 + 2 * go)
    r.raise_for_status()
    im = Image.open(io.BytesIO(r.content)).convert("RGB")

    def to(p):
        a, b = pl.ll(p)
        return np.column_stack([(b - w) / (e - w) * im.width, (n - a) / (n - s) * im.height])
    return im, to


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("key"); ap.add_argument("out"); ap.add_argument("--box", nargs=4, type=float); ap.add_argument("--px", type=int, default=1800); ap.add_argument("--bare", action="store_true")
    o = ap.parse_args()
    pl = Place(o.key)
    c, l, r = pl.edges()
    box = o.box or [*(c.min(0) - 60), *(c.max(0) + 60)]
    im, to = photo(pl, box, o.px)
    if not o.bare:
        g = ImageDraw.Draw(im)
        for e, col in ((l, "#00ffff"), (r, "#ffea00")):
            g.line([tuple(q) for q in to(np.vstack([e, e[:1]]))], fill=col, width=1)
        g.line([tuple(q) for q in to(np.array(pl.d["pit_cm"], float).reshape(-1, 2) / 100)], fill="#ff30ff", width=1)
        for i in range(0, len(c), 50):
            q = to(c[i:i + 1])[0]
            g.text((q[0] + 6, q[1] - 5), str(round(i * pl.d["step_m"])), fill="white", stroke_width=2, stroke_fill="black")
    im.save(o.out, quality=90)
