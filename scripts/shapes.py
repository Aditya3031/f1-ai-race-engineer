"""
Lakes, rivers, woods and buildings the map stores as composite shapes (multipolygons), which the ordinary extract of
build_circuit.py has by name only.

    python scripts/shapes.py [63 61 ...]          downloads them (OpenStreetMap, ODbL) to data/cache/circuits/shapes-<key>.json

add() puts them into a circuit; parts.py and photo_place.py call it.
"""
import gzip, json, math, sys, time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "data/cache/circuits"
REACH = 3000          # m from the middle of the circuit


def fetch(key):
    import requests

    out = CACHE / f"shapes-{key}.json"
    if out.exists(): return key, "had"
    f = json.loads(gzip.decompress((ROOT / f"frontend/public/replay/circuits/{key}.json.gz").read_bytes())); la, lo = REACH / 111200, REACH / (111320 * math.cos(math.radians(f["lat"]))); b = f"({f['lat'] - la:.5f},{f['lon'] - lo:.5f},{f['lat'] + la:.5f},{f['lon'] + lo:.5f})"
    q = f'[out:json][timeout:90][maxsize:300000000];(relation["natural"~"^(water|wood)$"]{b};relation["landuse"~"^(forest|basin|reservoir)$"]{b};relation["waterway"="riverbank"]{b};relation["building"]["building"!~"^(house|residential|terrace)$"]{b};);out geom;'
    for n in range(5):
        for u in ("https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"):
            try:
                r = requests.post(u, data={"data": q}, timeout=100, headers={"User-Agent": "circuit-map-builder/1.0"})
                if r.ok and "remark" not in r.json(): out.write_text(r.text, encoding="utf8"); return key, len(r.json()["elements"])
            except Exception: pass
            time.sleep(4 + 6 * n)
    return key, "failed"


def simple(p):
    """The game's outlines have no holes: a shape with islands is cut into pieces without."""
    from shapely.geometry import box

    if p.is_empty: return []
    if p.geom_type != "Polygon": return [q for g in getattr(p, "geoms", []) for q in simple(g)]
    if not p.interiors: return [p]
    x0, y0, x1, y1 = p.bounds; c = max(p.interiors, key=lambda r: r.envelope.area).centroid
    return simple(p.intersection(box(x0 - 1, y0 - 1, c.x, y1 + 1))) + simple(p.intersection(box(c.x, y0 - 1, x1 + 1, y1 + 1)))


class Land:
    """Heights of a circuit's terrain grid."""

    def __init__(self, f):
        t = f["terrain"]; self.f, self.n, self.h, self.c = f, t["n"], t["size_m"] / 2, np.array(t["centre_m"], float); self.z = np.array(t["z_dm"], float).reshape(self.n, self.n) / 10

    def at(self, p):
        from scipy.ndimage import map_coordinates

        q = (np.asarray(p, float).reshape(-1, 2) - self.c + self.h) / (2 * self.h) * (self.n - 1); return map_coordinates(self.z, [q[:, 1], q[:, 0]], order=1, mode="nearest")

    def sink(self, shape, level):
        """The bed of a lake or of the sea lies below its surface."""
        import shapely

        a = np.linspace(-self.h, self.h, self.n); gx, gy = np.meshgrid(a + self.c[0], a + self.c[1]); m = shapely.contains_xy(shape, gx, gy); self.z[m] = np.minimum(self.z[m], level); self.f["terrain"]["z_dm"] = np.round(self.z * 10).astype(int).ravel().tolist()


# Towns whose terrain model still shows the houses as hills: anything narrower than a block is taken off it, away from the road.
TOWNS = {61: 330, 144: 200, 1036: 260, 1033: 260, 10: 200, 23: 200}


def flatten(key, f, C, say):
    from scipy.ndimage import gaussian_filter, grey_opening
    from scipy.spatial import cKDTree

    if key not in TOWNS: return
    land = Land(f); cell = 2 * land.h / (land.n - 1); k = max(3, int(TOWNS[key] / cell) | 1); low = np.minimum(gaussian_filter(grey_opening(land.z, k), 1.5), land.z); a = np.linspace(-land.h, land.h, land.n); gx, gy = np.meshgrid(a + land.c[0], a + land.c[1])
    d = cKDTree(C).query(np.column_stack([gx.ravel(), gy.ravel()]))[0].reshape(gx.shape); w = np.clip((d - 45) / 90, 0, 1); z = land.z * (1 - w) + low * w; say["taken off the town's ground, m"] = [round(float(v), 1) for v in np.percentile(land.z - z, [50, 90, 100])]; f["terrain"]["z_dm"] = np.round(z * 10).astype(int).ravel().tolist()


def beds(f):
    """Waters the ordinary extract had: one level each, their bed below it, so no land shows through."""
    from shapely.geometry import Polygon
    from shapely.ops import unary_union

    land = Land(f); n = 0
    for a in f["areas"]:
        if a["k"] != "water" or "z" in a or len(a["p"]) < 8: continue
        p = Polygon(np.array(a["p"], float).reshape(-1, 2) / 10).buffer(0)
        if p.area < 300 or p.is_empty: continue
        level = float(np.percentile(land.at(np.array(a["p"], float).reshape(-1, 2) / 10), 25)); a["z"] = round(level - 0.3, 1); land.sink(p.buffer(6), level - 3); n += 1
    return n


