"""Suspension, brake ducts, wheels and tyres."""
from lib import *

AF, AR, TF, TR, R = 1.8, -1.8, 0.835, 0.785, 0.36


def arm(car, name, a, b, chord, kind, thick=0.24, sweep=(-1, 0.05, 0), root=1.7, zone="carbon"):
    """Faired link from the chassis (a) to the upright (b), swelling where it meets the bodywork."""
    a, b, e = A(*a), A(*b), A(*sweep)
    d = b - a
    e = e - d * (e @ d) / (d @ d)
    e /= np.linalg.norm(e)
    vs = car.pick([0, 0.015, 0.035, 0.065, 0.11, 0.3, 0.5, 0.7, 0.9, 0.95, 1], [0, 0.06, 0.5, 1], [0, 1])
    grow = [1 + (root - 1) * math.exp(-((v / 0.045) ** 1.4)) + 0.18 * math.exp(-(((1 - v) / 0.05) ** 2)) for v in vs]
    le = [a + d * v - e * chord * 0.42 * g for v, g in zip(vs, grow)]
    te = [a + d * v + e * chord * 0.58 * g for v, g in zip(vs, grow)]
    p = car.wing(name, le, te, Z[zone], camber=0.0, thick=[thick * (1 + 0.5 * (g - 1)) for g in grow], n=car.pick(10, 5, 2), tail=0.002, kind=kind, weight=lambda f: 0)
    p.weight = np.clip(((p.v - a) @ d) / (d @ d), 0, 1)


def suspension(car):
    F, B = RIG["armF"], RIG["armR"]
    arm(car, "fuf", (2.075, 0.462, 0.118), (1.835, 0.520, 0.640), 0.066, F)
    arm(car, "fur", (1.395, 0.515, 0.195), (1.790, 0.516, 0.640), 0.066, F)
    arm(car, "flf", (2.070, 0.282, 0.100), (1.845, 0.212, 0.650), 0.076, F, 0.2)
    arm(car, "flr", (1.330, 0.262, 0.150), (1.780, 0.208, 0.650), 0.076, F, 0.2)
    arm(car, "rlf", (-1.200, 0.205, 0.300), (-1.770, 0.216, 0.560), 0.086, B, 0.2)
    arm(car, "rlr", (-2.040, 0.310, 0.060), (-1.850, 0.216, 0.560), 0.070, B)
    arm(car, "ruf", (-1.330, 0.430, 0.190), (-1.775, 0.505, 0.555), 0.066, B)
    arm(car, "rur", (-1.990, 0.400, 0.075), (-1.830, 0.505, 0.555), 0.066, B)
    if car.L < 2:
        arm(car, "ftr", (1.985, 0.352, 0.118), (1.945, 0.318, 0.645), 0.050, F, 0.3)
        arm(car, "fpr", (1.665, 0.530, 0.175), (1.800, 0.246, 0.625), 0.054, F, 0.34)
        arm(car, "rpr", (-1.530, 0.225, 0.170), (-1.800, 0.462, 0.545), 0.052, B, 0.34)
        arm(car, "shaft", (-1.800, 0.335, 0.070), (-1.800, 0.360, 0.560), 0.092, B, 0.5)
        arm(car, "toe", (-1.965, 0.335, 0.075), (-1.945, 0.345, 0.560), 0.046, B, 0.32)


