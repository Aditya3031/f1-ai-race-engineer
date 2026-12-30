"""
Gives a circuit its own surroundings, measured on an aerial photograph and built in Blender, instead of the generic ones.

    python scripts/own_place.py 151 <folder with the measurements>

The folder is what the Blender scene is built from: miami.json (map, height), measured.json (road edges, paint),
walls.npy (wall offsets), trees.json (crowns seen from above), ground.png/json (photograph turned to the circuit's own axes),
props.npz and flat.json (meshes and flat shapes written out of Blender).

Writes  frontend/public/replay/circuits/<key>.json.gz   road edges, walls, stands, trees, what is grass and what is paved
        frontend/public/replay/places/<key>.bin.gz      structures: outlines, finishes, people
        frontend/public/replay/places/<key>_ground.webp the photograph as ground colour
        frontend/public/replay/places/<key>_paint.webp  painted areas as distance fields: red aqua, green dark strips, blue white letters
Run it again after build_circuit.py has rebuilt the circuit file.
"""
import gzip, json, math, random, struct, sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent.parent
key, src = int(sys.argv[1]), Path(sys.argv[2])
pub = ROOT / "frontend/public/replay"
load = lambda n: json.loads((src / n).read_text(encoding="utf-8"))
# the file as build_circuit.py made it is kept beside the measurements, so this can be run again
made, base = pub / f"circuits/{key}.json.gz", src / f"base_{key}.json.gz"
f = json.loads(gzip.decompress(made.read_bytes()))
if "own" in f: f = json.loads(gzip.decompress(base.read_bytes()))
else: base.write_bytes(made.read_bytes())
J, M, G, flat = load("miami.json"), load("measured.json"), load("ground.json"), load("flat.json")
C, Z, N, STEP = np.array(J["c"]), np.array(J["z"]), len(J["c"]), J["step"]
assert len(f["centre_cm"]) == 2 * N, "the measurements belong to another version of this circuit"
W = np.load(src / "walls.npy")
if key == 151:                                          # the motorway ramp beside the back straight is itself the wall there
    q = np.arange(int(3660 / STEP), int(3856 / STEP)); W[0][q] = np.minimum(W[0][q], 8.9)


def smooth(a, k):
    w = np.exp(-0.5 * (np.arange(-3 * k, 3 * k + 1) / k) ** 2); w /= w.sum()
    return np.convolve(np.r_[a[-3 * k:], a, a[:3 * k]], w, "valid")


def med(a, k): return np.array([np.median(a[np.arange(i - k, i + k + 1) % len(a)]) for i in range(len(a))])


# --- road edges: where a tree or a bridge hides the line, what the neighbours say
LE = smooth(np.clip(med(np.array(M["le"]), 9), 5.2, 9.5), 4); RI = -smooth(np.clip(med(np.array(M["ri"]), 9), -9.5, -5.2), 4)
f["left_cm"], f["right_cm"] = np.round(LE * 100).astype(int).tolist(), np.round(RI * 100).astype(int).tolist()
T = np.roll(C, -3, 0) - np.roll(C, 3, 0); T /= np.hypot(*T.T)[:, None]; NO = np.column_stack([-T[:, 1], T[:, 0]])
dist = lambda x, y: np.hypot(C[:, 0] - x, C[:, 1] - y).min()
dm = lambda p: np.round(np.asarray(p, float) * 10).astype(int).ravel().tolist()

# --- walls
def lines(off, keep):
    out, run = [], []
    for i in range(N + 1):
        k = i % N
        if keep[k]: run.append(C[k] + NO[k] * off[k])
        elif run: out.append(run); run = []
    if run: out.append(run)
    if len(out) > 1 and keep[0] and keep[-1]: out[0] = out.pop() + out[0][1:]
    return [r[::2] + ([r[-1]] if len(r) % 2 == 0 else []) for r in out if len(r) > 3]


