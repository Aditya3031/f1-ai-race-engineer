"""
Structures built in Blender, put into a circuit; the road laid on the mapped one, and the surroundings with it.

    python scripts/parts.py 63 70 [--fit]      for circuits without a photograph (the others: photo_place.py)

Reads data/cache/photos/<key>/props.npz as blender/studio/export.py leaves it. --fit only writes place.json, which the
Blender side needs to turn places on the map into the circuit's own metres.
"""
import gzip, json, math, struct, sys
from pathlib import Path

import numpy as np
from scipy import ndimage as nd
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).parent))
from aerial import Place
from shapes import add

ROOT = Path(__file__).resolve().parents[1]
PUB = ROOT / "frontend/public/replay"


STREETS = {22, 152, 153, 1046, 1033, 1026, 144, 149, 61}          # public roads: several mapped lines side by side


def across(c): t = np.roll(c, -3, 0) - np.roll(c, 3, 0); t /= np.hypot(*t.T)[:, None]; return np.column_stack([-t[:, 1], t[:, 0]])
def smooth(v, k): return nd.gaussian_filter1d(v, k, mode="wrap")
def bridge(v, ok): i = np.flatnonzero(ok); n = len(v); return np.interp(np.arange(n), np.r_[i - n, i, i + n], np.tile(v[i], 3))


def one_road(C, NO, q):
    """Where the map has several lines side by side (forks, old chicanes, escape roads): the one sequence of offsets that changes least all the way round."""
    T = np.column_stack([NO[:, 1], -NO[:, 0]]); near = cKDTree(q[:, :2]).query_ball_point(C, 9.3); cand = []
    for i, k in enumerate(near):
        k = np.array(k, int); d = q[k, :2] - C[i]; k = k[(np.abs(d @ T[i]) < 1.1) & (np.abs(q[k, 2:] @ NO[i]) < 0.35)]; v = np.sort((q[k, :2] - C[i]) @ NO[i]); v = v[np.abs(v) < 9]; cand.append(v[np.r_[True, np.diff(v) > 0.5]] if len(v) else v)
    ok = np.array([len(v) > 0 for v in cand])
    if ok.mean() < 0.1: return np.zeros(len(C)), ok
    one = np.flatnonzero([len(v) == 1 for v in cand]); s0 = int(one[0]) if len(one) else int(np.flatnonzero(ok)[0]); N = len(C); val, cost, back = cand[s0], np.abs(cand[s0]) * 0.02, []
    for j in range(1, N + 1):
        i = (s0 + j) % N; v = cand[i]
        if not len(v): v = val; m = np.where(np.eye(len(val)) > 0, 0, 1e6)
        else: m = np.abs(v[:, None] - val[None]) + 0.02 * np.abs(v)[:, None]
        t = m + cost[None]; b = t.argmin(1); back.append((i, v, b)); cost, val = t[np.arange(len(v)), b], v
    k = int(cost.argmin()); lat = np.zeros(N)
    for i, v, b in back[::-1]: lat[i] = v[k]; k = b[k]
    return lat, ok


def on_map(C, pl, say):
    """The middle of the road where the map has it: the file's own was partly estimated from the racing line."""
    mapped = []
    for w in pl.ways:
        t = w.get("tags", {})
        if t.get("highway") == "raceway" and "pit" not in (t.get("name") or "").lower() and w.get("geometry"):
            q = pl.back([g["lat"] for g in w["geometry"]], [g["lon"] for g in w["geometry"]])
            for a, b in zip(q, q[1:]): n = max(2, int(np.hypot(*(b - a)))); mapped += [np.r_[a + (b - a) * u, (b - a) / max(1e-6, np.hypot(*(b - a)))] for u in np.linspace(0, 1, n)]
    if not mapped: return C
    q, NO = np.array(mapped), across(C); lat, ok = one_road(C, NO, q)
    if ok.mean() <= 0.6: return C
    say["map and file apart, m"] = [round(float(v), 1) for v in np.percentile(np.abs(lat[ok]), [50, 90, 100])]
    return C + NO * smooth(nd.median_filter(bridge(lat, ok), 9, mode="wrap"), 5)[:, None]


def inside(f, c, le, ri):
    """Share of the recorded racing line that lies on this road."""
    line = np.array(f["line_cm"], float).reshape(-1, 2) / 100; _, i = cKDTree(c).query(line); lat = ((line - c[i]) * across(c)[i]).sum(1)
    return round(float(((lat < le[i]) & (lat > -ri[i])).mean()), 3)