def duct(car, front):
    """Drum over the brake with its scoop and winglets, about the wheel centre; +z points at the tyre."""
    if car.L == 2:
        return
    start = len(car.parts)
    kind = RIG["upF"] if front else RIG["upR"]
    back, side = (-0.205, car.pick(48, 20)) if front else (-0.235, car.pick(48, 20))
    car.spin("drum", [(0.02, back - 0.004), (0.085, back - 0.002), (0.135, back + 0.002), (0.172, back + 0.010), (0.190, back + 0.024), (0.198, back + 0.045), (0.200, back + 0.08), (0.200, -0.06), (0.2005, 0.0), (0.198, 0.006), (0.12, 0.008)], Z["carbon"], side)
    # scoop: rounded opening that faces forward, sinking into the drum
    s = 1.0 if front else 0.82
    w0 = back - 0.030
    ring = lambda x, a, b, off, y=0.0, w=w0: [(x, y + (a - off) * sy * (0.92 if abs(sz) > 0.8 else 1), w + (b - off) * sz) for sy, sz in ((1, 0), (1, 0.75), (0.75, 1), (0.0, 1.03), (-0.75, 1), (-1, 0.75), (-1, 0), (-1, -0.75), (-0.75, -1), (0, -1.03), (0.75, -1), (1, -0.75))]
    X = 0.205 * s
    rows = [ring(X - 0.13, 0.10 * s, 0.030, 0.012), ring(X - 0.06, 0.112 * s, 0.034, 0.008), ring(X - 0.012, 0.120 * s, 0.037, 0.006), ring(X, 0.122 * s, 0.038, 0.003), ring(X - 0.002, 0.123 * s, 0.039, 0.0), ring(X - 0.03, 0.128 * s, 0.041, 0), ring(X - 0.10, 0.132 * s, 0.042, 0, 0, w0 + 0.004), ring(X - 0.20, 0.118 * s, 0.036, 0, 0, w0 + 0.016), ring(X - 0.31, 0.085 * s, 0.022, 0, 0, w0 + 0.034)]
    net = np.array(rows)
    net = np.concatenate([net[:, -2:], net, net[:, :3]], 1)  # wrap for a seamless ring
    C = net.shape[1]
    P = surf(net, car.pick((3, 3), (1, 1)), vs=np.linspace(1, C - 4, int((C - 5) * car.pick(3, 1)) + 1))
    lead = P[:, 0, 0].argmax()
    M = np.zeros(P.shape[:2])
    for i in range(lead):
        M[i] = clamp((P[lead, 0, 0] - P[i, 0, 0] - 0.01) / 0.05)
    car.grid("scoop", P, Z["carbon"], flip=True, mask=M)
    if front:
        # blade over the tyre, with its stay
        G = []
        for u in soft(car.pick(16, 7), 0.03):
            a = mix(0.58, 2.52, u)
            r = 0.381 + 0.008 * math.sin(PI * u)
            wide = 0.066 * math.sin(PI * clamp(u * 0.94 + 0.03)) ** 0.55
            G.append([(math.cos(a) * (r + 0.024 * (1 - v) ** 2.5), math.sin(a) * (r + 0.024 * (1 - v) ** 2.5), mix(-0.232, -0.176 + wide, v)) for v in soft(car.pick(3, 1), 0.08)])
        car.plate("blade", G, 0.005, Z["carbon"])
        G = []
        for v in car.pick([0, 0.1, 0.3, 0.5, 0.7, 0.85, 1], [0, 0.5, 1]):
            r, half = mix(0.165, 0.386, v), mix(0.15, 0.062, v**0.6)
            G.append([(math.cos(1.64 + g) * r, math.sin(1.64 + g) * r, -0.200 + 0.012 * v) for g in np.linspace(-half, half, 5)])
        car.plate("bladestay", G, 0.007, Z["carbon"], bevel=0.25)
        if car.L == 0:
            for k, (y, out) in enumerate(((-0.128, 0.060), (-0.168, 0.048))):
                car.wing("fvane", [(0.125 - 0.02 * v, y + 0.006 * v, back + 0.01 - out * v) for v in even(3)], [(-0.115, y + 0.045 + 0.012 * v, back + 0.01 - out * v) for v in even(3)], Z["carbon"], camber=0.08, thick=0.05)
    elif car.L == 0:
        # a ladder of little wings behind the rear wheel's inner face
        for k in range(6):
            y = 0.128 - 0.058 * k
            r = math.sqrt(max(0.02, 0.2**2 - (y * 0.86) ** 2))
            f, b = 0.35 * r - 0.012 * k * 0, -r * 0.98
            car.wing("rvane", [(f, y - 0.006 + 0.010 * v, back + 0.012 - 0.082 * v) for v in even(4)], [(b, y + 0.032 + 0.012 * v, back + 0.012 - 0.082 * v) for v in even(4)], Z["carbon"], camber=0.10, thick=0.045)
        G = []
        for u in even(8):
            y = mix(-0.185, 0.185, u)
            G.append([(mix(0.045, -0.205, v) - 0.03 * (1 - math.cos((u - 0.5) * 2.2)), y, back - 0.070) for v in soft(3, 0.06)])
        car.plate("rfence", G, 0.0045, Z["carbon"])
    at = A(AF if front else AR, R, TF if front else TR)
    for p in car.parts[start:]:
        p.v = p.v + at
        p.kind = kind


