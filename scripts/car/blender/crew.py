"""
blender --background --factory-startup --python crew.py -- <folder> [<views> [samples]]

One member of a pit crew, half crouching so that every joint is near the middle of what it does, and
the tools of a stop: wheel gun, front and rear jack. Writes crew.raw into the folder for ../pack.mjs,
and studio pictures if views are named. components/replay/engine/crew.ts moves and draws them.

Every corner of the person belongs to at most two bones: `mask` holds both numbers (first * 16 + second),
`weight` how much of the second one it follows. The part "joints" holds where the bones begin, one
triangle each, its zone being the bone's number.
"""
import math, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lib import Car, outside, tab, PI
from solid import *
from ship import Ship

args = sys.argv[sys.argv.index("--") + 1:]
t0 = time.time()
say = lambda *a: print(f"{time.time() - t0:5.1f}s", *a, flush=True)
V3 = lambda *p: np.array(p, float)
unit = lambda v: np.asarray(v, float) / np.linalg.norm(v)
up = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
SIDES = (("L", -1), ("R", 1))
BONES = ["pelvis", "belly", "chest", "head", "upperL", "foreL", "handL", "thighL", "shinL", "footL", "upperR", "foreR", "handR", "thighR", "shinR", "footR"]

# ---- where the joints are, m: the person looks along +x, z is to its right
J, D = {}, {}
THIGH, SHIN, UPPER, FORE = 0.43, 0.43, 0.285, 0.26
lean = lambda deg: V3(math.sin(math.radians(deg)), math.cos(math.radians(deg)), 0)
D["thigh"], D["shin"] = unit((0.585, -0.806, 0.07)), unit((-0.438, -0.899, 0.0))
J["pelvis"] = V3(0, 0.085 - THIGH * D["thigh"][1] - SHIN * D["shin"][1], 0)
J["belly"] = J["pelvis"] + 0.10 * lean(14)
J["chest"] = J["belly"] + 0.17 * lean(20)
U, N = lean(24), V3(math.cos(math.radians(24)), -math.sin(math.radians(24)), 0)  # up and forward of the chest
J["head"] = J["chest"] + 0.27 * U
SKULL = J["head"] + 0.155 * lean(10)
for n, s in SIDES:
    m = V3(1, 1, s)
    J["thigh" + n] = J["pelvis"] + V3(0, 0, 0.092 * s)
    J["shin" + n] = J["thigh" + n] + THIGH * D["thigh"] * m
    J["foot" + n] = J["shin" + n] + SHIN * D["shin"] * m
    J["upper" + n] = J["chest"] + 0.200 * U - 0.004 * N + V3(0, 0, 0.176 * s)
    D["upper"], D["fore"] = unit((0.36, -0.90, 0.24)), unit((0.93, -0.28, -0.18))
    J["fore" + n] = J["upper" + n] + UPPER * D["upper"] * m
    J["hand" + n] = J["fore" + n] + FORE * D["fore"] * m


def oval(p, c, r, u=U, n=N):
    """An ellipsoid whose radii lie along n, u and z."""
    q = p - c
    return ellipsoid(np.stack([q @ n, q @ u, q[:, 2]], 1), (0, 0, 0), r)


rng = np.random.default_rng(4)
_K, _F = rng.normal(size=(9, 3)), rng.uniform(0, 6.28, 9)
_K = _K / np.linalg.norm(_K, axis=1, keepdims=True) * np.repeat([11, 23, 47], 3)[:, None]
noise = lambda p: (np.sin(p @ _K.T + _F) * np.repeat([0.5, 0.33, 0.17], 3)).sum(1) / 1.6


