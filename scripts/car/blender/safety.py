"""
blender --background --factory-startup --python safety.py -- <folder> [<views> [samples]]

The safety car: a coupe of no real make, drawn as a formula. Writes safety.raw into the folder for
../pack.mjs, and studio pictures if views are named. components/replay/engine/safetycar.ts draws it.
"""
import math, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Car, clear, outside, PI
from solid import *
from ship import Ship

args = sys.argv[sys.argv.index("--") + 1:]
t0 = time.time()
say = lambda *a: print(f"{time.time() - t0:5.1f}s", *a, flush=True)
FRONT, REAR, R_F, R_R, OUT = 1.35, -1.35, 0.345, 0.352, 0.835  # axles, radii, middle of the tyres
AXLES = ((FRONT, R_F), (REAR, R_R))
GAP = 0.043  # between tyre and arch

T = lambda rows: curve(rows, -2.6, 2.6)
top = T([(2.6, 0.40), (2.32, 0.50), (2.15, 0.605), (1.9, 0.69), (1.5, 0.765), (1.1, 0.815), (0.8, 0.85), (0.2, 0.90), (-0.6, 0.93), (-1.3, 0.955), (-1.8, 0.985), (-2.15, 1.02), (-2.3, 1.03), (-2.6, 1.0)])
plan = T([(2.6, 0.30), (2.33, 0.66), (2.2, 0.80), (2.0, 0.895), (1.7, 0.945), (1.35, 0.965), (0.8, 0.925), (0.1, 0.915), (-0.6, 0.94), (-1.35, 0.985), (-1.8, 0.955), (-2.1, 0.885), (-2.28, 0.79), (-2.6, 0.5)])
low = T([(2.6, 0.2), (2.2, 0.15), (1.7, 0.125), (0, 0.125), (-1.6, 0.14), (-2.0, 0.23), (-2.6, 0.42)])
nose = T([(-2.6, 2.05), (0.0, 2.13), (0.2, 2.25), (0.36, 2.315), (0.5, 2.30), (0.62, 2.18), (0.8, 1.9), (2.6, 1.5)])
tail = T([(-2.6, -2.0), (0.2, -2.05), (0.34, -2.14), (0.55, -2.235), (0.75, -2.215), (0.93, -2.24), (1.02, -2.275), (1.1, -2.28), (2.6, -2.2)])
roof = T([(2.6, 0.2), (1.05, 0.79), (0.9, 0.855), (0.7, 0.965), (0.45, 1.09), (0.2, 1.195), (-0.05, 1.262), (-0.35, 1.29), (-0.7, 1.275), (-1.1, 1.205), (-1.5, 1.105), (-1.9, 1.0), (-2.2, 0.90), (-2.6, 0.75)])
cabin = T([(2.6, 0.2), (1.1, 0.50), (0.8, 0.67), (0.45, 0.765), (0.0, 0.81), (-0.6, 0.81), (-1.1, 0.755), (-1.6, 0.64), (-2.1, 0.46), (-2.6, 0.3)])
bell = lambda v, m, s: np.exp(-(((v - m) / s) ** 2))
up = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))


def body(p):
    x, y, z = p[:, 0], p[:, 1], np.abs(p[:, 2])
    # bonnet and tail with the wings standing proud of them
    H = top(x) - 0.075 * (z / 0.9) ** 2 + 0.062 * bell(x, 1.38, 0.46) * bell(z, 0.74, 0.2) + 0.075 * bell(x, -1.28, 0.6) * bell(z, 0.80, 0.22)
    H = H - 0.018 * bell(z, 0.40, 0.13) * up(0.75, 1.15, x) * (1 - up(1.8, 2.2, x))
    # flanks: widest above the wheels, hollow along the doors, out again at the sill
    door = up(-0.95, -0.55, x) * (1 - up(0.45, 0.92, x))
    W = plan(x) - 0.17 * np.maximum(0, (y - 0.60) / 0.36) ** 2 - 0.05 * np.maximum(0, (0.42 - y) / 0.3) ** 2 - door * (0.045 * bell(y, 0.38, 0.15) - 0.018 * bell(y, 0.67, 0.06))
    for c, r in AXLES:
        W = W + 0.02 * bell(np.hypot(x - c, y - r), r + 0.05, 0.05)
    d = smax(y - H, z - W, 0.085)
    d = smax(d, x - nose(y) + 0.13 * (z / 0.9) ** 2.6, 0.07)
    d = smax(d, tail(y) - x + 0.07 * (z / 0.9) ** 3, 0.035)
    d = smax(d, low(x) - y, 0.03)
    # the cabin
    C = roof(x) - 0.055 * (z / 0.55) ** 2
    S = cabin(x) - 0.27 * np.maximum(0, (y - 0.86) / 0.42) ** 1.15
    d = smin(d, smax(smax(smax(y - C, z - S, 0.085), 0.7 - y, 0.02), -2.12 - x, 0.05), 0.035)
    return d * 0.8


