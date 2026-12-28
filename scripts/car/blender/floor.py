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


# rain light: where its face stands, half its height and half its width; carlook.ts draws the lamps to these
LAMP = (-2.414, 0.334, 0.0460, 0.0365)


def tail(car):
    # gearbox and crash structure
    box = lambda x, y0, y1, w, r=0.3: [(x, y0, 0), (x, y0, w * (1 - r)), (x, y0 + (y1 - y0) * r * 0.5, w), (x, mix(y0, y1, 0.5), w * 1.03), (x, y1 - (y1 - y0) * r * 0.5, w), (x, y1, w * (1 - r)), (x, y1, 0)]
    rows = [box(-1.55, 0.13, 0.40, 0.11), box(-1.75, 0.16, 0.40, 0.095), box(-1.92, 0.205, 0.398, 0.082), box(-2.05, 0.245, 0.394, 0.072), box(-2.20, 0.268, 0.390, 0.061), box(-2.33, 0.278, 0.388, 0.053), box(-2.372, 0.280, 0.387, 0.051), box(-2.378, 0.283, 0.384, 0.047), box(-2.380, 0.333, 0.335, 0.002)]
    car.grid("crash", surf(rows, car.pick((3, 3), (1, 1), (0.6, 0.6)), v="first"), Z["carbon"], flip=True)
    # rain light: a deep black frame, rounded at the corners, with the lamps' glass set back in it. The lamps are drawn in carlook.ts
    m, X, Y = car.pick(9, 4, 2), LAMP[0], LAMP[1]
    half = lambda x, a, b, r: [(X + x, Y - a, 0.0)] + [(X + x, Y - a + r - r * math.cos(g), b - r + r * math.sin(g)) for g in even(m, 0, PI / 2)] + [(X + x, Y + a - r + r * math.sin(g), b - r + r * math.cos(g)) for g in even(m, 0, PI / 2)] + [(X + x, Y + a, 0.0)]
    a, b = LAMP[2] + 0.0085, LAMP[3] + 0.0085
    if car.L < 2:
        car.grid("lampbox", np.array([half(0.050, a - 0.004, b - 0.004, 0.012), half(0.044, a, b, 0.014), half(0.004, a, b, 0.014), half(0.0008, a - 0.0010, b - 0.0010, 0.0135), half(0.0, a - 0.0032, b - 0.0032, 0.012), half(0.0008, LAMP[2] + 0.001, LAMP[3] + 0.001, 0.0095), half(0.007, LAMP[2], LAMP[3], 0.009)]), Z["satin"], angle=50)
    car.loft("lens", [half(x, LAMP[2] * k, LAMP[3] * k, 0.009 * k) for x, k in (((0.03, 1.0), (0.0062, 1.0), (0.0044, 0.96), (0.0032, 0.80), (0.0024, 0.45)) if car.L < 2 else ((0.03, 1.12), (0.0, 1.12)))], Z["light"], angle=60)
    if car.L < 2:
        # exhaust: a thin pipe that leaves the car above the beam wing, with a collar where it comes out of the bodywork and a pipe of the turbo's on each side
        n = car.pick(40, 14)

        def pipe(name, path, r, z, collars=(), deep=0.12, wall=0.0016):
            # path: (x, y); each ring stands square to it
            P, rows, dark = line([(x, y, z) for x, y in path], car.pick(8, 2)), [], []
            round_ = np.arange(n) / n * 2 * PI if z else even(n // 2, -PI / 2, PI / 2)  # one in the middle of the car is drawn by halves
            D = np.gradient(P, axis=0)
            D /= np.linalg.norm(D, axis=1, keepdims=True)
            far = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])

            def ring(s, q, m):
                c, d = A(*[np.interp(s, far, P[:, k]) for k in range(3)]), A(*[np.interp(s, far, D[:, k]) for k in range(3)])
                up = np.cross(A(0, 0, 1), d)
                rows.append([c + up * math.sin(g) * q + A(0, 0, 1) * math.cos(g) * q for g in round_])
                dark.append(m)

            size = lambda s: float(np.interp(s / far[-1], [0, 1], r))
            marks = sorted({*[round(s, 5) for s in far[:-1]], *[round(far[-1] - k + e, 5) for k in collars for e in (-0.0075, -0.0060, 0.0060, 0.0075)]}) if car.L == 0 else far[:-1]
            for s in marks:
                ring(s, size(s) + (0.0022 if any(abs(s - far[-1] + k) < 0.0065 for k in collars) else 0.0), 0.0)
            e = far[-1]
            ring(e - 0.0016, size(e) + 0.0006, 0.0)
            ring(e, size(e) - 0.0002, 0.0)
            ring(e - 0.0002, size(e) - wall, 0.0)
            ring(e - 0.004, size(e) - wall - 0.0004, 0.25)
            for k in (0.030, 0.055, 0.085, 0.120, 0.160, 0.200):  # the inside keeps to the bend of the pipe
                if k <= deep:
                    ring(e - k, size(e - k) - wall - 0.0008, min(1.0, 0.62 + 0.38 * k / deep))
            if z:
                car.loft(name, rows, Z["metal"], caps=(False, True)).mask = np.repeat(dark, n)
            else:
                rows.append([np.mean([rows[-1][0], rows[-1][-1]], 0)] * len(round_))
                G = np.array(rows)
                G[:, [0, -1], 2] = 0
                car.grid(name, G, Z["metal"], mask=np.repeat([*dark, 1.0], len(round_)).reshape(len(rows), -1))

        pipe("exhaust", [(-1.90, 0.432), (-2.02, 0.444), (-2.14, 0.468), (-2.235, 0.495), (-2.292, 0.512)], (0.0530, 0.0605), 0.0, (0.052, 0.150), 0.20, 0.0019)
        if car.L == 0:
            pipe("wastegate", [(-1.90, 0.478), (-2.02, 0.500), (-2.13, 0.528), (-2.215, 0.552)], (0.0150, 0.0158), 0.0775, (0.030,), 0.10, 0.0012)
            # tow eye and jack hook
            car.tube("jack", line([(-2.34, 0.284, 0.0), (-2.37, 0.262, 0), (-2.40, 0.254, 0), (-2.418, 0.266, 0)], 4), 0.006, 8, Z["metal"], half=True)