def trunk(p):
    d = oval(p, J["chest"] + 0.105 * U - 0.004 * N, (0.121, 0.170, 0.166))
    d = smin(d, capsule(p, J["upperL"] - V3(0, 0, -0.012), J["upperR"] - V3(0, 0, 0.012), 0.074), 0.07)
    d = smin(d, oval(p, J["belly"] + 0.055 * lean(17), (0.120, 0.152, 0.150), lean(17), V3(math.cos(0.297), -math.sin(0.297), 0)), 0.07)
    d = smin(d, oval(p, J["pelvis"] + V3(0.004, 0.03, 0), (0.124, 0.130, 0.166), lean(12), V3(math.cos(0.21), -math.sin(0.21), 0)), 0.06)
    for _, s in SIDES:
        d = smin(d, ellipsoid(p, J["pelvis"] + V3(-0.045, -0.020, 0.070 * s), (0.090, 0.105, 0.092)), 0.09)
    return smin(d, capsule(p, J["head"] - 0.05 * U, J["head"] + 0.012 * U, 0.082, 0.068), 0.035)


def arm(p, n):
    a, b, c = J["upper" + n], J["fore" + n], J["hand" + n]
    return smin(smin(capsule(p, a, b, 0.070, 0.060), capsule(p, b, c, 0.060, 0.040), 0.03), ellipsoid(p, a + V3(0.004, 0.0, 0.012 if n == "R" else -0.012), (0.070, 0.072, 0.064)), 0.03)


def leg(p, n):
    a, b, c = J["thigh" + n], J["shin" + n], J["foot" + n]
    d = smin(capsule(p, a, b, 0.099, 0.077), capsule(p, b, c + (b - c) * 0.17, 0.076, 0.066), 0.035)
    back = unit(np.cross(c - b, (0, 0, 1)))
    back = back if back[0] < 0 else -back
    return smin(d, ellipsoid(p, b + (c - b) * 0.33 + back * 0.018, (0.064, 0.125, 0.064)), 0.05)


def folds(p):
    """How far cloth stands out or in where it bunches: at joints, waist and ankles, and in long soft folds between them."""
    out = np.zeros(len(p))
    n = noise(p)
    spots = [(J["belly"] + 0.045 * U, lean(17), 0.14, 0.042, 0.9), (J["chest"] + 0.10 * U - 0.10 * N, lean(24), 0.10, 0.060, 0.5)]
    for m, s in SIDES:
        a, b, c = J["upper" + m], J["fore" + m], J["hand" + m]
        spots += [(b, unit(unit(b - a) + unit(c - b)), 0.095, 0.034, 1.0), (a + (b - a) * 0.25 - V3(0, 0, 0.03 * s), unit(b - a), 0.085, 0.040, 0.9), (c + (b - c) * 0.38, unit(c - b), 0.06, 0.028, 0.7)]
        a, b, c = J["thigh" + m], J["shin" + m], J["foot" + m]
        spots += [(b - V3(0.035, 0, 0), unit(unit(b - a) + unit(c - b)), 0.12, 0.042, 1.0), (a + V3(0.05, -0.02, 0), unit(b - a), 0.12, 0.046, 0.9), (c + (b - c) * 0.30, unit(c - b), 0.085, 0.034, 1.1)]
    for c, along, reach, wave, much in spots:
        q = p - c
        near = np.exp(-(np.linalg.norm(q, axis=1) / reach) ** 2)
        side = q @ unit(np.cross(along, (0.3, 0.2, 0.9)))
        out += much * near * (np.abs(np.sin(PI * (q @ along / wave + 0.8 * n + 0.5 * side / reach))) ** 0.75 - 0.60)
    # long folds that run round the limbs at a slant
    soft = np.abs(np.sin(PI * (p @ unit((0.35, 0.85, 0.3)) / 0.085 + 1.1 * n))) ** 0.8 - 0.6
    return 0.0125 * out + 0.0036 * soft + 0.003 * n


def suit(p):
    d = trunk(p)
    for n, _ in SIDES:
        d = smin(d, leg(p, n), 0.045)
    for n, _ in SIDES:
        d = smin(d, arm(p, n), 0.035)
    return d - folds(p)


def helmet(p):
    q = p - SKULL
    d = ellipsoid(q, (-0.008, 0.014, 0), (0.149, 0.141, 0.125))
    d = smin(d, ellipsoid(q, (0.046, -0.068, 0), (0.108, 0.070, 0.099)), 0.035)
    d = smin(d, ellipsoid(q, (-0.055, -0.050, 0), (0.095, 0.085, 0.106)), 0.03)
    for s in (1, -1):
        d = smin(d, ellipsoid(q, (-0.012, -0.022, 0.118 * s), (0.040, 0.046, 0.017)), 0.008)
    return smax(d, -(q[:, 1] + 0.124 - 0.22 * (q[:, 0] - 0.02)), 0.014)