def wheel(L, width):
    """Tyre, rim, cover and nut about the wheel centre; +z faces out."""
    car, h = Car(L), width / 2
    n = car.pick(96, 36, 16)
    # section from the outer bead over the tread to the inner bead
    key = [(0.2315, h - 0.020), (0.2375, h - 0.010), (0.2465, h - 0.0035), (0.262, h - 0.0005), (0.283, h + 0.0018), (0.305, h + 0.0005), (0.325, h - 0.0060), (0.3405, h - 0.0165), (0.3505, h - 0.0310), (0.3560, h - 0.0490), (0.3588, h - 0.0740), (0.3600, h - 0.108)]
    out = key if L == 0 else key[::2] + [key[-1]] if L == 1 else [key[0], key[4], key[7], key[9], key[11]]
    prof = [(r, z) for r, z in out] + [(r, -z) for r, z in reversed(out)]
    t = car.spin("tyre", prof, Z["side"], n, smooth=60)
    if L == 0:  # groove above the rim, and the shallow step where the sidewall carries its lettering
        pass
    car.spin("rimlip", [(0.2265, h - 0.030), (0.2275, h - 0.0165), (0.2300, h - 0.0125), (0.2335, h - 0.0135), (0.2345, h - 0.0190), (0.2345, h - 0.030)] if L < 2 else [(0.226, h - 0.02), (0.235, h - 0.018)], Z["rim"], n)
    # cover: a shallow dish with swept scoops pressed into it
    rs = car.pick([0.0415, 0.046, 0.058, 0.066, 0.070, 0.076, 0.084, 0.094, 0.106, 0.120, 0.136, 0.152, 0.168, 0.182, 0.192, 0.199, 0.205, 0.212, 0.219, 0.2235, 0.2275], [0.0415, 0.066, 0.076, 0.12, 0.17, 0.205, 0.2275], [0.0, 0.12, 0.2275])
    base = lambda r: h - 0.0165 - 0.030 * (1 - r / 0.2275) ** 1.15 - (0.030 if r < 0.0665 else 0.0) - 0.0025 * float(step(0.216, 0.222, r))
    G = []
    for r in rs:
        row = []
        for j in range(n):
            g = j / n * 2 * PI
            q = ((g * 8 / (2 * PI)) + (r - 0.07) * 3.4) % 1.0
            dent = 0.0 if L else 0.0105 * float(step(0.078, 0.100, r)) * float(step(0.204, 0.184, r)) * float(step(0.0, 0.10, q)) * (1 - q) ** 0.8
            row.append((math.cos(g) * r, math.sin(g) * r, base(r) - dent))
        G.append(row)
    if L == 2:
        G[0] = [(0, 0, base(0.07))] * n
    car.grid("cover", np.array(G), Z["cover"], ring=True)
    if L < 2:
        car.spin("nut", [(0.0, h - 0.050), (0.014, h - 0.050), (0.0165, h - 0.036), (0.022, h - 0.0335), (0.0300, h - 0.0345), (0.0345, h - 0.040), (0.0365, h - 0.052), (0.0415, h - 0.080)], Z["nut"], car.pick(36, 12))
    # inner side: flange, barrel, and the disc seen through the gap round the drum
    car.spin("rimback", [(0.2345, -h + 0.020), (0.2310, -h + 0.0105), (0.2250, -h + 0.0130), (0.2185, -h + 0.030)] if L < 2 else [(0.2345, -h + 0.02), (0.22, -h + 0.02)], Z["rim"], n, caps=(False, False))
    car.spin("barrel", [(0.2185, -h + 0.030), (0.2145, 0.0), (0.213, 0.022)], Z["barrel"], n)
    car.spin("disc", [(0.213, 0.022), (0.15, 0.024)], Z["glow"], n)
    car.spin("hub", [(0.15, 0.024), (0.0005, 0.024)], Z["barrel"], n)
    for p in car.parts:  # seen from outside the axle outwards, from inside inwards
        orient(p, h)
    return car


def orient(p, h):
    """Wheel surfaces are open shells: face each one away from the body of the wheel."""
    v = p.v
    s = 0.0
    for q in p.f:
        a, b, c = v[q[0]], v[q[1]], v[q[2]]
        N, m = np.cross(b - a, c - a), v[q].mean(0)
        rad = A(m[0], m[1], 0)
        rad /= np.linalg.norm(rad) or 1
        want = {"tyre": rad * 0.6 + A(0, 0, np.sign(m[2]) * (0 if abs(m[2]) < h * 0.6 else 1)), "rimlip": A(0, 0, 1), "cover": A(0, 0, 1), "nut": A(0, 0, 1) + rad * 0.6, "rimback": A(0, 0, -1), "barrel": -rad + A(0, 0, -0.2), "disc": A(0, 0, -1), "hub": A(0, 0, -1)}[p.name]
        s += N @ want
    if s < 0:
        p.f = [q[::-1] for q in p.f]
