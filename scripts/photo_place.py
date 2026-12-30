"""
Gives a circuit the surroundings an official aerial photograph shows, instead of the generic ones.

    python scripts/photo_place.py 15 [--look out.jpg]

Needs data/cache/photos/<key> from photos.py. What is read from the photograph:
    road edges      the painted lines, where they can be followed; elsewhere the width stays what it was
    paved or not    against the colour of the racing surface itself, whose place is known
    paint           the two strongest colours beside the road, as sharp outlines
    trees           crowns, one by one
    colours         ground and roofs
Structures built in Blender are added when data/cache/photos/<key>/props.npz is there (see blender/studio).

Writes the same files as own_place.py. The circuit file as it was before is kept beside the photograph, so this can be
run again; run it again after build_circuit.py has rebuilt the circuit.
"""
import argparse, gzip, json, math, sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd
from scipy.spatial import cKDTree
from skimage import color, measure

sys.path.insert(0, str(Path(__file__).parent))
from aerial import Place
from parts import STREETS, add, across, bridge, inside, lay, on_map, settle, smooth, structures

ROOT = Path(__file__).resolve().parents[1]
ap = argparse.ArgumentParser(); ap.add_argument("key", type=int); ap.add_argument("--look"); ap.add_argument("--dry", action="store_true"); ap.add_argument("--edges", help="only measure the road's edges and write them here")
o = ap.parse_args(); key = o.key
src, pub = ROOT / f"data/cache/photos/{key}", ROOT / "frontend/public/replay"
CONCRETE = {9, 1003, 1014, 1017}          # pale slabs beside the road, which look like gravel from above
WIDE = {1034: 7.5}          # m an edge may lie further out than usual: Fuji's main straight is over 20 m wide
BLIND = {6: [(3330, 3430)], 1014: [(850, 915)], 1025: [(530, 615)]}          # m of the lap where trees or pale concrete hide the edges: carried over from both ends
TEMPERATE = {2, 4, 6, 7, 10, 19, 22, 23, 39, 46, 49, 55, 65} | {k for k in range(1001, 1060)} - {1004, 1009, 1010, 1011, 1012, 1014, 1015, 1024, 1026, 1027, 1033, 1040, 1046, 1050}
made, base = pub / f"circuits/{key}.json.gz", src / "base.json.gz"
f = json.loads(gzip.decompress(made.read_bytes()))
if "own" in f or "road_source" in f["accuracy"]: f = json.loads(gzip.decompress(base.read_bytes()))
elif not o.dry: base.write_bytes(made.read_bytes())
G = json.loads((src / "ground.json").read_text()); S, (x0, y0, x1, y1), W, H = G["m"], G["box"], G["w"], G["h"]
im = np.asarray(Image.open(src / "ground.png").convert("RGB"))
C = np.array(f["centre_cm"], float).reshape(-1, 2) / 100; N, STEP = len(C), f["step_m"]
NO = across(C)
L0, R0 = np.array(f["left_cm"]) / 100, np.array(f["right_cm"]) / 100
pix = lambda p: ((np.asarray(p)[..., 0] - x0) / S - 0.5, (y1 - np.asarray(p)[..., 1]) / S - 0.5)          # column, row
pit = np.array(f["pit_cm"], float).reshape(-1, 2) / 100 if f.get("pit_cm") else np.zeros((0, 2))
dm = lambda p: np.round(np.asarray(p, float) * 10).astype(int).ravel().tolist()
say = {}

# --- where the map has the road: the file's own middle was partly estimated from the racing line
pl = Place(str(key), base if base.exists() else None); settle(f, pl, say)
C0, La, Ra = C.copy(), L0.copy(), R0.copy()
if key not in STREETS: C = on_map(C, pl, say); NO = across(C)