clear()
shell = Shell(body, (-2.45, 0.05, -1.08), (2.45, 1.4, 1.08), 0.027, float(os.environ.get("SHARE", 0.14)), "paint")
say("shell", len(shell.T))
SIDE, ABOVE, FORE, AFT = ((0, 1), (0, 0, 1)), ((0, 2), (0, 1, 0)), ((2, 1), (1, 0, 0)), ((2, 1), (-1, 0, 0))  # axes a curve is drawn in, side it is seen from
cut = lambda zone, loop, view, **k: shell.cut(zone, loop if isinstance(loop, list) else [loop], *view, **k)
extra = []

# ---- the bright band, and what it says
cut("band", outline([(2.10, 0.555, 1), (1.72, 0.665), (1.35, 0.79, 1), (0.98, 0.70), (0.55, 0.665), (-0.3, 0.70), (-0.95, 0.80), (-1.5, 0.872), (-2.045, 0.885, 1), (-1.955, 0.575, 1), (-1.72, 0.625), (-1.35, 0.74, 1), (-0.88, 0.52), (-0.3, 0.475), (0.4, 0.50), (0.98, 0.565, 1), (1.35, 0.735, 1), (1.72, 0.61)], 8), SIDE, where=lambda p: np.abs(p[:, 2]) > 0.71 - 0.1 * (p[:, 0] > 1.6))
word = lettering("SAFETY CAR", 0.115)
for s in (1, -1):
    shell.cut("ink", [l * (s, 1) + (-0.02, 0.585) for l in word], (0, 1), (0, 0, s), mirror=False)
word = lettering("SAFETY CAR", 0.12)
cut("ink", [np.stack([1.40 - l[:, 1], -l[:, 0]], 1) for l in word], ABOVE, mirror=False)


# ---- windows
def pane(o, view, edge=0.022, **k):
    """Glass, with the black edge it is glued in by."""
    cut("trim", grow(o, edge), view, **k)
    cut("glass", o, view, **k)