def glove(p, n):
    s = 1 if n == "R" else -1
    w, f = J["hand" + n], unit(J["hand" + n] - J["fore" + n])
    c = unit(V3(0, 0, -s) - f * (V3(0, 0, -s) @ f))  # the palm looks inwards
    t = np.cross(c, f) * s
    t = t if t[1] > 0 else -t
    at = lambda a, b, d: w + f * a + t * b + c * d
    q = p - w
    d = box(np.stack([q @ f, q @ t, q @ c], 1), (0.052, 0.0, 0.0), (0.050, 0.044, 0.019), 0.018)
    for b, long, r in ((0.033, 0.94, 0.0125), (0.0108, 1.05, 0.0128), (-0.0115, 1.0, 0.0124), (-0.0325, 0.82, 0.0114)):
        a, e, angle = 0.093, 0.002, 26
        g = np.full(len(p), 1e9)
        for length, turn in ((0.044, 38), (0.029, 34), (0.021, 0)):
            a2, e2 = a + length * long * math.cos(math.radians(angle)), e + length * long * math.sin(math.radians(angle))
            g = np.minimum(g, capsule(p, at(a, b, e), at(a2, b, e2), r, r * 0.95))
            a, e, angle = a2, e2, angle + turn
        d = smin(d, g, 0.007)
    g = np.minimum(capsule(p, at(0.022, 0.034, 0.010), at(0.062, 0.060, 0.028), 0.0165, 0.0140), capsule(p, at(0.062, 0.060, 0.028), at(0.092, 0.052, 0.052), 0.0140, 0.0115))
    d = smin(d, g, 0.014)
    return smin(d, capsule(p, w - f * 0.085, w - f * 0.006, 0.0575, 0.0465), 0.018)


def boot(p, n):
    k = J["foot" + n]
    d = capsule(p, k + (J["shin" + n] - k) * 0.30, k, 0.051, 0.047)
    d = smin(d, ellipsoid(p, k + V3(-0.024, -0.042, 0), (0.052, 0.046, 0.040)), 0.03)
    d = smin(d, capsule(p, k + V3(0.0, -0.030, 0), k + V3(0.112, -0.048, 0), 0.045, 0.036), 0.03)
    d = smin(d, ellipsoid(p, k + V3(0.128, -0.052, 0), (0.068, 0.034, 0.045)), 0.02)
    return smax(d, 0.001 - p[:, 1], 0.006)


# ---- which bones a place follows
def follow(name, v):
    """First bone, second bone, and how much of the second."""
    B = BONES.index
    a, b, w = np.zeros(len(v), int), np.zeros(len(v), int), np.zeros(len(v))

    def pair(pick, x, y, much):
        a[pick], b[pick], w[pick] = B(x), B(y), much[pick] if np.ndim(much) else much

    everywhere = np.ones(len(v), bool)
    if name.startswith("helmet"):
        pair(everywhere, "head", "head", 0.0)
        return a, b, w
    if name[:-1] == "glove":
        n = name[-1]
        pair(everywhere, "fore" + n, "hand" + n, up(-0.045, 0.012, (v - J["hand" + n]) @ unit(J["hand" + n] - J["fore" + n])))
        return a, b, w
    if name[:-1] == "boot":
        n = name[-1]
        pair(everywhere, "shin" + n, "foot" + n, 1 - up(0.0, 0.075, v[:, 1] - J["foot" + n][1]))
        return a, b, w
    # spine
    pair(everywhere, "pelvis", "belly", up(-0.05, 0.05, (v - J["belly"]) @ lean(17)))
    chest = up(-0.07, 0.07, (v - J["chest"]) @ lean(22))
    pair(chest > 0, "belly", "chest", chest)
    neck = up(-0.01, 0.045, (v - J["head"]) @ U)
    pair(neck > 0, "chest", "head", neck)
    core = trunk(v)
    for n, s in SIDES:
        mine = v[:, 2] * s > 0
        h, k, f = J["thigh" + n], J["shin" + n], J["foot" + n]
        hip = up(-0.055, 0.06, (v - h) @ unit(unit(k - h) + V3(0, -1, 0)))
        pair(mine & (hip > 0), "pelvis", "thigh" + n, hip)
        knee = up(-0.055, 0.055, (v - k) @ unit(unit(k - h) + unit(f - k)))
        low = mine & (hip >= 1) & ((v - h) @ unit(k - h) > 0.2)
        pair(low, "thigh" + n, "shin" + n, knee)
        sh, e, w0 = J["upper" + n], J["fore" + n], J["hand" + n]
        d = np.minimum(capsule(v, sh, e, 0.067, 0.054), capsule(v, e, w0, 0.055, 0.043))
        a1 = np.clip(0.5 + (core - d) / 0.095, 0, 1) * up(-0.03, 0.05, (v - sh) @ unit(unit(e - sh) + 0.9 * V3(0, 0, s)) + 0.03)
        near = mine & (a1 > 0) & (d < 0.05)
        pair(near, "chest", "upper" + n, a1)
        elbow = up(-0.045, 0.045, (v - e) @ unit(unit(e - sh) + unit(w0 - e)))
        out = near & ((v - sh) @ unit(e - sh) > 0.13) & (a1 > 0.97)
        pair(out, "upper" + n, "fore" + n, elbow)
    return a, b, w