lane = [l for l in f["lines"] if l["k"] == "barrier" and len(l["p"]) < 60][:1]     # beyond the pit exit road, from the first build
f["lines"] = [l for l in f["lines"] if l["k"] != "barrier"] + lane
for off, keep in ((W[0], np.ones(N, bool)), (W[1], W[2] < 0.5)):
    f["lines"] += [{"k": "barrier", "p": dm(r)} for r in lines(off, keep)]

# --- stands: straight pieces that follow the wall. Which corners have one is known, exact footprints are not.
STANDS = [("Start and finish", 5210, 5576, 1, 26, 5), ("Turn 1", 372, 448, 1, 24, 5), ("Turn 3", 560, 640, 1, 16, 5), ("Turn 5", 1210, 1300, -1, 16, 5), ("Marina", 1440, 1560, -1, 22, 4),
          ("Turn 11", 3030, 3085, -1, 18, 5), ("Turn 12", 3180, 3262, 1, 16, 5), ("Turn 16", 3560, 3690, -1, 14, 5), ("Turn 17", 4640, 4790, 1, 22, 6), ("Turn 18", 4950, 5040, -1, 24, 5)]
stands = []
for name, s0, s1, side, rows, off in STANDS:
    i, end, deep = int(s0 / STEP), int(s1 / STEP), rows * 0.85
    edge = lambda k, d: C[k % N] + NO[k % N] * side * (abs(W[0 if side > 0 else 1][k % N]) + off + d)
    while i < end - 4:
        j = i + 4
        while j < end and (j - i) * STEP < 42 and T[j % N] @ T[i % N] > math.cos(math.radians(11)): j += 1
        a, b = edge(i, 0), edge(j, 0); u = (b - a) / np.hypot(*(b - a)); n = NO[(i + j) // 2 % N] * side; n = n - u * (n @ u); n /= np.hypot(*n)
        # the front never cuts the corner into the wall
        push = max(0, max((edge(k, 0) - a) @ n for k in range(i, j + 1)))
        sa, sb = NO[i % N] * side, NO[j % N] * side; a, b = a + n * push + u * 0.06, b + n * push - u * 0.06
        # neighbours share a mitred edge, so no slit opens between them on a bend
        r = [a, b, b + sb * deep / (sb @ n), a + sa * deep / (sa @ n)]
        if min(dist(*q) for q in (r[2], r[3], (r[2] + r[3]) / 2)) > abs(W[0 if side > 0 else 1][(i + j) // 2 % N]) + deep - 8 and np.hypot(*(b - a)) > 7:
            stands.append({"k": "grandstand", "h": None, "n": name, "p": dm(r + [r[0]])})
        i = j


def inside(p, x, y):
    r = False
    for (a, b), (c, d) in zip(p, np.roll(p, -1, 0)):
        if (b > y) != (d > y) and x < (c - a) * (y - b) / (d - b) + a: r = not r
    return r


def corridor(x, y, more=0.0):
    i = int(np.hypot(C[:, 0] - x, C[:, 1] - y).argmin()); q = (np.array([x, y]) - C[i]) @ NO[i]
    return abs(q) < abs(W[0 if q > 0 else 1][i]) + more


SOLID = [(160, -185, 175), (-370, -300, 62), (1056, -158, 36)]   # stadium, marina, beach club: they come from Blender
mid = [np.array(s["p"]).reshape(-1, 2)[:4].mean(0) / 10 for s in stands]
def taken(b):
    p = np.array(b["p"]).reshape(-1, 2) / 10; c = p.mean(0)
    if b["k"] == "pit": return False
    # the stadium is one outline among others on its own land
    if any(math.hypot(c[0] - x, c[1] - y) < r for x, y, r in SOLID) and not (c[1] > -30 and c[0] > 90): return True
    return any(corridor(*q, 1) for q in p) or any(math.hypot(*(c - m)) < 14 for m in mid)


gone = [b for b in f["buildings"] if taken(b)]
f["buildings"] = [b for b in f["buildings"] if b["k"] != "grandstand" and not taken(b)] + stands
print(len(stands), "pieces of grandstand,", len(gone), "outlines replaced:", [b.get("n") for b in gone if b.get("n")])

# --- trees: crowns seen on the photograph, and the palms along the campus roads
random.seed(7); out = []
camp = lambda x, y: -300 < x < 1090 and -560 < y < 75
def tree(x, y, palm):
    if corridor(x, y, 2.5) or dist(x, y) < 11 or any(math.hypot(*(m - (x, y))) < 24 for m in mid): return
    out.extend([round(x * 10), round(y * 10), round((random.choice((8, 10.5, 6.5, 9.2)) if palm else random.choice((9, 7, 11, 6))) * random.uniform(0.88, 1.15) * 10), 1 if palm else 0])
for x, y, share in load("trees.json"): tree(x, y, (camp(x, y) and share < 0.8) or random.random() < 0.12)
for s0, s1, side, step in ((860, 1090, -1, 11), (1720, 2160, -1, 11), (1720, 2040, 1, 14), (2380, 2900, -1, 13), (3640, 4560, 1, 12), (4560, 4760, -1, 14), (610, 760, 1, 12)):
    for s in np.arange(s0, s1, step):
        i = int(s / STEP) % N; w = abs(W[0 if side > 0 else 1][i]); p = C[i] + NO[i] * side * (w + 4)
        if dist(*p) > w + 2.5: tree(*p, True)
f["trees"] = out; print(len(out) // 4, "trees")

# --- height: the survey has trees, roofs and bridges in it as hills up to 22 m high, where the photograph shows level canal banks
t = f["terrain"]; z = np.array(t["z_dm"], float).reshape(t["n"], -1); low = nd.grey_opening(z, 13); z = nd.gaussian_filter(np.clip(np.minimum(z, low + 8), -15, None), 1)
print("land from", z.min() / 10, "to", (z.max() / 10).round(1), "m"); t["z_dm"] = np.round(z).astype(int).ravel().tolist()

# --- the photograph: what is grass, what is paved, and the colour of the ground
x0, y0, x1, y1 = G["box"]; print("photograph"); img = Image.open(src / "ground.png").convert("RGB"); w4 = 4096; h4 = round(w4 * (y1 - y0) / (x1 - x0)); img = img.resize((w4, h4), Image.LANCZOS); a = np.asarray(img, float) / 255
lin = np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
s = np.stack([nd.gaussian_filter(lin[..., k], 1.6) for k in range(3)], -1); top = s.max(-1) + 1e-4
green = ((s[..., 0] + s[..., 1]) / 2 - s[..., 2]) / top; lawn = nd.median_filter((green > 0.19) & (s[..., 1] > s[..., 2] * 1.12), 7)
lum = lin.mean(-1); grey = np.abs(lin.max(-1) - lin.min(-1)) < 0.12 * lin.max(-1); pv, gr = np.median(lum[grey & (lum > 0.12)]), np.median(lum[lawn])
g = math.log(0.135 / 0.052) / math.log(pv / gr); k = 0.135 / pv ** g; print("paved", pv.round(3), "grass", gr.round(3), "curve", round(g, 2))
# tones as strong as the game's own ground, colours kept
col = lin / lum[..., None].clip(1e-3) * (k * lum.clip(1e-3) ** np.clip(g, 1, 1.9))[..., None]; m = col.mean(-1, keepdims=True); col = (m + (col - m) * np.where(lawn, 1.35, 0.9)[..., None]).clip(0, 0.5) * 2
Image.fromarray((np.where(col <= 0.0031308, col * 12.92, 1.055 * col ** (1 / 2.4) - 0.055) * 255).round().clip(0, 255).astype(np.uint8)).save(pub / f"places/{key}_ground.webp", quality=78, method=4)

from skimage import measure
px = (x1 - x0) / w4; pad = np.pad(lawn.astype(float), 1); found = []
for c in measure.find_contours(pad, 0.5):
    p = measure.approximate_polygon(c, 1.0) - 1; q = np.column_stack([x0 + (p[:, 1] + 0.5) * px, y1 - (p[:, 0] + 0.5) * px]); u, v = q[:-1], q[1:]; A = ((u[:, 0] * v[:, 1] - v[:, 0] * u[:, 1]).sum()) / 2
    if abs(A) < 45 or len(q) < 4: continue
    found.append((abs(A), A, q))
sign = np.sign(max(found, key=lambda t: t[0])[1]); found.sort(key=lambda t: -t[0])
# which way round an outline runs says whether it encloses grass or a hole in it
probe = next(t for t in found if t[0] > 200); r = probe[2]; c0 = r[0] + (r[1] - r[0]) / 2; n0 = np.array([-(r[1] - r[0])[1], (r[1] - r[0])[0]]); n0 = n0 / np.hypot(*n0) * 1.2 * np.sign(probe[1]); q = c0 + n0
isl = lawn[int((y1 - q[1]) / px), int((q[0] - x0) / px)]; way = np.sign(probe[1]) if isl else -np.sign(probe[1])
f["areas"] = [t for t in f["areas"] if t["k"] not in ("lawn", "tarmac")] + [{"k": "tarmac", "p": dm([(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)])}] + [{"k": "lawn" if np.sign(A) == way else "tarmac", "p": dm(q)} for _, A, q in found]
print(len(found), "outlines of grass")

# --- paint as distance fields: sharp edges from a small picture
P = [t for k in ("aqua", "dark", "white", "water") for t in flat[k]]; q = np.array([v for t in P for v in t]); lo, hi = q.min(0) - 12, q.max(0) + 12; r = 0.4; w, h = (np.ceil((hi - lo) / r / 4) * 4).astype(int); O = 4
def field(tris, reach, soft=0):
    big = Image.new("L", (w * O, h * O)); d = ImageDraw.Draw(big)
    for t in tris: d.polygon([((x - lo[0]) / r * O, (hi[1] - y) / r * O) for x, y in t], fill=255, outline=255)
    b = np.asarray(big) > 127
    if soft: b = nd.gaussian_filter(b.astype(np.float32), soft * O / r) > 0.5
    s = (nd.distance_transform_edt(b) - nd.distance_transform_edt(~b)) * r / O
    return np.clip(0.5 + s[O // 2::O, O // 2::O] / (2 * reach), 0, 1)
hi[1] = lo[1] + h * r; aq, dk, wh, wa = field(flat["aqua"], 1.6), field(flat["dark"], 1.6), field(flat["white"], 1.6), field(flat["water"], 1.6)
dk = np.where(wa > 0, np.maximum(wa, 0), dk); aq = np.where(wa > 0, wa, aq)      # both at once is the printed water of the marina
Image.fromarray((np.stack([aq, dk, wh], -1) * 255).round().astype(np.uint8)).save(pub / f"places/{key}_paint.webp", lossless=True, method=4)

f["own"] = {"ground": [round(v, 2) for v in (x0, y0, x1, y1)], "paint": [round(float(v), 2) for v in (lo[0], lo[1], lo[0] + w * r, hi[1])]}
f["accuracy"]["width_source"] = "satellite"
c = "Aerial photograph: USGS National Agriculture Imagery Program (public domain)"
f["credits"] = [t for t in f["credits"] if t != c] + [c]
(pub / f"circuits/{key}.json.gz").write_bytes(gzip.compress(json.dumps(f, separators=(",", ":"), ensure_ascii=False).encode(), 9, mtime=0))

# --- structures
z = dict(np.load(src / "props.npz")); groups, body = [], b""
base = float(np.median(Z)); kd = cKDTree(C)
if key == 151:
    z["bridges_p"], z["bridges_n"], z["bridges_m"] = z["bridges_p"][192:], z["bridges_n"][48:], z["bridges_m"][48:]      # the game has a start gantry of its own
    # the lap passes under two ramps: open spans there, 5.2 m of headroom, the ramps climbing to it at 5 %
    p = z["motorway_p"].astype(float); decks = len(p) - 4 * 396; foot = p[:, 2] < base - 0.2; top = {}
    xy = [tuple(v) for v in np.round(p[:, :2], 2)]
    for v, h in zip(xy[:decks], p[:decks, 2]): top[v] = max(top.get(v, -9), h)
    d, i = kd.query(p[:, :2]); span = np.zeros(len(p), bool)
    for s0, s1 in ((3425, 3475), (3540, 3618)): span |= (i * STEP > s0) & (i * STEP < s1) & (d < 21)
    for k in np.flatnonzero(span & foot & (np.arange(len(p)) < decks)): p[k, 2] = top[xy[k]] - 2.25; foot[k] = False
    lift = np.zeros(len(p))
    for s0, need in ((3450, 2.3), (3570, 0.7)): lift = np.maximum(lift, need - 0.05 * np.maximum(0, np.hypot(*(p[:, :2] - C[int(s0 / STEP)]).T) - 14))
    p[:, 2] += np.where(foot, 0, lift); z["motorway_p"] = p.astype(np.float32)

    # the yacht club's stern, set by eye, stays behind the wall of Turn 8
    p = z["marina_p"].astype(float); _, i = kd.query(p[:, :2]); lat = ((p[:, :2] - C[i]) * NO[i]).sum(1); wall = np.where(lat > 0, W[0][i], -W[1][i]) + 0.8
    p[:, :2] += NO[i] * (np.sign(lat) * np.maximum(0, wall - np.abs(lat)))[:, None]; z["marina_p"] = p.astype(np.float32)


def in_the_way(p, n):
    """Metres of the lap where a structure stands between the walls lower than 5 m over the road."""
    e = np.r_[0, np.cumsum(n)]; Q = np.array([p[a:b] if b - a == 4 else np.vstack([p[a:b], p[a:a + 1]]) for a, b in zip(e, e[1:])]).astype(float); u = np.linspace(0, 1, 9)
    q = np.vstack([(Q[:, 0] * (1 - a) + Q[:, 1] * a) * (1 - b) + (Q[:, 3] * (1 - a) + Q[:, 2] * a) * b for a in u for b in u])
    _, i = kd.query(q[:, :2]); lat = ((q[:, :2] - C[i]) * NO[i]).sum(1); h = q[:, 2] - Z[i]
    bad = (np.abs(lat) < np.where(lat > 0, W[0][i], -W[1][i]) - 0.1) & (h < 5) & (h > -0.2)
    return {int(k * STEP): (round(float(np.abs(lat[bad & (i == k)]).min()), 1), round(float(h[bad & (i == k)].min()), 1)) for k in np.unique(i[bad])}


for g in ("stadium", "marina", "beach", "bridges", "motorway"):
    p, n, mt = z[g + "_p"], z[g + "_n"], z[g + "_m"]; print(g, "in the way at", in_the_way(p, n) or "no place"); groups.append({"n": g, "verts": len(p), "faces": len(n)})
    body += np.round(p, 2).astype("<f4").tobytes() + n.tobytes() + mt.tobytes() + b"\0" * (-2 * len(n) % 4)
head = json.dumps({"base": round(float(np.median(Z)), 3), "mats": [str(m) for m in z["mats"]], "groups": groups, "people": [round(v, 1) for p in flat["people"] for v in p]}).encode(); head += b" " * (-len(head) % 4)
(pub / f"places/{key}.bin.gz").write_bytes(gzip.compress(struct.pack("<I", len(head)) + head + body, 9, mtime=0))