def lay(f, C, L, R, say):
    """Writes a corrected road into the file: equal steps along its middle, heights carried with it."""
    N = len(C); c = np.vstack([C, C[:1]]); s = np.r_[0, np.cumsum(np.hypot(*np.diff(c, axis=0).T))]; at = np.arange(N) * s[-1] / N; ring = lambda v: np.interp(at, s, np.r_[v, v[:1]])
    was = N * f["step_m"]; say["length"] = [round(was, 1), round(float(s[-1]), 1)]; C = np.column_stack([ring(C[:, 0]), ring(C[:, 1])]); L, R = ring(L), ring(R)
    f["z_cm"] = np.round(ring(np.array(f["z_cm"], float))).astype(int).tolist(); f["centre_cm"] = np.round(C * 100).astype(int).ravel().tolist(); f["left_cm"], f["right_cm"] = np.round(L * 100).astype(int).tolist(), np.round(R * 100).astype(int).tolist(); f["step_m"] = round(float(s[-1] / N), 4)
    if f.get("tunnels"): f["tunnels"] = [[round(float(v) * s[-1] / was) for v in t] for t in f["tunnels"]]
    return C, L, R, s[-1] / N


def road(key, f, pl, say):
    """Without a photograph: the road's middle from the map, its width as it was, if the cars recorded there agree better."""
    if key >= 1000 or key in STREETS: return
    C0 = np.array(f["centre_cm"], float).reshape(-1, 2) / 100; L0, R0 = np.array(f["left_cm"]) / 100, np.array(f["right_cm"]) / 100; C = on_map(C0, pl, say); half = (L0 + R0) / 2
    a, b = inside(f, C0, L0, R0), inside(f, C, half, half); say["recorded line on the road, before and now"] = [a, b]; say["width"] = round(float(np.median(L0 + R0)), 1)
    if C is C0 or b < 0.93: say["road"] = "kept as it was"; return
    # where the cars went over the edge the road is wider than assumed: at most 3 m, faded in over some 30 m
    line = np.array(f["line_cm"], float).reshape(-1, 2) / 100; NO = across(C); _, i = cKDTree(C).query(line); lat = ((line - C[i]) * NO[i]).sum(1); more = []
    for sign in (1, -1):
        need = np.zeros(len(C)); np.maximum.at(need, i, sign * lat + 0.9 - half[i]); more.append(smooth(nd.maximum_filter1d(need.clip(0, 3), 9, mode="wrap"), 4))
    (l, r_), say["widened by, m"] = more, round(float(np.max(more)), 1); C = C + NO * ((l - r_) / 2)[:, None]; half = half + (l + r_) / 2; say["recorded line on the road, before and now"].append(inside(f, C, half, half))
    lay(f, C, half, half, say); say["road"] = "from the map"; f["accuracy"]["road_source"] = "map"


def fit_of(pl):
    return {"turn_deg": round(math.degrees(math.atan2(pl.M[0, 1], pl.M[0, 0])), 4), "scale": round(math.hypot(*pl.M[0]), 6), "shift_m": pl.shift.round(3).tolist()}


def settle(f, pl, say):
    """Moves buildings, areas and lines from the fit the file was made with to the present one: the outlines themselves say how."""
    at = {}
    for w in pl.ways:
        if w.get("tags", {}).get("building") and w.get("geometry"):
            q = pl.back([g["lat"] for g in w["geometry"]], [g["lon"] for g in w["geometry"]]); at.setdefault(len(q), []).append(q)
    A, B = [], []; near = {n: cKDTree([q.mean(0) for q in qs]) for n, qs in at.items()}
    for b in f["buildings"]:
        p = np.array(b["p"], float).reshape(-1, 2) / 10
        for q in (at[len(p)][i] for i in sorted(near[len(p)].query_ball_point(p.mean(0), 14))) if len(p) in near else ():
            if np.hypot(*(q.mean(0) - p.mean(0))) < 14 and np.abs((q - q.mean(0)) - (p - p.mean(0))).max() < 0.6: A.append(p); B.append(q); break
    if len(A) < 6: say["surroundings"] = "left where they were"; return
    a, b = np.concatenate(A), np.concatenate(B); ok = np.ones(len(a), bool); d = b - a; ok = np.hypot(*(d - np.median(d, 0)).T) < 6
    for _ in range(8):          # a row of equal stands can be matched to its neighbour: those are left out
        am, bm = a[ok].mean(0), b[ok].mean(0); u, v = a[ok] - am, b[ok] - bm; x, y = (u * v).sum(), (u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]).sum(); M = np.array([[x, y], [-y, x]]) / (u ** 2).sum()
        rest = np.hypot(*((a - am) @ M + bm - b).T); ok = rest < max(0.8, 2.5 * float(np.median(rest)))
    go = lambda p: (p - am) @ M + bm; off = np.hypot(*(a - b).T)[ok]; say["mapped surroundings moved by, m"] = [round(float(q), 1) for q in np.percentile(off, [50, 95])]
    if ok.mean() < 0.6 or np.percentile(rest[ok], 95) > 1: say["surroundings"] = f"left where they were ({ok.mean():.2f}, {np.percentile(rest[ok], 95):.1f})"; return
    for k in ("buildings", "areas", "lines"):
        for t in f[k]: t["p"] = np.round(go(np.array(t["p"], float).reshape(-1, 2) / 10) * 10).astype(int).ravel().tolist()


