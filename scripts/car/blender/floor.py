"""Floor, tunnels, diffuser, tail."""
from lib import *

# x, half width, top at the root, top at the edge, thickness
FLOOR = tab([
    (1.125, 0.40, 0.268, 0.262, 0.004), (1.105, 0.52, 0.272, 0.264, 0.009), (1.05, 0.630, 0.270, 0.256, 0.012), (0.95, 0.700, 0.258, 0.236, 0.014), (0.80, 0.755, 0.226, 0.200, 0.015), (0.62, 0.786, 0.180, 0.156, 0.016), (0.42, 0.794, 0.140, 0.120, 0.018),
    (0.12, 0.780, 0.108, 0.092, 0.018), (-0.30, 0.764, 0.097, 0.082, 0.018), (-0.80, 0.762, 0.094, 0.079, 0.018), (-1.05, 0.752, 0.092, 0.080, 0.018), (-1.20, 0.712, 0.090, 0.080, 0.018), (-1.32, 0.640, 0.088, 0.080, 0.018), (-1.42, 0.572, 0.090, 0.084, 0.017),
    (-1.55, 0.548, 0.098, 0.094, 0.016), (-1.70, 0.543, 0.124, 0.120, 0.014), (-1.86, 0.540, 0.172, 0.168, 0.013), (-2.02, 0.536, 0.246, 0.242, 0.012), (-2.16, 0.532, 0.326, 0.323, 0.012), (-2.20, 0.531, 0.352, 0.350, 0.012),
])


def top(x, s):
    w, a, b, t = FLOOR(x)
    lip = 0.024 * float(step(-1.24, -0.98, x)) * float(step(0.42, 0.0, x))
    return w, mix(a, b, s * s) + lip * float(step(0.90, 1.0, s)), t


def roof(x, z):
    w, a, b, t = FLOOR(x)
    return mix(a, b, clamp((z - 0.1) / (w - 0.1)) ** 2) - t


