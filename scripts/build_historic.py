"""Build circuits from before the position feed: the road comes from open map data.

    python scripts/build_historic.py 1031 1050 …      circuits
    python scripts/build_historic.py --map 1031       a picture of the mapped roads, to choose points on

scripts/circuits/historic.json says for each circuit which way it runs: points in metres east
and north of its middle, joined along mapped roads. Where a road is gone, points marked "free"
are joined directly. Height is the terrain model's, smoothed along the road. No lap was
recorded here, so grid, sectors, pit lane and zones are worked out from the shape.
"""
from __future__ import annotations

import argparse
import gzip
import heapq
import json
import math
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree

import build_circuit as B

SPEC = B.REPO / "scripts" / "circuits" / "historic.json"
CACHE = B.REPO / "data" / "cache" / "circuits"
STEP = B.STEP


def ways(geo: B.Geo, elements: list[dict]) -> tuple[list[np.ndarray], list[np.ndarray], list[dict]]:
    race, roads, tags = [], [], []
    for el in elements:
        t = el.get("tags", {})
        if el["type"] == "way" and t.get("highway") and len(el.get("geometry") or []) > 1:
            g = geo.enu([p["lat"] for p in el["geometry"]], [p["lon"] for p in el["geometry"]])
            if t["highway"] == "raceway":
                race.append(g)
                tags.append(t)
            else:
                roads.append(g)
    return race, roads, tags


def side_road(t: dict) -> bool:
    """Pit lanes, warm-up lanes and kart tracks."""
    says = " ".join(str(t.get(k, "")) for k in ("name", "raceway", "service", "sport", "note")).lower()
    return any(q in says for q in ("pit", "warmup", "kart", "boxen", "stands", "paddock"))