def person(level):
    """The pieces of one person: name -> Shell."""
    out = {}
    lo, hi = V3(-0.22, 0.06, -0.42), V3(0.62, 1.44, 0.42)
    b = out["suit"] = Shell(suit, lo, hi, (0.0085, 0.013)[level], (0.060, 0.030)[level], "suit")
    # the collar, the belt, coloured shoulders, a band down arms and legs, pads on the knees
    b.clip("dark", lambda p: 0.012 - (p - J["head"]) @ U + 0.5 * np.maximum(0, np.abs(p[:, 2]) - 0.09))
    if level == 0:
        b.clip("dark", lambda p: np.abs((p - J["belly"] + 0.012 * U) @ lean(14)) - 0.017 + 4 * np.maximum(0, trunk(p) - 0.035), ["suit"])
    b.clip("accent", lambda p: 0.150 - (p - J["chest"]) @ U - 0.10 * np.maximum(0, (p - J["chest"]) @ N) + 1.5 * np.maximum(0, np.abs(p[:, 2]) - 0.235), ["suit"])
    for n, s in SIDES:
        a, e, w = J["upper" + n], J["fore" + n], J["hand" + n]
        h, k, f = J["thigh" + n], J["shin" + n], J["foot" + n]

        def band(p, q0, q1, q2, half):
            """Distance from the middle of a band that runs down the outside of a limb, less half its width."""
            d0, d1 = unit(q1 - q0), unit(q2 - q1)
            m = up(-0.07, 0.07, (p - q1) @ unit(d0 + d1))[:, None]
            d = d0 + (d1 - d0) * m
            d /= np.linalg.norm(d, axis=1, keepdims=True)
            q = p - ((q0 + ((p - q0) @ d0)[:, None] * d0) * (1 - m) + (q1 + ((p - q1) @ d1)[:, None] * d1) * m)
            z = V3(0, 0, s)
            o = z - d * (d @ z)[:, None]
            o /= np.linalg.norm(o, axis=1, keepdims=True)
            return np.maximum(np.abs((q * np.cross(d, o)).sum(1)) - half, -(q * o).sum(1))

        b.clip("accent", lambda p: np.maximum(np.maximum(band(p, h, k, f, 0.028), (p - J["belly"]) @ lean(14)), 0.05 - p[:, 2] * s), ["suit"])
        b.clip("accent", lambda p: np.maximum(np.maximum(band(p, a, e, w, 0.021), 0.17 - p[:, 2] * s), arm(p, n) - 0.02), ["suit"])
        if level == 0:
            knee = k + unit(unit(k - h) - unit(f - k)) * 0.074
            b.clip("dark", lambda p: np.linalg.norm((p - knee) * (1, 0.8, 1.05), axis=1) - 0.066, ["suit"])
    H = SKULL
    g = out["helmet"] = Shell(helmet, H - 0.19, H + 0.19, (0.0065, 0.010)[level], (0.055, 0.036)[level], "shell")
    eye = [(-0.112, -0.022), (-0.118, 0.010), (-0.108, 0.044), (-0.060, 0.062), (0, 0.066), (0.060, 0.062), (0.108, 0.044), (0.118, 0.010), (0.112, -0.022), (0.060, -0.036), (0, -0.040), (-0.060, -0.036)]
    o = outline(eye, 5 if level == 0 else 2) + (0, H[1])
    if level == 0:
        g.cut("trim", [grow(o, 0.007)], (2, 1), (1, 0, 0), mirror=False)
    g.cut("visor", [o], (2, 1), (1, 0, 0), mirror=False)
    g.clip("dark", lambda p: outward(helmet, p)[:, 1] + 0.80, ["shell"])
    g.clip("shell2", lambda p: np.minimum(np.abs(p[:, 2]) - 0.021, np.abs((p[:, 1] - H[1]) + 0.55 * (p[:, 0] - H[0]) + 0.070) - 0.014 + 5 * (p[:, 0] > H[0] + 0.05)) + 5 * (p[:, 1] < H[1] - 0.02) * (p[:, 0] > H[0]), ["shell"])
    if level == 0:
        for z in (-0.030, 0.030):
            g.cut("trim", [outline([(z - 0.017, H[1] - 0.077), (z, H[1] - 0.070), (z + 0.017, H[1] - 0.077), (z, H[1] - 0.084)], 3)], (2, 1), (1, 0, 0), ["shell"], mirror=False)
    for n, s in SIDES:
        w, k = J["hand" + n], J["foot" + n]
        m = out["glove" + n] = Shell(lambda p, n=n: glove(p, n), w - 0.13, w + 0.21, (0.0040, 0.0065)[level], (0.052, 0.026)[level], "glove")
        axis = unit(w - J["fore" + n])
        m.clip("accent", lambda p: (p - w) @ axis + 0.066)
        m = out["boot" + n] = Shell(lambda p, n=n: boot(p, n), k + V3(-0.12, -0.09, -0.08), k + V3(0.23, 0.16, 0.08), (0.0065, 0.010)[level], (0.075, 0.045)[level], "boot")
        m.clip("sole", lambda p: p[:, 1] - 0.017)
    return out