def floor(car):
    X = car.pick(np.concatenate([[1.125, 1.118, 1.105, 1.08, 1.05], even(8, 1.0, 0.62)[0:], even(16, 0.55, -0.95), even(12, -1.0, -1.56), even(12, -1.62, -2.2)]), np.concatenate([[1.125, 1.105, 1.05], even(8, 0.95, -0.95), even(7, -1.05, -1.5), even(5, -1.6, -2.2)]), [1.12, 1.03, 0.8, 0.42, -0.3, -1.05, -1.4, -1.7, -2.2])
    S = car.pick([0, 0.25, 0.5, 0.7, 0.82, 0.88, 0.92, 0.95, 0.975, 0.99, 1.0], [0, 0.4, 0.75, 0.9, 0.96, 1.0], [0, 0.6, 1])
    rows = []
    for x in X:
        r, q = [], []
        for s in S:
            w, y, t = top(x, s)
            e = 1 if s < 0.985 else 0.75 if s < 1 else 0.35
            r.append((x, y - t * (1 - e) / 2, mix(0.09, w, s)))
            q.append((x, y - t * (1 + e) / 2, mix(0.09, w, s) - (0.0015 if s == 1 else 0)))
        rows.append(r + q[::-1])
    car.loft("floor", rows, Z["carbon"])
    # plank under the middle, with metal skids
    if car.L < 2:
        car.loft("plank", [[(x, 0.032, 0), (x, 0.032, 0.148), (x, 0.036, 0.150), (x, 0.060, 0.150), (x, 0.060, 0)] for x in (1.02, 0.5, -0.4, -1.3, -1.78)], Z["satin"], angle=20)
        rows = [[(x, 0.050, 0), (x, 0.050, 0.9 * w), (x, 0.055, w), (x, 0.064, 0.98 * w), (x, y, 0.8 * w), (x, y, 0)] for x, w, y in ((1.145, 0.06, 0.066), (1.13, 0.16, 0.070), (1.08, 0.212, 0.074), (0.95, 0.235, 0.085), (0.75, 0.25, 0.12), (0.6, 0.255, 0.14))]
        car.loft("tray", rows, Z["carbon"])
    if car.L == 2:
        car.plate("fence", [[(mix(1.08, 0.42, u), mix(0.045, roof(mix(1.08, 0.42, u), 0.6) + 0.004, v), 0.55 + 0.2 * u) for v in (0, 1)] for u in even(2)], 0.007, Z["carbon"])
        car.plate("dwall", [[(x, mix(0.05, roof(x, 0.5) + 0.01, v), 0.535) for v in (0, 1)] for x in (-1.45, -1.8, -2.2)], 0.008, Z["carbon"])
        return
    # fences that split the air into the tunnels; the outer one is a big curved panel
    for k in range(car.pick(4, 2)):
        q = k if car.L == 0 else k * 3
        P = []
        for u in even(car.pick(12, 5)):
            x = mix(1.105 - 0.030 * q, 0.44 - 0.02 * q, u)
            z = 0.300 + 0.092 * q + (0.050 + 0.020 * q) * u + 0.045 * (1 - u) ** 2.5 * (q / 3)
            hi = roof(x, z) + 0.004
            P.append([(x + 0.05 * (1 - v) * (1 - u) ** 2 * -1, mix(0.042, hi, v), z + 0.030 * (1 - v) ** 2 * (0.4 + q / 3)) for v in car.pick([0, 0.08, 0.3, 0.6, 1.0], [0, 0.5, 1])])
        car.plate(f"fence{k}", P, 0.0065, Z["carbon"])
    # edge wing: a long slim flap outside the floor, on brackets
    xs = even(car.pick(26, 8), 0.40, -0.92)
    ew = []
    for i, x in enumerate(xs):
        u = i / (len(xs) - 1)
        w, y, _ = top(x, 1.0)
        rise = 0.018 + 0.020 * math.sin(PI * u)
        ew.append([(x, y - 0.006 + rise * v**1.4 + 0.004, w + 0.006 + (0.030 + 0.006 * math.sin(PI * u)) * v) for v in car.pick([0, 0.12, 0.45, 0.8, 1.0], [0, 1.0])])
    car.plate("edgewing", ew, 0.0045, Z["carbon"])
    # diffuser: side wall with a rolled lower edge, inner walls
    P = []
    for u in even(car.pick(12, 5)):
        x = mix(-1.40, -2.215, u)
        hi = roof(x, 0.5) + 0.022
        P.append([(x + 0.035 * (1 - v) * u**3, mix(0.046 + 0.055 * u**3, hi, v), 0.528 + 0.020 * (1 - v) ** 2 * u + 0.006 * u) for v in car.pick([0, 0.06, 0.3, 0.7, 1.0], [0, 1.0])])
    car.plate("dwall", P, 0.009, Z["carbon"])
    if car.L:
        return
    for z0 in (0.17, 0.35):
        P = []
        for u in even(8):
            x = mix(-1.50, -2.17, u)
            P.append([(x - 0.05 * (1 - v) * u, mix(0.052 + 0.150 * u * u, roof(x, z0) + 0.004, v), z0 + 0.03 * u) for v in even(3)])
        car.plate("dstrake", P, 0.0055, Z["carbon"])
    car.plate("dlip", [[(-2.196 - 0.012 * v, 0.350 + 0.024 * v, z) for v in (0, 0.5, 1)] for z in even(8, 0, 0.53)], 0.004, Z["carbon"])
    # brackets of the edge wing
    for x in (0.28, 0.06, -0.16, -0.38, -0.60, -0.80):
        w, y, _ = top(x, 1.0)
        car.plate("ebr", [[(x + dx, y + 0.002 + 0.016 * v, w - 0.012 + 0.030 * v) for v in (0, 0.5, 1)] for dx in (0.016, 0, -0.016)], 0.004, Z["metal"])
    # three slots cut into the edge ahead of the rear tyre, and the little fences around them
    for k in range(4):
        P = []
        for u in even(5):
            x = -1.02 - 0.062 * k - 0.10 * u
            w, y, _ = top(x, 1.0)
            P.append([(x, y - 0.004 + (0.030 + 0.036 * u) * v, w - 0.018 - 0.004 * k - 0.028 * u + 0.012 * v) for v in even(3)])
        car.plate("scallop", P, 0.0042, Z["carbon"])
    # stays
    for a, b in (((-0.98, 0.335, 0.50), (-1.00, 0.10, 0.735)), ((-1.50, 0.235, 0.40), (-1.52, 0.10, 0.535)), ((-1.98, 0.42, 0.10), (-2.06, 0.268, 0.44))):
        car.tube("stay", [a, b], 0.0042, 8, Z["metal"], caps=(False, False))