cut("roof", outline([(0.20, -0.52, 1), (0.22, 0), (0.20, 0.52, 1), (-0.1, 0.575), (-0.5, 0.57), (-0.80, 0.50, 1), (-0.78, 0), (-0.80, -0.50, 1), (-0.5, -0.57), (-0.1, -0.575)]), ABOVE, mirror=False)
pane(outline([(0.60, 0.915, 1), (0.2, 0.92), (-0.5, 0.945), (-1.02, 0.985, 1), (-1.10, 1.055), (-0.86, 1.135, 1), (-0.5, 1.185), (-0.1, 1.185), (0.2, 1.125), (0.45, 1.015)]), SIDE)
cut("trim", stripe([(-0.44, 0.93), (-0.47, 1.2)], 0.05), SIDE, on=["glass"])
pane(outline([(0.80, -0.60, 1), (0.885, -0.3), (0.905, 0), (0.885, 0.3), (0.80, 0.60, 1), (0.5, 0.565), (0.13, 0.475, 1), (0.165, 0.25), (0.175, 0), (0.165, -0.25), (0.13, -0.475, 1), (0.5, -0.565)]), ABOVE, mirror=False)
pane(outline([(-0.80, -0.46, 1), (-0.775, 0), (-0.80, 0.46, 1), (-1.2, 0.43), (-1.62, 0.36, 1), (-1.66, 0), (-1.62, -0.36, 1), (-1.2, -0.43)]), ABOVE, mirror=False)
# ---- lights, plate and openings
lamp = outline([(0.50, 0.565), (0.66, 0.60), (0.82, 0.655), (0.90, 0.69, 1), (0.885, 0.625), (0.80, 0.555), (0.66, 0.525)])
pane_ = lambda o, zone, view, edge=0.012, **k: (cut("trim", grow(o, edge), view, **k), cut(zone, o, view, **k))
pane_(lamp, "lampglass", FORE)
cut("lamp", stripe([(0.56, 0.572), (0.68, 0.592), (0.80, 0.625), (0.868, 0.668)], 0.014), FORE)
cut("lamp", stripe([(0.62, 0.545), (0.70, 0.553), (0.78, 0.575)], 0.020), FORE)
strip = outline([(-0.86, 0.80), (-0.5, 0.835), (0, 0.845), (0.5, 0.835), (0.86, 0.80), (0.875, 0.765), (0.5, 0.80), (0, 0.81), (-0.5, 0.80), (-0.875, 0.765)])
pane_(strip, "tail", AFT, 0.014, mirror=False)
pane_(outline([(0.70, 0.760, 1), (0.875, 0.745), (0.855, 0.695), (0.72, 0.707, 1)]), "tail", AFT, 0.008)
cut("trim", outline([(-0.30, 0.665, 1), (0.30, 0.665, 1), (0.30, 0.545, 1), (-0.30, 0.545, 1)]), AFT, mirror=False)
cut("white", [l + (0, 0.605) for l in lettering("SAFETY CAR", 0.066, 1.08)], AFT, mirror=False)
mouth = outline([(-0.50, 0.445, 1), (0, 0.475), (0.50, 0.445, 1), (0.575, 0.34), (0.45, 0.245, 1), (0, 0.235), (-0.45, 0.245, 1), (-0.575, 0.34)])
duct = outline([(0.67, 0.40, 1), (0.80, 0.435, 1), (0.83, 0.33), (0.80, 0.235, 1), (0.68, 0.25, 1)])
skirt = outline([(-0.80, 0.50, 1), (-0.4, 0.46), (0, 0.45), (0.4, 0.46), (0.80, 0.50, 1), (0.77, 0.30), (0.60, 0.20, 1), (-0.60, 0.20, 1), (-0.77, 0.30)])
into = lambda d: lambda p: p + np.array((d, 0.0, 0.0))
cut("mouth", mouth, FORE, mirror=False)
cut("duct", duct, FORE)
cut("skirt", skirt, AFT, mirror=False)
extra += shell.sink("mouth", [(into(-0.012), "paint"), (into(-0.10), "trim")], "black")
extra += shell.sink("duct", [(into(-0.01), "paint"), (into(-0.08), "trim")], "black")
extra += shell.sink("skirt", [(into(0.01), "paint"), (into(0.05), "trim")], "black")
# ---- wheel arches
for c, r in AXLES:
    a = np.arange(96) / 96 * 2 * PI
    cut("well", np.stack([c + np.cos(a) * (r + GAP), r + np.sin(a) * (r + GAP)], 1), SIDE)
wheel_of = lambda p: AXLES[0 if p[0] > 0 else 1]
inward = lambda to: lambda p: np.stack([p[:, 0], p[:, 1], np.sign(p[:, 2]) * (np.abs(p[:, 2]) - to if to < 0.1 else to)], 1)
extra += shell.sink("well", [(inward(0.022), "paint"), (inward(0.56), "black")], None, lambda p: abs(math.hypot(p[0] - wheel_of(p)[0], p[1] - wheel_of(p)[1]) - wheel_of(p)[1] - GAP) < 1.5e-3)
for c, r in AXLES:
    a = np.linspace(-0.52, PI + 0.52, 40)
    v, f = fill([np.stack([c + np.cos(a) * (r + GAP), r + np.sin(a) * (r + GAP)], 1)])
    for s in (1, -1):
        extra.append(Part("black", np.stack([v[:, 0], v[:, 1], np.full(len(v), s * 0.56)], 1), [list(t[:: s]) for t in f], "black"))
# ---- underneath
shell.clip("black", lambda p: p[:, 1] - low(p[:, 0]) - 0.03, ["paint", "band"])
for c, r in AXLES:
    shell.clip("gone", lambda p: np.maximum(np.hypot(p[:, 0] - c, p[:, 1] - r) - r - GAP, 0.56 - np.abs(p[:, 2])), ["black"])