crew = Ship()
crew.rig = {}
for level in (0, 1):
    got = person(level)
    for part, b in got.items():
        for z, (v, k, n) in b.pieces(0.004 if part != "suit" else 0.006).items():
            crew.add(f"person{level}:{part}.{z}", v, k, n)
            a, c, w = follow(part, v)
            crew.rig[f"person{level}:{part}.{z}"] = (w, (a * 16 + c) / 255)
    say({z.split(":")[1]: len(p[1]) for z, p in crew.parts.items() if z.startswith(f"person{level}")})
    say(f"person {level}", sum(len(p[1]) for q, p in crew.parts.items() if q.startswith(f"person{level}")), "triangles")

# ---- the wheel gun: its axis is z, the socket's mouth at the origin, the nut ahead of it
c = Car(0)
c.spin("socket", [(0.021, -0.030), (0.0215, -0.002), (0.024, 0.0), (0.031, 0.0), (0.034, -0.004), (0.034, -0.046), (0.029, -0.052), (0.029, -0.072), (0.040, -0.080), (0.043, -0.092)], "steel", 26)
c.spin("nose", [(0.043, -0.092), (0.0545, -0.100), (0.057, -0.112), (0.057, -0.150)], "tool", 30)
c.spin("ring", [(0.057, -0.150), (0.0605, -0.153), (0.0605, -0.163), (0.057, -0.166)], "black", 30)
c.spin("hull", [(0.057, -0.166), (0.0575, -0.235), (0.053, -0.250), (0.050, -0.254), (0.050, -0.318)], "tool", 30)
c.spin("tail", [(0.050, -0.318), (0.047, -0.334), (0.030, -0.343), (0.0005, -0.345)], "black", 30)
for a in range(6):
    t = a * PI / 3 + 0.3
    c.tube(f"bolt{a}", [(math.cos(t) * 0.050, math.sin(t) * 0.050, -0.095), (math.cos(t) * 0.050, math.sin(t) * 0.050, -0.086)], 0.005, 6, "steel")