def tail(car):
    # gearbox and crash structure
    box = lambda x, y0, y1, w, r=0.3: [(x, y0, 0), (x, y0, w * (1 - r)), (x, y0 + (y1 - y0) * r * 0.5, w), (x, mix(y0, y1, 0.5), w * 1.03), (x, y1 - (y1 - y0) * r * 0.5, w), (x, y1, w * (1 - r)), (x, y1, 0)]
    rows = [box(-1.55, 0.13, 0.40, 0.11), box(-1.75, 0.16, 0.41, 0.095), box(-1.92, 0.21, 0.41, 0.080), box(-2.05, 0.255, 0.405, 0.068), box(-2.20, 0.280, 0.392, 0.056), box(-2.36, 0.292, 0.380, 0.048), box(-2.412, 0.294, 0.377, 0.046), box(-2.418, 0.298, 0.373, 0.042), box(-2.420, 0.335, 0.336, 0.002)]
    car.grid("crash", surf(rows, car.pick((3, 3), (1, 1), (0.6, 0.6)), v="first"), Z["carbon"], flip=True)
    # rain light: a dark frame around a red lens
    car.loft("lens", [[(x, 0.335 - a, 0), (x, 0.335 - a, b * 0.8), (x, 0.335 - a * 0.8, b), (x, 0.335 + a * 0.8, b), (x, 0.335 + a, b * 0.8), (x, 0.335 + a, 0)] for x, a, b in ((-2.40, 0.037, 0.033), (-2.434, 0.037, 0.033), (-2.440, 0.034, 0.030))], Z["light"], angle=30)
    if car.L < 2:
        n = car.pick(28, 12)
        ring = lambda x, y, r, z=0.0: [(x, y + math.sin(g) * r, z + math.cos(g) * r) for g in np.arange(n) / n * 2 * PI]
        pipe = [ring(-1.93, 0.428, 0.054), ring(-2.06, 0.440, 0.056), ring(-2.17, 0.457, 0.0575), ring(-2.235, 0.470, 0.0590), ring(-2.238, 0.4706, 0.0575), ring(-2.235, 0.470, 0.0555), ring(-2.12, 0.449, 0.054), ring(-1.98, 0.432, 0.053)]
        p = car.loft("exhaust", pipe, Z["metal"], caps=(False, True))
        p.mask = np.array([1.0 if i >= 5 * n else 0.0 for i in range(len(p.v))])
        if car.L == 0:
            for s in (1,):
                p = car.loft("wastegate", [ring(x, y, r, 0.072) for x, y, r in ((-1.95, 0.466, 0.0145), (-2.10, 0.486, 0.0145), (-2.19, 0.501, 0.0145), (-2.191, 0.501, 0.0125), (-2.10, 0.486, 0.0120))], Z["metal"], caps=(False, True))
                p.mask = np.array([1.0 if i >= 4 * n else 0.0 for i in range(len(p.v))])
            # tow eye and jack hook
            car.tube("jack", line([(-2.40, 0.292, 0.0), (-2.43, 0.275, 0), (-2.46, 0.268, 0), (-2.47, 0.285, 0)], 4), 0.006, 8, Z["metal"])