# ---- gaps between the panels
gap = lambda pts, view, **k: cut("black", stripe(pts, 0.0065), view, on=["paint", "band", "roof", "ink"], **k)
gap([(0.70, 0.17), (0.80, 0.36), (0.80, 0.62), (0.66, 0.885)], SIDE)
gap([(-0.50, 0.95), (-0.56, 0.70), (-0.62, 0.42), (-0.56, 0.17)], SIDE)
gap([(0.79, -0.73), (0.80, -0.4), (0.92, 0.0), (0.80, 0.4), (0.79, 0.73)], ABOVE, mirror=False)
gap([(0.90, 0.735), (1.4, 0.70), (1.85, 0.66), (2.10, 0.52), (2.19, 0.25), (2.21, 0.0), (2.19, -0.25), (2.10, -0.52), (1.85, -0.66), (1.4, -0.70), (0.90, -0.735)], ABOVE, mirror=False)
gap([(-1.80, 0.70), (-1.745, 0.45), (-1.74, 0.0), (-1.745, -0.45), (-1.80, -0.70)], ABOVE, mirror=False)
gap([(-1.80, 0.70), (-2.0, 0.71), (-2.2, 0.69)], ABOVE)
gap([(1.74, 0.36), (1.95, 0.40), (2.08, 0.51)], SIDE)
gap([(-1.76, 0.38), (-1.95, 0.44), (-2.12, 0.56), (-2.2, 0.72)], SIDE)
cut("black", outline([(-0.30, 0.735, 1), (-0.46, 0.745, 1), (-0.46, 0.715, 1), (-0.30, 0.705, 1)]), SIDE)
say("cut", len(shell.T))

# ---- pieces of their own
c = Car(0)
A = np.array
g = np.linspace(-1, 1, 25)
face, _ = shell.drop(np.stack([np.full(25, 3.0), np.full(25, 0.24), g * 0.86], 1), (-1, 0, 0))
c.plate("splitter", np.stack([np.stack([face[:, 0] + dx, np.full(25, y), g * w], 1) for dx, w, y in ((-0.45, 0.90, 0.118), (-0.1, 0.90, 0.112), (0.035, 0.89, 0.112))]), 0.018, "trim")
for y, w in ((0.300, 0.50), (0.355, 0.545), (0.410, 0.50)):  # blades across the mouth and the ducts
    h = np.linspace(-w, w, 15)
    q, _ = shell.drop(np.stack([np.full(15, 3.0), np.full(15, y), h], 1), (-1, 0, 0))
    c.plate("blade", np.stack([q - (0.016, 0, 0), q - (0.055, -0.006, 0)]), 0.011, "trim")
for s in (1, -1):
    h = s * np.linspace(0.665, 0.825, 5)
    q, _ = shell.drop(np.stack([np.full(5, 3.0), np.full(5, 0.33), h], 1), (-1, 0, 0))
    c.plate("blade", np.stack([q - (0.012, 0, 0), q - (0.05, -0.006, 0)]), 0.011, "trim")
    q, _ = shell.drop(np.stack([np.linspace(0.90, -0.88, 12), np.full(12, 0.19), np.full(12, s * 2.0)], 1), (0, 0, -s))
    c.plate("sill", np.stack([np.stack([q[:, 0], np.full(12, y), q[:, 2] + s * dz], 1) for dz, y in ((-0.10, 0.128), (0.02, 0.118), (0.045, 0.122))]), 0.018, "trim")
    for i in range(3):
        z = s * (0.13 + 0.17 * i)
        c.plate("fin", A([[(-1.80, 0.12, z), (-1.80, 0.18, z)], [(-2.02, 0.14, z), (-2.02, 0.27, z)], [(-2.19, 0.185, z), (-2.17, 0.40, z)]]), 0.011, "trim")
    c.tube("arm", [(0.50, 0.92, s * 0.74), (0.515, 0.945, s * 0.88)], 0.017, 8, "trim", flat=(0.6, 1.6))
    for z in (0.60, 0.69):  # exhausts
        c.spin("pipe", [(0.034, -0.06), (0.034, 0.088), (0.038, 0.094), (0.042, 0.088), (0.042, -0.06)], "metal", 20)
        q = c.parts[-1]
        q.v = np.stack([-2.11 - q.v[:, 2], q.v[:, 1] + 0.345, q.v[:, 0] + s * z], 1)
        c.add("pipe", q.v[0:20] * 1.0, [list(range(20))], "black")
    c.plate("stand", A([[(-2.02, 0.98, s * 0.46), (-2.15, 0.98, s * 0.46)], [(-2.10, 1.10, s * 0.46), (-2.20, 1.10, s * 0.46)], [(-2.13, 1.19, s * 0.46), (-2.27, 1.18, s * 0.46)]]), 0.012, "trim")
    c.plate("end", A([[(-2.05, 1.165, s * 0.805), (-2.36, 1.175, s * 0.805)], [(-2.07, 1.245, s * 0.805), (-2.35, 1.27, s * 0.805)]]), 0.008, "trim")
    for x, r in AXLES:  # brake calipers
        a = np.linspace(-0.42, 0.42, 7) + (PI * 0.94 if x > 0 else 0.06 * PI)
        rows = [[(x + math.cos(b) * q, r + math.sin(b) * q, s * (OUT + z)) for q, z in ((0.150, -0.05), (0.150, 0.015), (0.165, 0.03), (0.195, 0.03), (0.212, 0.015), (0.212, -0.05))] for b in a]
        c.loft("caliper", rows, "band")