c.tube("grip", [(0, -0.040, -0.262), (0, -0.085, -0.268), (0, -0.130, -0.276), (0, -0.168, -0.284)], 0.020, 12, "black", flat=(1.0, 1.35))
c.tube("trigger", [(0, -0.060, -0.232), (0, -0.082, -0.236), (0, -0.098, -0.244)], 0.006, 8, "steel")
c.tube("plug", [(0, -0.165, -0.283), (0, -0.180, -0.2865)], 0.0135, 10, "steel")
c.tube("plug", [(0, -0.178, -0.286), (0, -0.205, -0.292)], 0.010, 10, "steel")
c.tube("bow", [(-0.005, 0.050, -0.128), (-0.005, 0.092, -0.140), (-0.005, 0.104, -0.185), (-0.005, 0.092, -0.230), (-0.005, 0.048, -0.244)], 0.011, 10, "black")
outside(c.parts, mirror=False)
for p in c.parts:
    crew.add("gun:" + p.zone, *split(p))


def jack(name, reach, high, bar, back, half):
    """A lever on two wheels. +x points under the car; the axle is the origin; `high`: the cradle above it."""
    c = Car(0)
    R = 0.055
    for s in (1, -1):
        ring = lambda r, z: [(math.cos(t) * r, math.sin(t) * r, s * (half + 0.045) + z) for t in np.linspace(0, 2 * PI, 25)[:-1]]
        c.loft("tyre", [ring(0.022, -0.019), ring(R - 0.004, -0.019), ring(R, -0.012), ring(R, 0.012), ring(R - 0.004, 0.019), ring(0.022, 0.019)], "rubber")
        c.loft("hub", [ring(0.024, -0.021), ring(0.024, 0.021)], "steel")
        c.tube("fork", [(-0.02, 0.0, s * half), (reach * 0.5, high * 0.42, s * half * 0.94), (reach - 0.05, high - 0.024, s * half * 0.80)], 0.017, 10, "tool", flat=(1.25, 0.7))
        c.tube("brace", [(0.0, 0.0, s * half), (back[0] * 0.30, back[1] * 0.30, s * half * 0.55), (back[0] * 0.55, back[1] * 0.55, s * 0.028)], 0.015, 10, "tool")
        c.tube("rubber", [(back[0] - 0.004, back[1] + 0.003, s * (bar - 0.13)), (back[0] - 0.004, back[1] + 0.003, s * (bar + 0.004))], 0.0195, 12, "black")
    c.tube("axle", [(0, 0, -half - 0.03), (0, 0, half + 0.03)], 0.011, 10, "steel")
    c.tube("cross", [(reach * 0.45, high * 0.38, -half * 0.94), (reach * 0.45, high * 0.38, half * 0.94)], 0.012, 8, "steel")
    c.tube("pole", [(back[0] * 0.40, back[1] * 0.40, 0), (back[0] * 0.7, back[1] * 0.7, 0), (back[0], back[1], 0)], 0.019, 12, "tool")
    c.tube("clamp", [(back[0] * 0.62, back[1] * 0.62, 0), (back[0] * 0.68, back[1] * 0.68, 0)], 0.026, 12, "steel")
    c.tube("bar", [(back[0], back[1], -bar), (back[0], back[1], bar)], 0.0145, 12, "steel")
    for s in (1, -1):
        c.tube("knee", [(back[0] * 0.90, back[1] * 0.90, 0), (back[0], back[1], s * 0.10)], 0.010, 8, "tool")
    outside(c.parts, mirror=False)
    for p in c.parts:
        crew.add(f"{name}:{p.zone}", *split(p))
    # what carries the car: a plate with a rubber pad and a lip in front
    for zone, at, h, r in (("tool", (reach, high - 0.016, 0), (0.065, 0.011, half * 0.95), 0.006), ("rubber", (reach - 0.004, high - 0.0045, 0), (0.050, 0.0065, half * 0.86), 0.005), ("steel", (reach + 0.062, high - 0.004, 0), (0.007, 0.022, half * 0.80), 0.006)):
        q = Shell(lambda p: box(p, at, h, r), np.array(at) - np.array(h) - 0.02, np.array(at) + np.array(h) + 0.02, 0.008, 0.16, zone)
        for z, m in q.pieces().items():
            crew.add(f"{name}:{z}", *m)