# --- the racing surface's own colour; what is as grey as that is paved
off = np.linspace(-0.45, 0.45, 7); a, b = pix(np.concatenate([C + NO * (np.where(k > 0, L0, R0) * k)[:, None] for k in off])); ref = np.median(im[np.clip(b.round().astype(int), 0, H - 1), np.clip(a.round().astype(int), 0, W - 1)].astype(float), 0)
white = im.astype(np.float32) * (ref.mean() / ref); lab = color.rgb2lab(np.clip(white, 0, 255).astype(np.uint8)).astype(np.float32); say["road colour"] = ref.round().tolist()

def lead(c, step):
    """The cheapest way round the lap through a table of costs, one place a station, neighbours next to each other."""
    K = c.shape[1]; D, B = np.zeros((2 * N, K)), np.zeros((2 * N, K), int); far = np.full(1, 1e9)
    for i in range(1, 2 * N):
        z = D[i - 1]; q3 = np.stack([np.r_[far, z[:-1]] + step, z, np.r_[z[1:], far] + step]); g = q3.argmin(0); D[i] = q3[g, np.arange(K)] + c[i % N]; B[i] = np.arange(K) + g - 1
    k, out = int(D[-1].argmin()), np.zeros(2 * N, int)
    for i in range(2 * N - 1, -1, -1): out[i] = k; k = B[i, k] if i else k
    return np.r_[out[N:N + N // 2], out[N // 2:N]]


# --- road edges: the painted lines on both sides, followed round the lap
if key not in STREETS:
    lum = lab[..., 0]; thin = nd.gaussian_filter(lum, 0.7) - nd.gaussian_filter(lum, 3.0); O = np.arange(-16, 16.01, 0.2)
    def begins(sign, least=2.9):
        m = O * sign > least; v = np.abs(O[m]); q = soil[:, m]; v, q = (v, q) if sign > 0 else (v[::-1], q[:, ::-1])
        run = np.stack([q[:, i:i + 8].mean(1) > 0.8 for i in range(q.shape[1] - 8)], 1); return np.where(run.any(1), v[run.argmax(1)], np.nan)
    def steady(e):                                       # the middle value of the stations around that have one
        i = (np.arange(N)[:, None] + np.arange(-7, 8)[None]) % N; g = e[i]; n = np.isfinite(g).sum(1); g = np.sort(np.where(np.isfinite(g), g, 1e9), 1); return np.where(n > 4, g[np.arange(N), np.maximum(0, n // 2 - (n % 2 == 0))], np.nan)
    blind = np.zeros(N, bool)
    for p, q in BLIND.get(key, []): blind[int(p / STEP):int(q / STEP)] = True
    for turn in (0, 1, 2):
        a, b = pix(C[:, None] + NO[:, None] * O[None, :, None])
        t = nd.gaussian_filter1d(np.clip(nd.map_coordinates(thin, [b, a], order=1), 0, 12), 2.5, axis=0, mode="wrap")
        # how many metres of something other than road lie between the middle and a line: a verge's far side is no road edge
        tint = np.stack([nd.gaussian_filter(lab[..., k], 1.0) for k in (1, 2)]); tint = np.stack([nd.map_coordinates(q, [b, a], order=1) for q in tint], -1); own_ = np.median(tint[:, np.abs(O) < 3], axis=1)
        other = nd.gaussian_filter1d(np.clip((np.hypot(*np.moveaxis(tint - own_[:, None], -1, 0)) - 4) / 5, 0, 1), 2, axis=0, mode="wrap") * 0.2; grown = np.where(O > 0, np.cumsum(np.where(O > 0, other, 0), 1), np.cumsum(np.where(O < 0, other, 0)[:, ::-1], 1)[:, ::-1])
        # an old layout the photograph no longer shows, or a bridge: no lines to be followed there
        here = np.median(tint[:, np.abs(O) < 3], axis=1); usual_ = np.median(here, 0); lum_ = np.median(nd.map_coordinates(nd.gaussian_filter(lum, 1.0), [b, a], order=1)[:, np.abs(O) < 3], axis=1); gone_ = nd.binary_dilation(nd.uniform_filter1d(((np.hypot(*(here - usual_).T) > 7) & (lum_ > np.median(lum_) - 8)).astype(float), 13, mode="wrap") > 0.6, iterations=9)
        # where grass, gravel or a painted strip visibly begins: the first metre and a half that is something other than road
        grey = nd.median_filter(own_, (41, 1), mode="wrap"); da, db = (np.moveaxis(tint - grey[:, None], -1, 0)); far_ = np.hypot(da, db)
        light = nd.map_coordinates(nd.gaussian_filter(lum, 1.0), [b, a], order=1); bright = light - np.median(light[:, np.abs(O) < 3], axis=1)[:, None]
        soil = nd.uniform_filter1d(((far_ > 6) & ((da < -3) | (db > 7) | (da > 7)) & ((bright > -14) | (da < -4) & (db > 0))).astype(float), 9, axis=0, mode="wrap") > 0.6
        dark = np.median(light[:, np.abs(O) < 3], axis=1); hide = blind | nd.binary_dilation(dark < np.median(dark) - 9, iterations=4)          # in the shade of trees colours tell nothing
        if hide.mean() > 0.7: hide = blind
        if turn == 2: break
        if turn:                                         # and then to the middle between the verges, where both are to be seen
            p, q = steady(begins(1, 1.4)), steady(begins(-1, 1.4)); both = np.isfinite(p) & np.isfinite(q) & (p + q > 7.4) & (p + q < 17); c = np.where(both, (p - q) / 2, 0); c = smooth(np.where(nd.uniform_filter1d(both.astype(float), 9, mode="wrap") > 0.5, c, 0), 4); c = bridge(c, ~hide)
            C = C + NO * np.clip(c, -3, 3)[:, None]; NO = across(C); continue
        # the map's middle can lie metres beside the road: push it sideways to where the least grass and gravel is under a road's width
        hw = float(np.median(L0 + R0)) / 2 - 0.4; cs = np.arange(-6, 6.01, 0.2); cum = np.c_[np.zeros(N), np.cumsum(soil, 1) * 0.2]; at = lambda q: np.clip(np.searchsorted(O, q), 0, len(O))
        under = np.stack([cum[:, at(c + hw)] - cum[:, at(c - hw)] for c in cs], 1); k = lead(under + 0.03 * np.abs(cs)[None], 0.25); c = cs[k]
        lost = under[np.arange(N), k] > hw; c = np.where(lost, 0, c); c = bridge(smooth(c, 5), ~hide); say["middle pushed onto the road, m"] = [round(float(np.percentile(np.abs(c), 50)), 1), round(float(np.abs(c).max()), 1)]
        C = C + NO * c[:, None]; NO = across(C)
    def follow(prior, sign):
        m = (O * sign > 3.2) & (O * sign < 8.4 + more); v = np.abs(O[m]); c = 2.2 * grown[:, m] - t[:, m] + 0.22 * np.abs(v[None] - prior[:, None]) + np.where((v[None] < np.maximum(prior - 2.6, 3.4)[:, None]) | (v[None] > prior[:, None] + more), 50, 0)
        out = lead(c, 0.7); return v[out], t[:, m][np.arange(N), out]
    got, raw_, more = [], [], WIDE.get(key, 3.6)
    for prior, sign in ((np.full(N, float(np.median(L0 + R0)) / 2), 1), (np.full(N, float(np.median(L0 + R0)) / 2), -1)):
        w, sure = follow(prior, sign); ok = nd.uniform_filter1d((sure > 1.1).astype(float), 25, mode="wrap") > 0.55; ok &= ~gone_; w = nd.median_filter(w, 11, mode="wrap"); w = np.where(gone_, prior, w)
        # the line stands at the end of the road: never beyond the first grass, and where it is worn away just before it
        e = begins(sign); e = np.where(gone_ | hide, np.nan, e); e[nd.uniform_filter1d(np.isfinite(e).astype(float), 11, mode="wrap") < 0.6] = np.nan; e = steady(e) + 0.1; seen = np.isfinite(e); over = seen & (e < w - 0.4) & (e > 3.2)
        hid = seen & ~ok & (np.abs(e - w) > 0.4) & (e < prior + more) & (e > 3.2); hid[nd.uniform_filter1d(hid.astype(float), 9, mode="wrap") < 0.5] = False
        if o.edges: raw_.append(np.stack([w, sure, ok, np.where(seen, e, -1), over, hid, gone_, c]))
        say.setdefault("edges taken from where the verge begins", []).append([round(float(over.mean()), 2), round(float(hid.mean()), 2)])
        w = np.where(over | hid, e, w); ok = (ok | over | hid) & ~blind
        # where neither is there to be seen, go from one seen stretch to the next
        got.append((smooth(bridge(w, ok), 4) if ok.mean() > 0.3 else prior, float(ok.mean())))
    (LE, a), (RI, b) = got; say["edge lines seen, left and right"] = [round(a, 2), round(b, 2)]; wide = LE + RI
    lack = smooth(np.maximum(0, 0.75 * np.median(wide) - wide), 3) / 2; LE, RI = LE + lack, RI + lack; wide = LE + RI          # something parked on the road or painted across it is no narrowing
    say["width"] = [round(float(v), 1) for v in np.percentile(wide, [2, 50, 98])]; say["width before"] = round(float(np.median(La + Ra)), 1); C = C + NO * smooth((LE - RI) / 2, 3)[:, None]; L0 = R0 = wide / 2
    if o.edges: np.savez(o.edges, C=C, L=L0, R=R0, raw=np.array(raw_), C1=C - NO * 0); print(key, f["name"], json.dumps(say, ensure_ascii=False)); sys.exit()
    # taken only when both lines were clearly seen and the cars recorded there stay on the road; a circuit drawn from the map has no recorded cars
    say["recorded line on the road, before and now"] = [inside(f, C0, La, Ra), inside(f, C, L0, R0)]
    if min(a, b) > (0.75 if key < 1000 else 0.68) and 7 < np.median(wide) < 17.5 and (key >= 1000 or inside(f, C, L0, R0) > (0.92 if min(a, b) > 0.97 else 0.94 if min(a, b) > 0.95 else 0.965)): f["accuracy"]["width_source"] = "satellite"; f["accuracy"]["road_source"] = "photo"; say["road"] = "measured"
    else: f["accuracy"]["road_source"] = "recorded"; C, L0, R0 = C0.copy(), La, Ra; NO = across(C); say["road"] = "kept as it was"

# the stations go back to equal steps along the corrected middle; heights go with them
if not np.array_equal(C, C0):
    C, L0, R0, STEP = lay(f, C, L0, R0, say); NO = across(C)

add(key, f, pl, say)

# --- how far every pixel is from the road, in metres
road = Image.new("1", (W, H)); d = ImageDraw.Draw(road); d.line([tuple(q) for q in np.column_stack(pix(np.vstack([C, C[:1]])))], fill=1)
if len(pit): d.line([tuple(q) for q in np.column_stack(pix(pit))], fill=1)
near = nd.distance_transform_edt(~np.asarray(road)).astype(np.float32) * S
mask = lambda rings: (lambda m, d: ([d.polygon([tuple(q) for q in np.column_stack(pix(np.array(r, float).reshape(-1, 2) / 10))], fill=1) for r in rings if len(r) >= 6], np.asarray(m))[1])(*(lambda m: (m, ImageDraw.Draw(m)))(Image.new("1", (W, H))))
built = mask([b["p"] for b in f["buildings"]]); water = mask([a["p"] for a in f["areas"] if a["k"] in ("water", "sea")]); gravel = mask([a["p"] for a in f["areas"] if a["k"] == "gravel"])

# --- colours, smoothed a little
near_road = near < 3; Lr = float(np.median(lab[near_road][:, 0])); Ls, As, Bs = (nd.gaussian_filter(lab[..., k], 1.3) for k in range(3)); chroma, hue = np.hypot(As, Bs), np.degrees(np.arctan2(Bs, As)) % 360
rough = np.sqrt(np.clip(nd.gaussian_filter(lab[..., 0] ** 2, 3) - nd.gaussian_filter(lab[..., 0], 3) ** 2, 0, None))

# --- paved or not, near the road only: that is where cars go
half = float(np.percentile(np.maximum(L0, R0), 98)); zone = near < 110
green = (hue > 85) & (hue < 185) & (chroma > 7); tint_ = float(np.clip(np.percentile(chroma[near < 3.5], 92) + 2.2, 4.5, 9)); say["as grey as the road, up to"] = round(tint_, 1); paved = (chroma < tint_) & (Ls > Lr - 22) & (Ls < Lr + 38) & ~((hue > 80) & (hue < 190) & (chroma > 3.2) & (Ls < Lr + 2))          # winter grass is nearly as grey as the road, but greener and darker
paint_ = (chroma > 24) & ~((hue > 60) & (hue < 160) & (chroma < 40)) & (near < 60) & ~built & (Ls > 18)
smoothly = (rough < 4.5) & (Ls < 97) & (chroma < 26) & (near > float(np.median(L0 + R0)) / 2 + 0.8) & (near < 75) & ~built & ~water; beds = smoothly & (Ls > Lr + 9) & ((chroma < 5) | ((hue > 45) & (hue < 110)))
# a bed's darker parts go with its clearly pale ones, when they are of its own kind: warmer than the road and as even
seed = nd.binary_opening(beds, iterations=4)
if seed.any(): warm = smoothly & (Ls > Lr + 4.5) & (rough < 3.2) & (np.hypot(As - np.median(As[seed]), Bs - np.median(Bs[seed])) < 3.5) & (np.hypot(As - float(np.median(As[near_road])), Bs - float(np.median(Bs[near_road]))) > 3); beds = nd.binary_propagation(seed, mask=nd.binary_opening(beds | warm, iterations=3)) | beds
if len(pit): lane = Image.new("1", (W, H)); d = ImageDraw.Draw(lane); d.line([tuple(q) for q in np.column_stack(pix(pit))], fill=1); beds &= nd.distance_transform_edt(~np.asarray(lane)) * S > 28
beds = nd.binary_opening(nd.binary_closing(beds, iterations=2), iterations=4); lab_, n = nd.label(beds); size = np.bincount(lab_.ravel(), minlength=n + 1) * S * S; beds &= size[lab_] > 160; full = nd.binary_fill_holes(beds) & ~beds & zone & ~built & (near > float(np.median(L0 + R0)) / 2 + 0.8); lab_, n = nd.label(full); size = np.bincount(lab_.ravel(), minlength=n + 1) * S * S; beds |= full & (size[lab_] < 90)
say["gravel, m2: seen, mapped, both"] = [round(float(q.sum() * S * S)) for q in (beds, gravel & (near < 75), beds & gravel)]
hard = nd.median_filter((paved | paint_).astype(np.uint8), 9).astype(bool) | (near < 2); soft = ~hard & ~water
def rings(m, least, tol):
    out = []
    lab_, n = nd.label(m); size = np.bincount(lab_.ravel()) * S * S; m = np.where(size[lab_] >= least, m, False)
    for c in measure.find_contours(np.pad(m, 1).astype(float), 0.5):
        p = measure.approximate_polygon(c, tol) - 1
        if len(p) < 4: continue
        q = np.column_stack([x0 + (p[:, 1] + 0.5) * S, y1 - (p[:, 0] + 0.5) * S]); A = float(((q[:-1, 0] * q[1:, 1] - q[1:, 0] * q[:-1, 1]).sum()) / 2)
        if abs(A) >= least: out.append((A, q))
    return out
# find_contours keeps the high side on one hand, so the sign of the area says whether an outline encloses it or is a hole in it
both, old = (beds & gravel).sum(), (gravel & (near < 75)).sum()
# pale ground is only believed to be gravel where it does not contradict the map: dry earth and concrete look the same
trap = beds if key not in STREETS | CONCRETE and beds.sum() > 0.35 * old and (old * S * S < 5000 or both > 0.35 * old) else gravel; say["gravel from"] = "photograph" if trap is beds else "map"; z = zone & ~trap & ~water; A, B_ = rings(hard & z, 40, 1.6), rings(soft & z, 40, 1.6); lead = np.sign(max(A, key=lambda t: abs(t[0]))[0]) if A else 1
outs = [("tarmac", abs(a), q) for a, q in A if np.sign(a) == lead] + [("lawn", abs(a), q) for a, q in B_ if np.sign(a) == lead]; outs.sort(key=lambda t: -t[1])
beds_ = [(abs(a), q) for a, q in rings(trap, 60, 1.2) if np.sign(a) == lead] if trap is beds else []; kept = [t for t in f["areas"] if t["k"] not in ("lawn", "tarmac") and not (trap is beds and t["k"] == "gravel" and near[tuple(np.clip(np.round(pix(np.array(t["p"], float).reshape(-1, 2).mean(0) / 10)[::-1]).astype(int), 0, [H - 1, W - 1]))] < 75)]
f["areas"] = kept + [{"k": "gravel", "p": dm(q)} for _, q in beds_] + [{"k": k, "p": dm(q)} for k, _, q in outs]; say["outlines of tarmac and grass"] = len(outs)
say["paved share within 40 m"] = round(float(hard[near < 40].mean()), 2)

# --- trees: crowns seen from above
veg = green | ((hue > 70) & (hue < 185) & (chroma > 5) & (Ls < Lr - 4)); lawnL = float(np.median(Ls[veg])) if veg.any() else 50
canopy = nd.binary_opening(veg & (nd.gaussian_filter(lab[..., 0], 2.5) < max(lawnL, Lr) - 1) & (rough > 3.4), iterations=2) & ~built & ~water; crown = nd.distance_transform_edt(canopy) * S; blur = nd.gaussian_filter(lab[..., 0], 3); top = (blur == nd.maximum_filter(blur, 13)) & canopy
yy, xx = np.nonzero(top); X, Y = x0 + (xx + 0.5) * S, y1 - (yy + 0.5) * S; kd = cKDTree(C); dist, i = kd.query(np.column_stack([X, Y])); side = ((np.column_stack([X, Y]) - C[i]) * NO[i]).sum(1); room = np.where(side > 0, L0[i], R0[i]) + 4.5
ok = dist > room
if (src / "props.npz").exists():          # no tree where a structure stands
    z_ = np.load(src / "props.npz"); q = [z_[g + "_p"][:, :2] for g in json.loads(str(z_["names"]))]
    if q and ok.any(): ok &= cKDTree(np.concatenate(q)).query(np.column_stack([X, Y]))[0] > 5
if len(pit) and ok.any(): ok &= cKDTree(pit).query(np.column_stack([X, Y]))[0] > 13
X, Y, dist, big = X[ok], Y[ok], dist[ok], crown[yy, xx][ok]; wood = mask([a["p"] for a in f["areas"] if a["k"] == "wood"]); share = float(canopy[wood].mean()) if wood.any() else 1
say["trees"] = len(X); say["mapped woods seen as trees"] = round(share, 2)
if len(X) > 150 and share > 0.3:
    rng = np.random.default_rng(key); order = np.argsort(dist + rng.uniform(0, 120, len(X)))[:11000]; tall = np.clip(4.5 + 1.5 * big[order] + rng.uniform(-1.2, 2.2, len(order)), 4, 19)
    # the game has broad-leaved trees and conifers in the north, elsewhere the second sort is a palm: not told apart from above
    kind = (np.sin(X[order] * 0.011 + Y[order] * 0.007) + rng.uniform(0, 1.2, len(order)) > 0.75).astype(int) if key in TEMPERATE else np.zeros(len(order), int)
    f["trees"] = np.column_stack([X[order] * 10, Y[order] * 10, tall * 10, kind]).round().astype(int).ravel().tolist()

# --- paint beside the road: the two strongest colours
m = nd.binary_opening(nd.binary_closing(paint_ & (near > 3), iterations=2), iterations=1); lab_, n = nd.label(m); size = np.bincount(lab_.ravel(), minlength=n + 1) * S * S; m = m & (size[lab_] > 14); tones = []
if m.sum() * S * S > 250:
    hist = np.bincount((hue[m] // 5).astype(int), weights=chroma[m], minlength=72); round_ = nd.gaussian_filter1d(hist, 1.6, mode="wrap")
    for _ in range(2):
        k = int(round_.argmax()); h = k * 5 + 2.5; far = np.abs((np.arange(72) * 5 + 2.5 - h + 180) % 360 - 180)
        if hist[far < 28].sum() * S * S / 30 < 150: break
        t = m & (np.abs((hue - h + 180) % 360 - 180) < 28); tones.append((t, np.median(white[t], 0))); round_[far < 42] = 0
say["paint"] = [(np.round(t[1]).tolist(), round(float(t[0].sum() * S * S))) for t in tones]

# --- the picture itself: tones as strong as the game's own ground, colours kept
w4 = min(4096, W); h4 = round(w4 * H / W); a = np.asarray(Image.fromarray(np.clip(white, 0, 255).astype(np.uint8)).resize((w4, h4), Image.LANCZOS), float) / 255; lin = np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
lum = lin.mean(-1); g = np.asarray(Image.fromarray(near).resize((w4, h4))); pv = float(np.median(lum[g < 3])); ve = np.asarray(Image.fromarray((veg & ~canopy).astype(np.uint8)).resize((w4, h4), 0)) > 0; gr = float(np.median(lum[ve])) if ve.mean() > 0.02 else pv * 0.45
curve = np.clip(math.log(0.115 / 0.05) / math.log(max(1.05, pv / gr)), 0.9, 1.7) if gr < pv * 0.95 else 1.1; k = 0.115 / pv ** curve; col = lin / lum[..., None].clip(1e-3) * (k * lum.clip(1e-3) ** curve)[..., None]; mean = col.mean(-1, keepdims=True)
tone = lambda rgb: (lambda l: np.clip((l / l.mean()) * k * l.mean() ** curve, 0, 1))(np.where(np.asarray(rgb) / 255 <= 0.04045, np.asarray(rgb) / 255 / 12.92, ((np.asarray(rgb) / 255 + 0.055) / 1.055) ** 2.4))
col = (mean + (col - mean) * 1.18).clip(0, 0.5) * 2; pic = Image.fromarray((np.where(col <= 0.0031308, col * 12.92, 1.055 * col ** (1 / 2.4) - 0.055) * 255).round().clip(0, 255).astype(np.uint8)); say["tone curve"] = [round(pv, 3), round(gr, 3), round(float(curve), 2)]
g = np.asarray(Image.fromarray((built | water).astype(np.uint8)).resize((w4, h4), 0)) > 0; b = max(8, w4 // 9); e_ = np.zeros((h4, w4), bool); e_[:b] = e_[-b:] = True; e_[:, :b] = e_[:, -b:] = True; e_ &= ~g
# roofs in the colour they have from above
seen = col / 2; to = lambda l: int(round(255 * float(l * 12.92 if l <= 0.0031308 else 1.055 * l ** (1 / 2.4) - 0.055)))
for q in f["buildings"]:
    p = np.array(q["p"], float).reshape(-1, 2) / 10; a, b = pix(p); a, b = (a + 0.5) * w4 / W, (b + 0.5) * h4 / H; i0, i1, j0, j1 = int(max(0, b.min())), int(min(h4, b.max() + 1)), int(max(0, a.min())), int(min(w4, a.max() + 1))
    if i1 - i0 < 3 or j1 - j0 < 3 or a.min() < 0 or b.min() < 0 or a.max() > w4 or b.max() > h4: continue
    t = Image.new("1", (j1 - j0, i1 - i0)); ImageDraw.Draw(t).polygon([(x - j0, y - i0) for x, y in zip(a, b)], fill=1); t = nd.binary_erosion(np.asarray(t), iterations=1)
    if t.sum() > 8: c = np.median(seen[i0:i1, j0:j1][t], 0); q["c"] = (to(c[0]) << 16) | (to(c[1]) << 8) | to(c[2])
own = {"rim": [round(float(v), 3) for v in seen[e_].mean(0)] if e_.any() else [0.1, 0.1, 0.07], "ground": [round(v, 2) for v in (x0, y0, x0 + W * S, y1)]}
if not o.dry:
    (pub / "places").mkdir(exist_ok=True); own["ground"][1] = round(y1 - H * S, 2); pic.save(pub / f"places/{key}_ground.webp", quality=76, method=4)
    if tones:
        r = 0.5; lo, hi = C.min(0) - 65, C.max(0) + 65; w, h = (np.ceil((hi - lo) / r / 4) * 4).astype(int); gx, gy = np.meshgrid(lo[0] + (np.arange(w) + 0.5) * r, lo[1] + h * r - (np.arange(h) + 0.5) * r); at = [(y1 - gy) / S - 0.5, (gx - x0) / S - 0.5]; chan = []
        for t, _ in tones + [(np.zeros_like(m), 0)] * (3 - len(tones)):
            s = np.clip((nd.distance_transform_edt(nd.gaussian_filter(t.astype(np.float32), 1.0) > 0.5) - nd.distance_transform_edt(nd.gaussian_filter(t.astype(np.float32), 1.0) <= 0.5)) * S, -2, 2) if t.any() else np.full((H, W), -2.0)
            chan.append(np.clip(0.5 + nd.map_coordinates(s, at, order=1, cval=-2) / 3.2, 0, 1))
        Image.fromarray((np.stack(chan, -1) * 255).round().astype(np.uint8)).save(pub / f"places/{key}_paint.webp", quality=88, method=4)
        own["paint"] = [round(float(v), 2) for v in (lo[0], lo[1], lo[0] + w * r, lo[1] + h * r)]; own["tones"] = [[round(float(v), 3) for v in tone(c)] for _, c in tones]

# --- structures from Blender
f["accuracy"].setdefault("road_source", "recorded")
if not o.dry: structures(key, f, src, own, say)
f["own"] = own; f["credits"] = [c for c in f["credits"] if c != G["credit"]] + [G["credit"]]
if not o.dry: made.write_bytes(gzip.compress(json.dumps(f, separators=(",", ":"), ensure_ascii=False).encode(), 9, mtime=0))
print(key, f["name"], json.dumps(say, ensure_ascii=False))

if o.look:
    v = im.copy(); v[beds] = (v[beds] * 0.6 + np.array([100, 70, 0])).clip(0, 255); v[hard & zone & ~beds] = (v[hard & zone & ~beds] * 0.75 + np.array([60, 60, 90]) * 0.4).clip(0, 255); v[soft & zone & ~beds] = (v[soft & zone & ~beds] * 0.8 + np.array([0, 60, 0])).clip(0, 255).astype(np.uint8)
    for t, c in tones: v[t] = c * 0.4 + np.array([255, 0, 255]) * 0.6
    g = Image.fromarray(v); d = ImageDraw.Draw(g)
    for e, c in ((C + NO * L0[:, None], "#ff2020"), (C - NO * R0[:, None], "#ffe000")): d.line([tuple(q) for q in np.column_stack(pix(np.vstack([e, e[:1]])))], fill=c, width=2)
    for a, b in list(zip(X, Y))[::1]: c_, r_ = pix(np.array([a, b])); d.ellipse((c_ - 3, r_ - 3, c_ + 3, r_ + 3), outline="#00ff66")
    g.save(o.look, quality=88)