w = np.linspace(-0.80, 0.80, 15)
c.wing("wing", [(-2.08 - 0.03 * (abs(z) / 0.8) ** 3, 1.205 + 0.012 * (1 - (z / 0.8) ** 2), z) for z in w], [(-2.34, 1.235 + 0.012 * (1 - (z / 0.8) ** 2), z) for z in w], "trim", camber=0.05, thick=0.1)
c.loft("aerial", [[(x, y, z) for z, x, y in ((-0.012, -0.62, 1.27), (0.012, -0.62, 1.27), (0.012, -0.76, 1.255), (-0.012, -0.76, 1.255))], [(x, y, z) for z, x, y in ((-0.003, -0.71, 1.325), (0.003, -0.71, 1.325), (0.003, -0.77, 1.32), (-0.003, -0.77, 1.32))]], "trim")
for s in (1, -1):
    c.tube("foot", [(-0.30, 1.24, s * 0.30), (-0.30, 1.33, s * 0.30)], 0.035, 10, "trim", flat=(1.6, 0.5))
outside(c.parts, mirror=False)

car = Ship()
for z, m in shell.pieces().items():
    if z != "gone":
        car.add(z, *m)
for p in c.parts + extra:
    car.add(p.zone, *split(p))
# the bar on the roof: two amber lamps in a dark housing that lets the air pass
bar = Shell(lambda p: smax(box(p, (-0.30, 1.352, 0), (0.17, 0.037, 0.52), 0.034), (p[:, 0] + 0.30) * 0.22 + p[:, 1] - 1.375, 0.02), (-0.55, 1.28, -0.6), (-0.05, 1.42, 0.6), 0.014, 0.22, "trim")
for s, name in ((1, "flashR"), (-1, "flashL")):
    bar.clip(name, lambda p: np.maximum(np.abs(p[:, 2] * s - 0.29) - 0.185, 1.347 - p[:, 1]), ["trim"])
for z, m in bar.pieces().items():
    car.add(z, *m)
for s in (1, -1):
    hull = Shell(lambda p: smax(ellipsoid(p, (0.50, 0.965, s * 0.955), (0.095, 0.060, 0.115)), 0.475 - p[:, 0], 0.012), (0.38, 0.85, s * 0.955 - 0.16), (0.64, 1.08, s * 0.955 + 0.16), 0.016, 0.3, "paint")
    hull.clip("glass", lambda p: np.maximum(p[:, 0] - 0.4765, ellipsoid(p, (0.475, 0.965, s * 0.955), (0.04, 0.047, 0.098))))
    hull.clip("trim", lambda p: p[:, 1] - 0.945, ["paint"])
    for z, m in hull.pieces().items():
        car.add(z, *m)