def structures(key, f, src, own, say):
    """The landmarks: faces with their materials, each group at the height of its own ground."""
    from shapely import contains_xy
    from shapely.geometry import Polygon

    tidy = lambda: [b.pop("new", 0) for b in f["buildings"]]
    if not (src / "props.npz").exists(): tidy(); return
    z = np.load(src / "props.npz"); looks, names, groups, body = json.loads(str(z["looks"])), json.loads(str(z["names"])), [], b""; on = json.loads(str(z["on"])) if "on" in z else {}
    if not names: tidy(); return
    C = np.array(f["centre_cm"], float).reshape(-1, 2) / 100; L, R = np.array(f["left_cm"]) / 100, np.array(f["right_cm"]) / 100; T = np.roll(C, -3, 0) - np.roll(C, 3, 0); T /= np.hypot(*T.T)[:, None]; NO = np.column_stack([-T[:, 1], T[:, 0]]); kd = cKDTree(C)
    for g in names:
        p, n, m = z[g + "_p"].astype(float), z[g + "_n"], z[g + "_m"]; d, i = kd.query(p[:, :2]); lat = ((p[:, :2] - C[i]) * NO[i]).sum(1)
        bad = (np.abs(lat) < np.where(lat > 0, L[i], R[i]) + 0.5) & (p[:, 2] < 5) & (d < 30) & (not g.startswith("over"))
        if bad.any(): print("  IN THE WAY:", g, sorted({int(k * f["step_m"]) for k in i[bad]})[:12])
        groups.append({"n": g, "verts": len(p), "faces": len(n), **({"on": [round(v, 1) for v in on[g][:2]]} if g in on else {})}); body += np.round(p, 2).astype("<f4").tobytes() + n.astype(np.uint8).tobytes() + m.astype(np.uint8).tobytes() + b"\0" * (-2 * len(n) % 4)
    head = json.dumps({"base": 0, "mats": list(looks), "looks": looks, "groups": groups, "people": []}).encode(); head += b" " * (-len(head) % 4)
    (PUB / "places").mkdir(exist_ok=True); (PUB / f"places/{key}.bin.gz").write_bytes(gzip.compress(struct.pack("<I", len(head)) + head + body, 9, mtime=0)); own["parts"] = 1; say["structures"] = {g["n"]: g["faces"] for g in groups}
    gone = json.loads(str(z["gone"])); P = np.concatenate([z[g + "_p"][:, :2] for g in names])          # a composite building where a landmark now stands was that landmark
    f["buildings"] = [b for b in f["buildings"] if not b.get("new") or contains_xy(Polygon(np.array(b["p"], float).reshape(-1, 2) / 10).buffer(2), P[:, 0], P[:, 1]).sum() < 30]; tidy()
    out = [b for b in f["buildings"] if any(math.hypot(*(np.array(b["p"], float).reshape(-1, 2).mean(0) / 10 - (x, y))) < r for x, y, r in gone)]
    (src / "gone.json").write_text(json.dumps(out)); f["buildings"] = [b for b in f["buildings"] if b not in out]          # kept: the next build stands on their outlines


if __name__ == "__main__":
    for key in map(int, (a for a in sys.argv[1:] if a[0] != "-")):
        src, made = ROOT / f"data/cache/photos/{key}", PUB / f"circuits/{key}.json.gz"; src.mkdir(parents=True, exist_ok=True); base = src / "base.json.gz"; raw = made.read_bytes()
        if "road_source" in (q := json.loads(gzip.decompress(raw)))["accuracy"] or "own" in q: raw = base.read_bytes()          # been here before
        else: base.write_bytes(raw)
        f, pl, own, say = json.loads(gzip.decompress(raw)), Place(str(key), base), {}, {}
        (src / "place.json").write_text(json.dumps(fit_of(pl)))
        if "--fit" in sys.argv: print(key, f["name"], fit_of(pl), None if pl.off is None else round(float(np.median(pl.off)), 1)); continue
        settle(f, pl, say); f["accuracy"]["road_source"] = "recorded"; road(key, f, pl, say); add(key, f, pl, say); structures(key, f, src, own, say)
        if own: f["own"] = own
        made.write_bytes(gzip.compress(json.dumps(f, separators=(",", ":"), ensure_ascii=False).encode(), 9, mtime=0)); print(key, f["name"], json.dumps(say, ensure_ascii=False), flush=True)