jack("jackF", 0.33, 0.030, 0.25, (-0.74, 0.60), 0.105)
jack("jackR", 0.36, 0.205, 0.25, (-0.72, 0.66), 0.115)
# where the bones begin
for i, b in enumerate(BONES):
    v = J[b] + np.array([(0, 0, 0), (0.01, 0, 0), (0, 0.01, 0)])
    crew.add(f"joints:{b}", v, [[0, 1, 2]], np.array([(0, 0, 1.0)] * 3))
say("built", {g: sum(len(p[1]) for z, p in crew.parts.items() if z.startswith(g + ":")) for g in ("person0", "person1", "gun", "jackF", "jackR", "joints")})

crew.shade(0.16, False)
say("shaded")
# in the order of crew.ts
ZONES = ["suit", "accent", "dark", "glove", "boot", "sole", "shell", "shell2", "visor", "trim", "steel", "black", "tool", "rubber"]
crew.write(os.path.join(args[0], "crew.raw"), lambda z: BONES.index(z) if z in BONES else ZONES.index(z.split(".")[-1]), "crew")
say("written")
if len(args) > 1:
    team, second = (0.012, 0.03, 0.16), (0.75, 0.02, 0.02)
    LOOK = {"suit": (team, 0, 0.75, 0), "accent": (second, 0, 0.75, 0), "dark": ((0.012,) * 3, 0, 0.8, 0), "glove": ((0.016,) * 3, 0, 0.7, 0), "boot": ((0.015,) * 3, 0, 0.6, 0), "sole": ((0.5,) * 3, 0, 0.7, 0), "shell": (team, 0, 0.3, 1), "shell2": (second, 0, 0.3, 1), "visor": ((0.01, 0.012, 0.016), 0, 0.04, 1), "trim": ((0.01,) * 3, 0, 0.6, 0),
            "steel": ((0.4,) * 3, 1, 0.3, 0), "black": ((0.012,) * 3, 0, 0.5, 0), "tool": (second, 0, 0.35, 1), "rubber": ((0.012,) * 3, 0, 0.8, 0)}
    LOOK = {**{f"{p}.{z}": LOOK[z] for p in ("suit", "helmet", "gloveL", "gloveR", "bootL", "bootR") for z in ("suit", "accent", "dark", "glove", "boot", "sole", "shell", "shell2", "visor", "trim")}, **LOOK, **{b: LOOK["steel"] for b in BONES}}
    crew.repeat = {"person0": [((0, 0, 0), 1)], "person1": [((-0.2, 0, 1.1), 1)], "gun": [((1.0, 0.5, -0.8), 1)], "jackF": [((1.6, 0.055, 0.2), 1)], "jackR": [((1.6, 0.055, 1.0), 1)], "joints": [((0, -3, 0), 1)]}
    VIEW = {"front": ((2.7, 1.25, 1.6), (0.12, 0.82, 0.0), 40), "side": ((0.15, 0.95, -3.4), (0.15, 0.80, 0), 40), "back": ((-2.7, 1.5, 1.5), (0.05, 0.82, 0), 40), "head": ((1.25, 1.55, 0.62), (0.22, 1.42, 0), 80), "hand": ((0.95, 1.15, 0.75), (0.54, 0.92, 0.18), 80), "tools": ((3.2, 1.3, 2.2), (1.35, 0.3, 0.3), 50), "gun": ((1.75, 0.75, -0.15), (1.0, 0.48, -0.95), 70), "both": ((3.6, 1.5, 0.6), (0.0, 0.7, 0.5), 50)}
    crew.pictures(args[0], args[1].split(","), VIEW, LOOK, int(args[2]) if len(args) > 2 else 40)
    say("pictures")