# ---- one wheel, its outside towards +z
w, R, H = Car(0), R_F, 0.135
w.spin("tyre", [(0.262, -H + 0.02), (0.285, -H), (0.32, -H - 0.004), (R - 0.012, -H + 0.018), (R, -H + 0.05), (R, H - 0.05), (R - 0.012, H - 0.018), (0.32, H + 0.004), (0.285, H), (0.262, H - 0.02)], "rubber", 48, smooth=50)
w.spin("rim", [(0.262, -H + 0.02), (0.250, -H + 0.03), (0.243, 0.0), (0.243, H - 0.05), (0.252, H - 0.02), (0.262, H - 0.012), (0.268, H - 0.016)], "alloy", 48)
w.spin("disc", [(0.0, 0.0), (0.05, 0.0), (0.052, -0.012), (0.118, -0.012), (0.12, 0.0), (0.198, 0.0), (0.2, -0.028), (0.0, -0.03)], "metal", 36)
w.spin("hub", [(0.0, H - 0.034), (0.03, H - 0.034), (0.036, H - 0.045), (0.062, H - 0.052), (0.066, H - 0.09)], "alloy", 24)
for i in range(10):
    a, t = i // 2 * 2 * PI / 5 + (0.13 if i % 2 else -0.13), -0.10 if i % 2 else 0.10
    e = lambda r, q, z, t: (math.cos(a + t) * r - math.sin(a) * q, math.sin(a + t) * r + math.cos(a) * q, z)
    rows = []
    for u in np.linspace(0, 1, 5):
        r, b, z, k = 0.05 + u * 0.196, 0.0155 - 0.003 * u, H - 0.05 + 0.028 * u - 0.012 * math.sin(u * PI), t * (1 - u) * 0.9
        rows.append([e(r, -b, z, k), e(r, -b * 0.6, z + 0.008, k), e(r, b * 0.6, z + 0.008, k), e(r, b, z, k), e(r, b * 0.8, z - 0.03, k), e(r, -b * 0.8, z - 0.03, k)])
    w.loft("spoke", rows, "alloy")
outside(w.parts, mirror=False)
for p in w.parts:
    car.add("wheel:" + p.zone, *split(p))
say("built", car.count(), "corners", car.corners())

car.repeat = {"wheel": [((x, r, s * OUT), s) for x, r in AXLES for s in (1, -1)]}
car.shade(0.6)
say("shaded")
# in the order of safetycar.ts
ZONES = ["paint", "band", "ink", "white", "roof", "glass", "trim", "black", "metal", "alloy", "rubber", "lamp", "lampglass", "tail", "flashR", "flashL"]
car.write(os.path.join(args[0], "safety.raw"), ZONES, "coupe")  # decodeParts() mirrors what is called "body"
say("written")
if len(args) > 1:
    LOOK = {"paint": ((0.42, 0.44, 0.46), 0.75, 0.3, 1), "band": ((0.95, 0.36, 0.0), 0, 0.35, 1), "ink": ((0.01,) * 3, 0, 0.5, 0), "white": ((0.8,) * 3, 0, 0.5, 0), "roof": ((0.012,) * 3, 0, 0.25, 1), "glass": ((0.01, 0.012, 0.014), 0, 0.05, 1), "trim": ((0.012,) * 3, 0, 0.4, 0.4), "black": ((0.008,) * 3, 0, 0.8, 0), "metal": ((0.35, 0.36, 0.38), 1, 0.3, 0), "alloy": ((0.10, 0.10, 0.11), 1, 0.3, 0),
            "lamp": ((1, 1, 0.95), 0, 0.3, 6), "lampglass": ((0.03, 0.035, 0.04), 0.2, 0.08, 1), "tail": ((0.7, 0.01, 0.01), 0, 0.3, 2), "flashR": ((1, 0.32, 0.01), 0, 0.3, 4), "flashL": ((1, 0.32, 0.01), 0, 0.3, 1.5), "rubber": ((0.012,) * 3, 0, 0.75, 0)}
    VIEW = {"front": ((5.6, 1.5, 3.6), (0.3, 0.5, 0.0), 48), "side": ((0.0, 0.95, 7.8), (0.0, 0.6, 0), 50), "rear": ((-5.4, 1.65, 3.6), (-0.3, 0.55, 0), 48), "top": ((1.4, 6.6, 2.6), (0.05, 0.5, 0), 48), "head": ((6.4, 0.95, 0.0), (0, 0.6, 0), 55), "back": ((-6.6, 1.0, 0.0), (0, 0.65, 0), 55), "arch": ((3.0, 0.7, 2.6), (1.35, 0.45, 0.8), 60), "left": ((3.8, 1.1, -5.4), (0.1, 0.55, 0.0), 50)}
    car.pictures(args[0], args[1].split(","), VIEW, LOOK, int(args[2]) if len(args) > 2 else 40)
    say("pictures")
