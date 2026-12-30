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
from geo import Geo

ROADS = {"primary", "secondary", "tertiary", "trunk", "residential", "unclassified", "service", "living_street", "raceway", "motorway", "primary_link", "secondary_link", "tertiary_link", "trunk_link", "motorway_link"}
URL = "https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage"


class Place:
    def __init__(self, key: str, file: Path | None = None):
        self.d = d = json.loads(gzip.open(file or Path(__file__).parents[1] / f"frontend/public/replay/circuits/{key}.json.gz").read())
        a = math.radians(d["north_deg"])
        self.R = np.array([[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]])
        self.geo = Geo(d["lat"], d["lon"])
        self.M = np.eye(2)          # a slight turn and stretch between the timing system's metres and the map's
        self.shift = self.fit(key)

    def ll(self, p):
        q = (np.asarray(p, float) @ self.M + self.shift) @ self.R.T
        return self.geo.ll(q[:, 0], q[:, 1])

    def back(self, lat, lon):
        """The other way: from the map to the circuit's own metres."""
        return (self.geo.enu(lat, lon) @ self.R - self.shift) @ np.linalg.inv(self.M)

    def fit(self, key):
        """The file's own origin in map metres, from the mapped racing road (None mapped: no shift)."""
        from scipy.spatial import cKDTree
        kept = Path(__file__).parents[1] / "data/cache/circuits"
        # the Grand Prix track of the Nürburgring was cut from the map of the Nordschleife
        e = json.load(open(next(f for f in (kept / f"osm-{key}.json", kept / "osm-1005.json") if f.exists()), encoding="utf8"))["elements"]
        self.off, self.ways = None, e
        if int(key) >= 1000:   # drawn from the map itself, about its own origin
            return np.zeros(2)
        c = np.array(self.d["centre_cm"], float).reshape(-1, 2) / 100

        def roads(race):
            P = []
            for w in e:
                t = w.get("tags", {})
                hit = t.get("highway") == "raceway" and "pit" not in (t.get("name") or "").lower() if race else t.get("highway") in ROADS
                if hit and w.get("geometry"):
                    q = self.geo.enu([g["lat"] for g in w["geometry"]], [g["lon"] for g in w["geometry"]])
                    for a, b in zip(q, q[1:]):
                        P += [a + (b - a) * u for u in np.linspace(0, 1, max(2, int(np.hypot(*(b - a)) / 3)))]
            return np.array(P) @ self.R if P else None

        def slide(P, starts):
            tree, best = cKDTree(P), None
            for sh in starts:
                for _ in range(80):
                    d, i = tree.query(c + sh)
                    sh = sh + (P[i] - c - sh)[d < np.percentile(d, 80)].mean(0)
                if best is None or np.percentile(d, 75) < np.percentile(best[0], 75):
                    best = d, sh
            return best

        P, best = roads(True), None
        if P is not None:
            best = slide(P, (P.mean(0) - c.mean(0), np.zeros(2)))
        if best is None or np.median(best[0]) > 4:
            # a race on public roads: try the whole neighbourhood in steps, keep where the lap lies on roads
            P = roads(False); tree = cKDTree(P); few = c[:: max(1, len(c) // 260)]
            g = [np.array([x, y], float) for x in range(-1400, 1401, 25) for y in range(-1400, 1401, 25)]
            score = [np.percentile(tree.query(few + q, distance_upper_bound=60)[0].clip(0, 60), 75) for q in g]
            best = slide(P, [g[k] for k in np.argsort(score)[:12]])
        self.off = best[0]
        tree, M, sh = cKDTree(P), np.eye(2), best[1]
        for _ in range(150):
            d, i = tree.query(c @ M + sh)
            ok = d < np.percentile(d, 85)
            a, b = c[ok], P[i[ok]]
            am, bm = a.mean(0), b.mean(0)
            x, y = ((a - am) * (b - bm)).sum(), ((a[:, 0] - am[0]) * (b[:, 1] - bm[1]) - (a[:, 1] - am[1]) * (b[:, 0] - bm[0])).sum()
            M = np.array([[x, y], [-y, x]]) / ((a - am) ** 2).sum()
            sh = bm - am @ M
        if abs(math.hypot(*M[0]) - 1) < 0.006 and abs(math.degrees(math.atan2(M[0, 1], M[0, 0]))) < 0.7 and np.percentile(d, 75) < np.percentile(best[0], 75):
            self.off, self.M = d, M
            return sh
        return best[1]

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