class Net:
    """Mapped roads as a graph; driving on a road that is no raceway costs `dear` times its length."""

    def __init__(self, race, roads, dear: float):
        self.ids, self.xy, self.edges = {}, [], {}
        for group, cost in ((race, 1.0), (roads, dear)):
            for w in group:
                dense = [w[0]]
                for a, b in zip(w, w[1:]):
                    m = max(1, int(np.hypot(*(b - a)) // 10))
                    dense += [a + (b - a) * (k + 1) / m for k in range(m)]
                for a, b in zip(dense, dense[1:]):
                    i, j = self.node(a), self.node(b)
                    if i != j:
                        d = float(np.hypot(*(b - a))) * cost
                        self.edges.setdefault(i, []).append((j, d))
                        self.edges.setdefault(j, []).append((i, d))
            if cost == 1.0:
                self.own = len(self.xy)
        self.pts = np.array(self.xy)
        self.tree = cKDTree(self.pts)
        self.race = cKDTree(self.pts[: self.own]) if self.own else None

    def node(self, p) -> int:
        k = (round(p[0] * 5), round(p[1] * 5))
        if k not in self.ids:
            self.ids[k] = len(self.xy)
            self.xy.append(np.array(p, float))
        return self.ids[k]

    def near(self, p) -> list[int]:
        """Places on roads a point may mean: raceways if one is near, else every road within a few metres."""
        for tree in (self.race, self.tree):
            if tree is None:
                continue
            d, i = tree.query(p[:2], k=min(12, tree.n))
            ok = [int(b) for a, b in zip(np.atleast_1d(d), np.atleast_1d(i)) if a < 30]
            if ok:
                return ok
        return [int(self.tree.query(p[:2])[1])]

    def paths(self, a: int, goals: list[int]) -> dict[int, tuple[float, list[int]]]:
        dist, back, heap, left, out = {a: 0.0}, {}, [(0.0, a)], set(goals), {}
        while heap and left:
            d, i = heapq.heappop(heap)
            if d > dist[i]:
                continue
            if i in left:
                left.discard(i)
                ids = [i]
                while ids[-1] != a:
                    ids.append(back[ids[-1]])
                out[i] = (d, ids[::-1])
            for j, w in self.edges.get(i, ()):
                if d + w < dist.get(j, 1e18):
                    dist[j], back[j] = d + w, i
                    heapq.heappush(heap, (d + w, j))
        return out


def leg(net: Net, pts: list) -> np.ndarray:
    """The shortest way along the roads past all points, never turning round on the spot."""
    best = {c: (4 * float(np.hypot(*(net.pts[c] - pts[0][:2]))), [c]) for c in net.near(pts[0])}
    for p in pts[1:]:
        goals, new = net.near(p), {}
        for a, (cost, ids) in best.items():
            for g, (d, more) in net.paths(a, goals).items():
                total = cost + d + 4 * float(np.hypot(*(net.pts[g] - p[:2])))
                if len(ids) > 1 and len(more) > 1 and more[1] == ids[-2]:
                    total += 600
                if g not in new or total < new[g][0]:
                    new[g] = (total, ids + more[1:])
        if not new:
            raise SystemExit(f"no road to {p}")
        best = new
    return net.pts[min(best.values(), key=lambda v: v[0])[1]]


def route(net: Net, points: list, closed: bool = True) -> np.ndarray:
    """Points joined along the roads. [x, y] sits on a road, [x, y, "free"] is taken as it is."""
    free = lambda p: len(p) > 2  # noqa: E731
    if closed:                                                  # begin at a free point, so that every run on roads is whole
        k = next((i for i, p in enumerate(points) if free(p)), None)
        points = points + points[:1] if k is None else points[k:] + points[:k + 1]
    out, run = [], []
    for p in points + [None]:
        if p is not None and not free(p):
            run.append(p)
            continue
        if run:
            out.append(leg(net, run))
            run = []
        if p is not None:
            out.append(np.array([p[:2]], float))
    return np.vstack(out)


def bend(p: np.ndarray, closed: bool = True) -> np.ndarray:
    a, b = (np.roll(p, 1, 0), np.roll(p, -1, 0)) if closed else (np.vstack([p[:1], p[:-1]]), np.vstack([p[1:], p[-1:]]))
    d1, d2 = p - a, b - p
    ang = np.arctan2(d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0], (d1 * d2).sum(1))
    return ang / np.maximum(0.3, (np.hypot(*d1.T) + np.hypot(*d2.T)) / 2)


def round_off(p: np.ndarray, tight: float, soft: float, closed: bool = True) -> np.ndarray:
    """Mapped corners are polygons and city corners are square: smooth, and more where it still bends tighter than `tight` metres."""
    p = B.resample(p, STEP, closed)
    mode = "wrap" if closed else "nearest"
    p = B.resample(gaussian_filter1d(p, soft / STEP, axis=0, mode=mode), STEP, closed)
    for _ in range(200):
        k = np.abs(bend(p, closed))
        if not closed:
            k[:2] = k[-2:] = 0
        if k.max() < 1 / tight:
            break
        w = np.clip(gaussian_filter1d((k > 0.93 / tight).astype(float), 3, mode=mode) * 4, 0, 1)[:, None]
        p = p * (1 - w) + gaussian_filter1d(p, 2.0, axis=0, mode=mode) * w
        p = B.resample(p, STEP, closed)
    return p


def speeds(p: np.ndarray, wide: float) -> np.ndarray:
    """Rough speed of a modern car along the road, km/h, every 10 m: enough to find straights and braking zones."""
    q = B.resample(p[:, :2], 10.0, True)
    k = np.abs(gaussian_filter1d(bend(q), 2.0, mode="wrap"))
    k = np.maximum(k - 0.0016 * wide / 12, 1e-5) * 0.82               # the line is wider than the road's middle
    v = np.minimum(np.sqrt(26.0 / k), 91.0)
    for _ in range(2):
        for i in range(len(v)):
            j = i - 1
            v[i] = min(v[i], math.sqrt(v[j] ** 2 + 2 * 10 * max(0.6, 13.5 - 0.0016 * v[j] ** 2)))
        for i in range(len(v) - 1, -1, -1):
            j = (i + 1) % len(v)
            v[i] = min(v[i], math.sqrt(v[j] ** 2 + 2 * 10 * (16 + 0.004 * v[j] ** 2)))
    return v * 3.6


def modelled_lane(c: np.ndarray, side: int, at: list[float], off: float, away: float = 95) -> np.ndarray:
    """A pit lane beside the start straight where none is mapped: leaves the road, runs beside it, joins again."""
    n = len(c)
    i = np.arange(round(at[0] / STEP), round(at[1] / STEP))
    m = len(i)
    ramp = np.clip(np.minimum(np.arange(m), np.arange(m)[::-1]) * STEP / away, 0, 1)
    ramp = ramp * ramp * (3 - 2 * ramp)
    nrm = B.normals(c[:, :2], True)
    # along the straight, not along every wobble of the road
    return B.resample(gaussian_filter1d(c[i % n, :2] + nrm[i % n] * (side * off * ramp)[:, None], 5, axis=0, mode="nearest"), STEP, False)


def load(key: int):
    spec = json.loads(SPEC.read_text(encoding="utf-8"))[str(key)]
    geo = B.Geo(*spec["at"])
    return spec, geo, B.osm(geo, CACHE, str(spec.get("map", key)), spec.get("reach", 3200))


def shape(spec: dict, geo: B.Geo, elements: list[dict]):
    race, roads, tags = ways(geo, elements)
    main = [w for w, t in zip(race, tags) if not side_road(t)]
    net = Net(race, roads, spec.get("dear", 6))
    raw = route(Net(main, roads, spec.get("dear", 6)), spec["way"])
    c = round_off(raw, spec.get("tight", spec["wide"] / 2 + 4), spec.get("soft", 7))
    # where the map only lets the route change from one carriageway to the other at a junction, a race would swing over gently
    for x, y, wide in spec.get("ease", []):
        far = np.hypot(c[:, 0] - x, c[:, 1] - y)
        w = np.clip(2 - far / (1.6 * wide), 0, 1)[:, None]
        w = w * w * (3 - 2 * w)
        c = B.resample(c * (1 - w) + gaussian_filter1d(c, wide / STEP, axis=0, mode="wrap") * w, STEP, True)
    s0 = int(cKDTree(c).query(spec["line"])[1])
    return net, race, np.roll(c, -s0, 0), raw


def build(key: int) -> tuple[dict, dict]:
    spec, geo, elements = load(key)
    net, race, c, _ = shape(spec, geo, elements)
    n, L = len(c), len(c) * STEP
    print(f"{spec['name']} (key {key}): {L:.0f} m" + (f", {spec['length']} m in the books" if spec.get("length") else ""))
    z = B.terrain(geo, CACHE, c[:, 0], c[:, 1])
    z = gaussian_filter1d(z, spec.get("calm", 45) / STEP, mode="wrap")
    if spec.get("flat"):
        z = z * 0 + np.median(z)
    line = np.column_stack([c, z])
    if hasattr(B, "headroom"):
        line[:, 2] = B.headroom(line, line[:, 2])
    w = np.full(n, spec["wide"] / 2)
    info = {"width_source": "nominal", "middle_source": "map", "height_source": "terrain model"}
    if spec.get("gone"):
        info["from_old_layouts"] = spec["gone"]
    if spec.get("roadside"):
        info["roadside"] = dict(zip(("share", "rows", "fir"), spec["roadside"]))   # trees the game stands beside the road: modelled
    # pit lane
    p = spec["pit"]
    if "way" in p:
        lane = round_off(route(net, p["way"], False), 14, 6, False)
        for e, d in ((0, 1), (-1, -1)):                                # both ends on the road
            lane[e] = c[cKDTree(c).query(lane[e])[1]] if np.hypot(*(c - lane[e]).T).min() < 12 else lane[e]
        lane = B.resample(lane, STEP, False)
        info["pit_lane"] = "map"
    else:
        lane = modelled_lane(c, p["side"], p["at"], p.get("off", spec["wide"] / 2 + 11), p.get("ramp", 95))
        info["pit_lane"] = "modelled"
    tree = cKDTree(c)
    pz = line[tree.query(lane)[1], 2]
    pit = np.column_stack([lane, gaussian_filter1d(pz, 6, mode="nearest")])
    R, T = np.eye(2), np.zeros(2)
    for table, field in ((B.STREET, "walls"), (B.WIDTH, "wide")):
        if spec.get(field):
            table[spec["name"]] = spec[field]
    if spec.get("city"):
        B.CITY.add(spec["name"])
    if spec.get("clear"):                                                 # what was built on the road since
        road = cKDTree(c)
        def stands(el: dict) -> bool:
            g = el.get("geometry") or [p for m in el.get("members", []) for p in m.get("geometry") or []]
            if not el.get("tags", {}).get("building") or len(g) < 3:
                return False
            q = geo.enu([p["lat"] for p in g], [p["lon"] for p in g])
            return bool(road.query(B.resample(q, 3.0, False))[0].min() < spec["clear"] + spec["wide"] / 2)
        elements = [el for el in elements if not stands(el)]
    data = B.dress(spec["name"], str(key), geo, elements, line, pit, R, T, 0.0, 0.0, race, None, CACHE,
                   (line.copy(), w, w.copy(), info), True)
    # facts worked out from the shape
    fast = [round(float(v)) for v in speeds(line, spec["wide"])]
    facts = {"key": key, "name": spec["name"], "length": round(L), "gridS": spec.get("gridS", -10.0), "sectors": spec.get("sectors", [round(L / 3), round(L * 2 / 3)]),
             "drs": [], "fast": fast, "pitLength": round(len(lane) * STEP), "pitLimit": None, "box": None, "boxGap": 15.0,
             "laps": spec.get("laps") or math.ceil(305000 / L), "air": spec.get("air", 22), "track": spec.get("track", 34), "start": spec.get("start", 14.0),
             "modelled": True, **({"best": spec["best"]} if spec.get("best") else {})}
    return data, facts


def picture(key: int, out: Path, zoom: list[float] | None = None) -> None:
    from PIL import Image, ImageDraw

    spec, geo, elements = load(key)
    race, roads, tags = ways(geo, elements)
    pts = np.vstack(race) if race and not spec.get("roads") else np.vstack(roads + race)
    if zoom or spec.get("see"):
        x0, y0, x1, y1 = zoom or spec["see"]
    else:
        (x0, y0), (x1, y1) = pts.min(0) - 80, pts.max(0) + 80
    k = 1500 / max(x1 - x0, y1 - y0)
    if spec.get("way") and not zoom:                                         # the circuit fills the picture
        c = shape(spec, geo, elements)[2]
        (x0, y0), (x1, y1) = c.min(0) - 80, c.max(0) + 80
        k = 1300 / max(x1 - x0, y1 - y0)
    img = Image.new("RGB", (int((x1 - x0) * k), int((y1 - y0) * k)), "white")
    d = ImageDraw.Draw(img)
    q = lambda a: [(float((x - x0) * k), float((y1 - y) * k)) for x, y in a]  # noqa: E731
    g = 50 if x1 - x0 < 900 else 100 if 900 <= x1 - x0 < 1600 else 200 if x1 - x0 < 3500 else 500 if x1 - x0 < 7000 else 1000
    for v in range(int(min(x0, y0) // g) * g, int(max(x1, y1)) + g, g):
        d.line(q([(v, y0), (v, y1)]), fill="#dde6f0")
        d.line(q([(x0, v), (x1, v)]), fill="#dde6f0")
        d.text(q([(v, y1)])[0], str(v), fill="#3070b0")
        d.text((1, q([(x0, v)])[0][1]), str(v), fill="#3070b0")
    for w in roads:
        d.line(q(w), fill="#a8a8a8", width=2)
    if spec.get("roads"):
        said = set()
        for el in elements:
            t = el.get("tags", {})
            n = t.get("ref") or t.get("name")
            if el["type"] == "way" and t.get("highway") and n and len(el.get("geometry") or []) > 1:
                g = geo.enu([p["lat"] for p in el["geometry"]], [p["lon"] for p in el["geometry"]])
                m = g[len(g) // 2]
                cell = (n, round(m[0] / (x1 - x0) * 5), round(m[1] / (y1 - y0) * 5))
                if x0 < m[0] < x1 and y0 < m[1] < y1 and cell not in said and np.hypot(*np.ptp(g, axis=0)) > (x1 - x0) / 40:
                    said.add(cell)
                    d.text(q([m])[0], n.encode("ascii", "replace").decode()[:20], fill="#305030")
    for w, t in zip(race, tags):
        d.line(q(w), fill="#20a020" if side_road(t) else "#c02020", width=3)
        if len(w) > 2 or np.hypot(*(w[-1] - w[0])) > 60:
            d.text(q([w[len(w) // 2]])[0], (t.get("name") or t.get("sport") or "")[:22], fill="black")
    if spec.get("way") and not zoom:
        net, race, c, raw = shape(spec, geo, elements)
        d.line(q(np.vstack([c, c[:1]])), fill="#2040ff", width=2)
        for i in range(0, len(c), 250):
            d.text(q([c[i]])[0], f"{i * 2}", fill="#a000c0")
        d.ellipse([(x - 6, y - 6) if i == 0 else (x + 6, y + 6) for i in range(2) for x, y in q([c[0]])], outline="#a000c0", width=3)
        p = spec.get("pit") or {}
        lane = route(net, p["way"], False) if "way" in p else modelled_lane(c, p["side"], p["at"], p.get("off", spec["wide"] / 2 + 11), p.get("ramp", 95)) if p else None
        if lane is not None:
            d.line(q(lane), fill="#ff9000", width=2)
        img.info["len"] = len(c) * STEP
        print(key, spec["name"], len(c) * STEP, "m; books", spec.get("length"))
    img.save(out / f"map-{key}.png")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("keys", type=int, nargs="+")
    ap.add_argument("--map", type=Path, help="write pictures of the mapped roads to this folder instead")
    ap.add_argument("--zoom", type=float, nargs=4, help="west south east north, m")
    args = ap.parse_args()
    for key in args.keys:
        if args.map:
            picture(key, args.map, args.zoom)
            continue
        data, facts = build(key)
        path = B.OUT / f"{key}.json.gz"
        path.write_bytes(gzip.compress(json.dumps(data, separators=(",", ":")).encode(), 9, mtime=0))
        (B.REPO / "scripts" / "circuits" / f"{key}.json").write_text(json.dumps(facts), encoding="utf-8")
        print(f"  wrote {path.name} ({path.stat().st_size / 1024:.0f} KB): {len(data['buildings'])} buildings, {len(data['areas'])} areas, {len(data['lines'])} lines")


if __name__ == "__main__":
    main()