def add(key, f, pl, say):
    from shapely.geometry import LineString, Polygon, box
    from shapely.ops import polygonize, unary_union

    src = CACHE / f"shapes-{key}.json"
    if not src.exists(): say["composite shapes"] = "not fetched"; beds(f); return
    C = np.array(f["centre_cm"], float).reshape(-1, 2) / 100; wide = float(np.max(np.array(f["left_cm"]) + np.array(f["right_cm"]))) / 100; flatten(key, f, C, say); lap = LineString(np.vstack([C, C[:1]])); road = lap.buffer(wide / 2 + 4)
    if f.get("pit_cm"): road = road.union(LineString(np.array(f["pit_cm"], float).reshape(-1, 2) / 100).buffer(9))
    lo, hi = C.min(0) - 1700, C.max(0) + 1700; frame = box(*lo, *hi); land = Land(f); outline = lambda p: np.array(p.exterior.coords); dm = lambda p: np.round(outline(p) * 10).astype(int).ravel().tolist()
    had = {k: unary_union([Polygon(np.array(a["p"], float).reshape(-1, 2) / 10).buffer(0) for a in f["areas"] if a["k"] in ks and len(a["p"]) >= 8]) for k, ks in (("water", ("water", "sea")), ("wood", ("wood",)))}; count = {"water": 0, "wood": 0, "building": 0}; ha = {"water": 0.0, "wood": 0.0}
    for e in json.loads(src.read_text(encoding="utf8"))["elements"]:
        t = e.get("tags", {}); kind = "building" if t.get("building") else "wood" if t.get("natural") == "wood" or t.get("landuse") == "forest" else "water"; parts = {"outer": [], "inner": []}
        for m in e.get("members", []):
            g = m.get("geometry")
            if g and len(g) > 1: q = pl.back([p["lat"] for p in g], [p["lon"] for p in g]); parts["inner" if m.get("role") == "inner" else "outer"].append(LineString(np.round(q, 2)))
        if not parts["outer"]: continue
        shape = unary_union(list(polygonize(unary_union(parts["outer"])))).buffer(0)
        if parts["inner"]: shape = shape.difference(unary_union(list(polygonize(unary_union(parts["inner"])))).buffer(0))
        shape = shape.intersection(frame)
        if shape.is_empty: continue
        if kind == "building":
            for p in getattr(shape, "geoms", [shape]):
                if p.geom_type != "Polygon" or p.area < 60 or p.distance(lap) > 900 or p.intersects(road): continue
                try: h = float(str(t.get("height", "")).split()[0])
                except (ValueError, IndexError): h = float(t["building:levels"].split(";")[0]) * 3.3 if t.get("building:levels", "x").split(";")[0].replace(".", "").isdigit() else 0
                p = p.simplify(0.4); f["buildings"].append({"k": "building", "p": dm(p), "new": 1, **({"h": round(h, 1)} if h else {})}); count["building"] += 1
            continue
        if shape.intersection(had[kind]).area > 0.6 * shape.area: continue
        shape = shape.difference(had[kind].buffer(0.5)).difference(road if kind == "water" else lap.buffer(wide / 2 + 9)).simplify(1.5).buffer(0); pieces = [p for p in simple(shape) if p.area > 200 and not p.buffer(-1.5).is_empty]
        if not pieces: continue
        if kind == "water":          # one level for the whole of it, wherever it was cut; the game takes a quarter of the way up the shore of each piece
            level = float(np.percentile(land.at(np.concatenate([outline(p) for p in pieces])), 20)); land.sink(shape.buffer(8), level - 3)
        f["areas"] += [{"k": kind, "p": dm(p), **({"z": round(level - 0.3, 1)} if kind == "water" else {})} for p in pieces]; count[kind] += len(pieces); ha[kind] += sum(p.area for p in pieces) / 1e4
    # the sea's height: where no quay by the road told it, the shore's own ground does (the terrain model is off by metres in towns)
    if key in (61, 144):
        shore = np.concatenate([np.array(a["p"], float).reshape(-1, 2) / 10 for a in f["areas"] if a["k"] == "sea"]); shore = shore[(np.abs(shore - land.c) < land.h * 0.98).all(1)]; sea = unary_union([Polygon(np.array(a["p"], float).reshape(-1, 2) / 10).buffer(0) for a in f["areas"] if a["k"] == "sea"])
        if len(shore) > 20: f["sea_m"] = round(float(np.percentile(land.at(shore), 30)), 2); land.sink(sea.buffer(-6), f["sea_m"] - 2); say["sea level"] = f["sea_m"]
    beds(f); say["from composite shapes"] = {**count, "water ha": round(ha["water"], 1), "wood ha": round(ha["wood"], 1)}


if __name__ == "__main__":
    from concurrent.futures import ThreadPoolExecutor

    if "--beds" in sys.argv:
        for key in map(int, (a for a in sys.argv[1:] if a[0] != "-")):
            p = ROOT / f"frontend/public/replay/circuits/{key}.json.gz"; f = json.loads(gzip.decompress(p.read_bytes())); n = beds(f)
            if n: p.write_bytes(gzip.compress(json.dumps(f, separators=(",", ":"), ensure_ascii=False).encode(), 9, mtime=0)); print(key, n, "waters", flush=True)
        sys.exit()
    keys = [int(a) for a in sys.argv[1:]] or sorted(int(p.name.split(".")[0]) for p in (ROOT / "frontend/public/replay/circuits").glob("*.json.gz"))
    with ThreadPoolExecutor(2) as p:
        for r in p.map(fetch, keys): print(*r, flush=True)
