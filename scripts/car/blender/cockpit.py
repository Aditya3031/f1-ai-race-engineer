"""Halo, cockpit, steering wheel and driver: what is seen from the seat and from the camera over the engine."""
from bodywork import SHELL, hole
from lib import *
from solid import Shell, box, capsule, ellipsoid, outward, smax, smin

# the steering wheel's own space: u to the right, v up its face, w towards the driver
C, U, K = A(0.4, 0.578, 0.0), A(0.4078, 0.9131, 0.0), A(-0.9131, 0.4078, 0.0)
at = lambda u, v, w=0.0: C + A(0, 0, u) + U * v + K * w
wheel_space = lambda p: np.stack([p[:, 2], (p - C) @ U, (p - C) @ K], 1)
unit = lambda v: np.asarray(v, float) / np.linalg.norm(v)
# joints of the right arm: the drawing bends it there, see `rig` in carlook.ts
SHOULDER, ELBOW, WRIST = A(-0.120, 0.515, 0.185), A(0.142, 0.402, 0.196), at(0.137, -0.030, 0.066)
ARM = 7  # its number among the things that move
HEAD = A(0.0, 0.735, 0.0)

rng = np.random.default_rng(7)
_k, _f = rng.normal(size=(9, 3)), rng.uniform(0, 6.28, 9)
_k = _k / np.linalg.norm(_k, axis=1, keepdims=True) * np.repeat([13, 27, 55], 3)[:, None]
noise = lambda p: (np.sin(p @ _k.T + _f) * np.repeat([0.5, 0.33, 0.17], 3)).sum(1) / 1.6
ramp = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))


def put(car, name, shell, zones, kind=0, weight=None, half=True, smooth=3e-3):
    """A solid's pieces as parts of the car. zones: name of a piece -> (material, mask). Only the right half is kept."""
    if half:
        shell.clip("gone", lambda p: p[:, 2])
        keep = shell.Z != "gone"
        shell.T, shell.Z = shell.T[keep], shell.Z[keep]
    for z, (v, k, n) in shell.pieces(smooth).items():
        if half:
            mid = np.abs(v[:, 2]) < 2e-5
            v[mid, 2] = n[mid, 2] = 0
            n[mid] /= np.maximum(np.linalg.norm(n[mid], axis=1, keepdims=True), 1e-9)
        m, mask = zones[z]
        p = car.add(name, v, k.tolist(), Z[m], kind=kind, weight=np.zeros(len(v)) if weight is None else weight(v) if callable(weight) else np.full(len(v), float(weight)), mask=np.full(len(v), float(mask)))
        p.normals = n


def along(p, path):
    """Nearest place on a line of points: how far away, the place, its direction."""
    a, b = path[:-1], path[1:]
    d, best, where, way = b - a, np.full(len(p), 1e9), np.zeros_like(p), np.zeros_like(p)
    L = (d * d).sum(1)
    for i in range(len(a)):
        t = np.clip(((p - a[i]) @ d[i]) / L[i], 0, 1)
        q = a[i] + t[:, None] * d[i]
        r = ((p - q) ** 2).sum(1)
        m = r < best
        best[m], where[m] = r[m], q[m]
        prev, nxt = d[max(0, i - 1)], d[min(len(a) - 1, i + 1)]
        e0, e1 = unit(unit(prev) + unit(d[i])), unit(unit(d[i]) + unit(nxt))
        way[m] = e0 + (e1 - e0) * t[m, None]
    return np.sqrt(best), where, way / np.linalg.norm(way, axis=1, keepdims=True)


# ------------------------------------------------------------------ halo

HOOP = line([(-0.385, 0.640, 0.270), (-0.318, 0.722, 0.279), (-0.225, 0.783, 0.288), (-0.110, 0.824, 0.297), (0.030, 0.853, 0.302), (0.180, 0.873, 0.297), (0.330, 0.884, 0.281), (0.470, 0.889, 0.247), (0.595, 0.890, 0.188), (0.675, 0.890, 0.118), (0.716, 0.889, 0.050), (0.716, 0.889, -0.050), (0.675, 0.890, -0.118), (0.595, 0.890, -0.188)], 5)


def hoop(p):
    # a round bar; where it stands across the wind a fairing runs out behind it
    _, c, t = along(p, HOOP)
    q = p - c
    s = A(-1, -0.10, 0) - t * (t @ A(-1, -0.10, 0))[:, None]
    m = np.linalg.norm(s, axis=1)
    s /= np.maximum(m, 1e-6)[:, None]
    long = 0.004 + 0.052 * ramp(0.25, 1.0, m)
    k = np.clip((q * s).sum(1) / long, 0, 1)
    return np.linalg.norm(q - s * (k * long)[:, None], axis=1) - (0.0245 - 0.0165 * k * ramp(0.25, 1.0, m))


def halo(car):
    a, b = A(0.752, 0.880, 0), A(0.945, 0.585, 0)
    way = unit(b - a)
    side = A(way[1], -way[0], 0)

    def pylon(p):
        q = p - a
        t = np.clip(q @ way / np.linalg.norm(b - a), -0.1, 1.1)
        rx, rz = 0.040 + 0.012 * t, 0.0105 + 0.0045 * ramp(0.72, 1.05, t) + 0.006 * ramp(0.25, 0.0, t)
        x, y, z = (q @ side) / rx, (q @ way - np.clip(q @ way, 0, 0.352)) / rx, p[:, 2] / rz
        r = np.sqrt(x * x + y * y + z * z)
        return (r - 1) * rz

    def f(p):
        d = smin(hoop(p), pylon(p), 0.030)
        # where it is bolted to the car
        d = smin(d, box(p, (-0.352, 0.672, 0.274), (0.046, 0.026, 0.026), 0.012), 0.020)
        return smin(d, ellipsoid(p, (0.955, 0.588, 0), (0.090, 0.024, 0.026)), 0.030)

    s = Shell(f, (-0.44, 0.55, -0.012), (1.06, 0.93, 0.345), car.pick(0.0050, 0.0075, 0.011), car.pick(6800, 900, 230), "inside")
    # painted outside, black where it faces the driver
    if car.L < 2:
        s.clip("paint", lambda p: 0.10 - (outward(f, p) * (p - A(0.05, 0.60, 0)) / np.linalg.norm(p - A(0.05, 0.60, 0), axis=1, keepdims=True)).sum(1) + 0.9 * ramp(0.86, 0.80, p[:, 1]) * ramp(0.60, 0.72, p[:, 0]) * 0, ["inside"])
    else:
        s.Z[:] = "paint"
    put(car, "halo", s, dict(paint=("halo", 1), inside=("halo", 0)))
    if car.L == 0:
        for x, y, z in ((-0.372, 0.699, 0.262), (-0.332, 0.7005, 0.262), (-0.372, 0.699, 0.288), (-0.332, 0.7005, 0.288)):
            car.tube("bolt", [(x, y - 0.006, z), (x, y + 0.0015, z)], 0.0052, 8, Z["metal"], angle=30)


# ------------------------------------------------------------------ the hole one sits in

GO = [(0.2275 + 0.5722 * math.cos(g), g) for g in np.linspace(0.0, PI, 64)]
rim_y = lambda x: float(SHELL(x)[1] + SHELL(x)[4]) - 0.006


def edge(n, x0=0.7996, x1=-0.3446):
    """Points round the right half of the opening, from its front to its back, evenly spaced: x, z and the way outwards."""
    g = np.linspace(0, PI, 900)
    x = 0.2275 + 0.5721 * np.cos(g)
    z = np.array([hole(v) for v in x])
    z[0] = z[-1] = 0
    s = np.concatenate([[0], np.cumsum(np.hypot(np.diff(x), np.diff(z)))])
    pick = np.linspace(np.interp(-x0, -x, s), np.interp(-x1, -x, s), n)
    P = np.stack([np.interp(pick, s, x), np.interp(pick, s, z)], 1)
    T = np.stack([np.interp(pick, s, np.gradient(x, s)), np.interp(pick, s, np.gradient(z, s))], 1)
    N = np.stack([T[:, 1], -T[:, 0]], 1)
    return P, N / np.linalg.norm(N, axis=1, keepdims=True)


def tub(car):
    P, N = edge(car.pick(44, 18, 7))
    rows = []
    front = np.array([float(step(0.52, 0.78, x)) for x, _ in P])
    # depth below the edge, how far in from it, and how much further forward the front goes there
    for y, inn, fwd in car.pick([(0, 0, 0), (0.003, 0.004, 0), (0.010, 0.0065, 0), (0.030, 0.009, 0), (0.058, 0.012, 0), (0.066, 0.017, -0.012), (0.073, 0.019, -0.016), (0.080, 0.016, -0.006), (0.092, 0.012, 0.06), (0.14, 0.010, 0.22), (0.24, 0.02, 0.32), (0.36, 0.05, 0.34), (0.40, 0.10, 0.30)], [(0, 0, 0), (0.012, 0.007, 0), (0.07, 0.016, -0.01), (0.10, 0.012, 0.10), (0.30, 0.04, 0.3), (0.38, 0.10, 0.3)], [(0, 0, 0), (0.10, 0.01, 0), (0.22, 0.06, 0)]):
        q = P - N * inn
        q[:, 0] += fwd * front
        q[:, 1] = np.maximum(0, q[:, 1])
        q[[0, -1], 1] = 0
        rows.append([(x, rim_y(clamp(e[0], -0.345, 0.8)) - y, z) for (x, z), e in zip(q, P)])
    G = np.array(rows)
    if car.L == 0:
        G = np.concatenate([surf(G, (2, 1), us=None)[:, :], G[-1:]]) if False else G
    car.grid("tub", G, Z["tub"], angle=55)
    x = [q for q in even(car.pick(10, 4, 2), 0.90, -0.30)]
    car.grid("tubfloor", np.array([[(a, 0.262, z) for z in (0, 0.10, 0.20)] for a in x]), Z["tub"])
    if car.L < 2:
        # a bead of rubber on the edge
        car.tube("bead", [(p[0], rim_y(p[0]) + 0.0035, p[1]) for p in edge(car.pick(64, 20))[0]], 0.0042, car.pick(8, 4), Z["satin"], caps=(False, True), angle=80)


def lip(car):
    """The small screen that throws the wind over the driver's helmet."""
    if car.L == 2:
        return
    P, N = edge(car.pick(26, 10), x1=0.40)
    rows = []
    for (x, z), n in zip(P, N):
        h, w = 0.021 * float(step(0.40, 0.60, x)) + 0.001, float(step(0.40, 0.46, x)) + 0.06
        y = rim_y(x) + 0.004
        rows.append([(x + n[0] * (0.012 - 0.022 * v) * w, y + h * v, max(0, z + n[1] * (0.012 - 0.022 * v) * w)) for v in (0, 0.35, 0.7, 1.0)])
    rows[0] = [(x, y, 0) for x, y, _ in rows[0]]
    car.plate("lip", rows, 0.0028, Z["carbon"], bevel=0.5)


def pads(car):
    """The cushion round the helmet that is lifted out before the driver climbs out."""
    P, N = edge(car.pick(40, 14, 6), x0=0.315, x1=-0.3446)
    m = car.pick(26, 12, 6)
    rows = []
    for i, ((x, z), n) in enumerate(zip(P, N)):
        s = i / (len(P) - 1)
        end = float(step(0, 0.10, s))
        thick = (0.074 + 0.018 * float(step(0.55, 0.85, s))) * (0.80 + 0.20 * end)
        top = rim_y(x) + 0.004 + 0.016 * float(step(0.02, 0.30, s)) + 0.010 * float(step(0.5, 0.8, s))
        tall = 0.135 + 0.03 * float(step(0.4, 0.8, s))
        ring = []
        for g in np.arange(m) / m * 2 * PI:
            a, b = abs(math.cos(g)) ** (2 / 4.6) * math.copysign(1, math.cos(g)), abs(math.sin(g)) ** (2 / 4.6) * math.copysign(1, math.sin(g))
            inn = thick * (0.5 - 0.5 * a) + 0.004
            # the inner side leans away from the helmet at the top
            inn -= 0.020 * max(0, b) * max(0, -a)
            ring.append((x - n[0] * inn, top - tall * (0.5 - 0.5 * b), max(0, z - n[1] * inn)))
        rows.append(ring)
    if car.L < 2:
        c = np.mean(rows[0], 0)
        rows = [[tuple(mix(c, A(*q), k) + A(0.010 * (1 - k) ** 0.5, 0, 0)) for q in rows[0]] for k in (0.55, 0.85, 0.97)] + rows
    q = car.loft("pad", rows, Z["foam"], caps=(True, False), angle=50)
    # the lid's edge follows the same line of corners all the way round
    lid = [1.0 if math.sin(g) > 0.18 else 0.0 for g in np.arange(m) / m * 2 * PI]
    q.mask[:len(rows) * m] = np.tile(lid, len(rows))
    if car.L == 0:  # pins that hold it
        x, z = P[2]
        for a, b, r, m in ((0.004, 0.0080, 0.0075, "satin"), (0.0075, 0.0105, 0.0046, "metal")):
            car.tube("pin", [(x, rim_y(x) + a, z - 0.038), (x, rim_y(x) + b, z - 0.038)], r, 18, Z[m], angle=30)


# ------------------------------------------------------------------ steering wheel

def flat(q, O):
    """Signed distance in a plane from a closed line of points."""
    d, inside = np.full(len(q), 1e9), np.zeros(len(q), bool)
    for a, b in zip(O, np.roll(O, -1, 0)):
        e, w = b - a, q - a
        t = np.clip(w @ e / (e @ e), 0, 1)
        d = np.minimum(d, ((w - t[:, None] * e) ** 2).sum(1))
        up = (a[1] > q[:, 1]) != (b[1] > q[:, 1])
        with np.errstate(divide="ignore", invalid="ignore"):
            inside ^= up & (q[:, 0] < (b[0] - a[0]) * (q[:, 1] - a[1]) / (b[1] - a[1]) + a[0])
    return np.sqrt(d) * np.where(inside, -1, 1)


FACE = line([(0.0, 0.0705), (0.035, 0.0710), (0.072, 0.0700), (0.099, 0.0650), (0.114, 0.0510), (0.110, 0.0330), (0.0985, 0.0150), (0.0935, -0.008), (0.0905, -0.032), (0.0835, -0.054), (0.0690, -0.071), (0.0460, -0.081), (0.020, -0.0845), (0.0, -0.0850)], 3)
FACE = np.concatenate([FACE, FACE[::-1][1:-1] * (-1, 1)])
GRIP = [(0.112, 0.055, 0.000), (0.1275, 0.040, 0.002), (0.1335, 0.014, 0.004), (0.1335, -0.016, 0.004), (0.1300, -0.040, 0.002), (0.1255, -0.056, -0.001)]
SCREEN, LEDS = (0.0, 0.0245, 0.0505, 0.0265), (0.0, 0.0600, 0.0675, 0.0045)  # middle and half sizes


def wheel_body(p):
    q = wheel_space(p)
    m = q * (1, 1, 1)
    m[:, 0] = np.abs(m[:, 0])
    w = q[:, 2]
    d = smax(flat(q[:, :2], FACE), np.abs(w + 0.001 + 0.05 * q[:, 0] ** 2) - 0.0105, 0.006)
    # hood over the lamps, frame round the display
    d = smin(d, box(q, (LEDS[0], LEDS[1] + 0.001, 0.0105), (LEDS[2] + 0.006, 0.0082, 0.0045), 0.003), 0.003)
    d = smin(d, box(q, (SCREEN[0], SCREEN[1], 0.0095), (SCREEN[2] + 0.0045, SCREEN[3] + 0.0040, 0.0035), 0.002), 0.002)
    d = smax(d, -box(q, (LEDS[0], LEDS[1], 0.0165), (LEDS[2], LEDS[3], 0.0030), 0.0008), 0.0008)
    d = smax(d, -box(q, (SCREEN[0], SCREEN[1], 0.0150), (SCREEN[2], SCREEN[3], 0.0032), 0.0008), 0.0008)
    g = np.full(len(p), 1e9)
    for a, b in zip(GRIP, GRIP[1:]):
        g = np.minimum(g, capsule(m * (1, 1, 0.88), A(*a) * (1, 1, 0.88), A(*b) * (1, 1, 0.88), 0.0158))
    g += 0.0012 * np.cos(m[:, 1] / 0.0205 * 2 * PI + 0.6) * ramp(0.004, -0.010, w)  # hollows for the fingers at the back
    return smin(d, g, 0.009)


def knob(car, u, v, r, h, zone, mask=0.0, n=20, w0=0.008, ribs=0, top=0.8, lean=0.0):
    """A round thing standing on the wheel's face. ribs: teeth round its side."""
    rows = []
    for k, w in ((1.0, 0), (1.0, h * 0.72), (0.93, h * 0.94), (top, h)):
        rows.append([at(u + math.cos(g) * r * k * (1 + (0.075 if ribs and i % 2 else 0) * (w < h * 0.9)), v + math.sin(g) * r * k * (1 + (0.075 if ribs and i % 2 else 0) * (w < h * 0.9)), w0 + w) for i, g in enumerate(np.arange(n) / n * 2 * PI)])
    p = car.loft("knob", rows, Z[zone], caps=(False, True), kind=3, angle=32)
    p.weight[:], p.mask[:] = 1, mask
    if abs(u) < 1e-6:  # in the middle: only the half that is not mirrored
        keep = [q for q in p.f if np.mean([p.v[i][2] for i in q]) > -1e-4]
        p.f = [q for q in keep if len(q) == 4 and min(p.v[i][2] for i in q) > -1e-4]
        c, half = at(u, v, w0 + h), [q for q in rows[-1] if q[2] > -1e-4]
        half.sort(key=lambda q: math.atan2((q - C) @ U - v, q[2]))
        t = car.add("knob", np.array([c] + half), [[0, i, i + 1] for i in range(1, len(half))], Z[zone], kind=3, weight=np.ones(len(half) + 1), mask=np.full(len(half) + 1, mask), angle=32)
        if np.cross(t.v[1] - c, t.v[2] - c) @ K < 0:
            t.f = [q[::-1] for q in t.f]
    return p


# colours of knobs, in the order of `KNOB` in carlook.ts
RED, YELLOW, GREEN, BLUE, WHITE, ORANGE, GREY, BLACK = [(i + 0.5) / 8 for i in range(8)]


def steering_wheel(car):
    if car.L == 2:
        return
    s = Shell(wheel_body, (0.36, 0.48, -0.006), (0.47, 0.67, 0.158), car.pick(0.0014, 0.0040), car.pick(7000, 420), "face")
    g = lambda p: wheel_space(p)
    inbox = lambda r, d: lambda p: np.maximum(np.maximum(np.abs(g(p)[:, 0] - r[0]) - r[2], np.abs(g(p)[:, 1] - r[1]) - r[3]) + d, 0.0098 - g(p)[:, 2] - 0.05 * g(p)[:, 0] ** 2 * 0)
    s.clip("grip", lambda p: 0.1045 + 0.012 * ramp(0.02, 0.06, g(p)[:, 1]) - np.abs(g(p)[:, 0]) - 0.10 * np.maximum(0, -g(p)[:, 1] - 0.03))
    if car.L == 0:
        s.clip("screen", inbox(SCREEN, 0.0004), ["face"])
        s.clip("screen", inbox(LEDS, 0.0004), ["face"])
    else:
        s.clip("screen", lambda p: np.maximum(np.maximum(np.abs(g(p)[:, 0]) - 0.0505, np.abs(g(p)[:, 1] - 0.034) - 0.036), 0.006 - g(p)[:, 2]), ["face"])
    put(car, "steer", s, dict(face=("face", 0), grip=("grip", 0), screen=("screen", 0)), kind=3, weight=1.0, smooth=1.2e-3)
    if car.L:
        return
    # buttons in their collars, turning knobs, thumb wheels
    for u, v, c in ((0.0635, 0.0455, RED), (0.0635, 0.0255, GREEN), (0.0645, 0.0060, BLUE), (0.0830, 0.0480, YELLOW), (0.0825, 0.0270, WHITE), (0.0800, 0.0055, ORANGE), (0.0745, -0.0140, GREY), (0.0215, -0.0180, YELLOW), (0.0700, -0.0560, BLACK), (0.0215, -0.0740, RED)):
        knob(car, u, v, 0.0073, 0.0036, "satin", 0, 18, 0.0075, top=0.90)
        knob(car, u, v, 0.0053, 0.0072, "button", c, 16, 0.0075, top=0.72)
    for u, v, r in ((0.0, -0.0465, 0.0138), (0.0455, -0.0380, 0.0118)):
        knob(car, u, v, r + 0.0030, 0.0020, "satin", 0, 28, 0.0085, top=0.94)
        knob(car, u, v, r, 0.0150, "button", BLACK, 36, 0.0085, ribs=1, top=0.80)
        # the mark that shows where it stands
        a = 0.0 if u == 0 else 0.7
        d = A(math.sin(a), math.cos(a))
        q = [at(u + d[0] * r * k + e * d[1] * 0.0011, v + d[1] * r * k - e * d[0] * 0.0011, 0.0085 + 0.0153) for k in (0.15, 0.80) for e in ((0, 1) if u == 0 else (-1, 1))]
        m = car.add("mark", np.array(q), [[0, 1, 3, 2]], Z["button"], kind=3, weight=np.ones(4), mask=np.full(4, WHITE))
        if np.cross(m.v[1] - m.v[0], m.v[3] - m.v[0]) @ K < 0:
            m.f = [[2, 3, 1, 0]]
    rows = []
    for u, k in ((0.0925, 0.86), (0.0935, 1.0), (0.1010, 1.0), (0.1020, 0.86)):
        rows.append([at(u, 0.0385 + math.cos(g) * 0.0098 * k * (1 + 0.07 * (i % 2)), 0.0075 + math.sin(g) * 0.0098 * k * (1 + 0.07 * (i % 2))) for i, g in enumerate(np.arange(30) / 30 * 2 * PI)])
    t = car.loft("thumb", rows, Z["button"], kind=3, angle=30)
    t.weight[:], t.mask[:] = 1, ORANGE
    for f in (0, 1):  # paddles behind it: gears above, clutch below
        a, b, c, d = ((0.046, 0.118, -0.018, 0.044), (0.050, 0.104, -0.080, -0.050))[f]
        G = [[at(mix(a, b, i / 6), mix(c, d, j / 4) + 0.006 * (i / 6) * (1 - f), -0.030 - 0.012 * f + 0.010 * (i / 6) ** 2) for j in range(5)] for i in range(7)]
        car.plate("paddle", G, 0.0032, Z["carbon"], kind=3, weight=np.ones(70))
    n = 24
    ring = lambda r, w: [at(math.cos(g) * r, math.sin(g) * r, w) for g in np.arange(n) / n * 2 * PI]
    for name, z, prof in (("release", "metal", [(0.030, -0.0105), (0.030, -0.020), (0.035, -0.021), (0.035, -0.029), (0.030, -0.030), (0.029, -0.044)]), ("column", "satin", [(0.024, -0.044), (0.0215, -0.052), (0.0205, -0.12), (0.0205, -0.36)])):
        p = car.loft(name, [ring(*q) for q in prof], Z[z], caps=(False, False), kind=3, angle=30)
        p.weight[:] = 1
        p.f = [q for q in p.f if min(p.v[i][2] for i in q) > -1e-6]


# ------------------------------------------------------------------ driver

FORE = unit(WRIST - ELBOW)


def bones(p):
    """0 at the shoulder, 0.5 at the elbow, 0.8 at the wrist, 1 where the hand holds the wheel."""
    a, b = np.linalg.norm(ELBOW - SHOULDER), np.linalg.norm(WRIST - ELBOW)
    d0, d1 = (ELBOW - SHOULDER) / a, FORE
    bend = unit(d0 + d1)
    e = (p - ELBOW) @ bend
    up, low = (p - SHOULDER) @ d0 / a, (p - ELBOW) @ d1 / b
    t = np.where(e < 0, 0.5 * np.clip(up, 0, 1), 0.5 + 0.3 * np.clip(low, 0, 1))
    t = np.where(np.abs(e) < 0.045, 0.5 + np.clip(e / 0.045, -1, 1) * 0.07 + 0 * t, t)
    return t


def glove_sdf(p):
    q = wheel_space(p)
    # round the grip: `ang` from the driver's side outwards, to the back, and round to the middle
    ring = lambda ang, v, r: A(0.1325 + r * math.sin(math.radians(ang)), v, 0.004 + r * 0.93 * math.cos(math.radians(ang)))
    wrist = wheel_space(WRIST[None])[0]
    d = np.full(len(p), 1e9)
    for v0, v1, v2, long, r in ((0.030, 0.0275, 0.024, 1.0, 0.0108), (0.0095, 0.0060, 0.0030, 1.05, 0.0110), (-0.0115, -0.0155, -0.0180, 1.0, 0.0107), (-0.0315, -0.0355, -0.0370, 0.86, 0.0098)):
        a0 = 66
        J = [ring(a0, v0, 0.0350), ring(a0 + 62 * long, v1, 0.0290), ring(a0 + 118 * long, v2, 0.0270), ring(a0 + 166 * long, v2, 0.0258)]
        g = np.minimum(np.minimum(capsule(q, J[0], J[1], r * 1.06, r), capsule(q, J[1], J[2], r, r * 0.95)), capsule(q, J[2], J[3], r * 0.95, r * 0.86))
        root = mix(wrist, J[0], 0.26) + A(0, 0.35 * (v0 - wrist[1]) * 0.6, 0)
        g = smin(g, capsule(q, root, J[0], 0.0150, r * 1.22), 0.010)  # back of the hand
        d = smin(d, g, 0.0055)
    # the heel of the hand, the thumb over the front of the grip
    d = smin(d, ellipsoid(q, mix(wrist, ring(30, -0.010, 0.034), 0.45), (0.026, 0.031, 0.026)), 0.018)
    T = [mix(wrist, ring(8, 0.012, 0.036), 0.42), ring(2, 0.0145, 0.0365), ring(-12, 0.0385, 0.0300), ring(-30, 0.0560, 0.0262)]
    g = np.minimum(np.minimum(capsule(q, T[0], T[1], 0.0190, 0.0148), capsule(q, T[1], T[2], 0.0142, 0.0118)), capsule(q, T[2], T[3], 0.0118, 0.0098))
    d = smin(d, g, 0.012)
    # wrist and cuff
    d = smin(d, capsule(p, WRIST - FORE * 0.012, WRIST + FORE * 0.020, 0.0285, 0.0270), 0.016)
    cuff = smax(capsule(p, WRIST - FORE * 0.095, WRIST - FORE * 0.004, 0.0450, 0.0312), -((p - WRIST) @ FORE + 0.082), 0.004)
    d = smin(d, cuff, 0.010)
    n = noise(p * 1.7)
    near = np.exp(-(((p - WRIST) @ FORE + 0.004) / 0.030) ** 2)
    wrinkle = np.abs(np.sin(PI * (((p - WRIST) @ FORE) / 0.0125 + 0.9 * n))) ** 0.8 - 0.6
    return d - 0.0016 * near * wrinkle - 0.0006 * n


def sleeve_sdf(p):
    a, b, c = SHOULDER, ELBOW, WRIST - FORE * 0.045
    d = smin(capsule(p, a, b, 0.066, 0.051), capsule(p, b, c, 0.050, 0.0330), 0.022)
    n = noise(p)
    out = np.zeros(len(p))
    for at_, way, reach, wave, much in ((b, unit(unit(b - a) + FORE), 0.085, 0.030, 1.0), (mix(b, c, 0.62), FORE, 0.075, 0.026, 0.75), (mix(a, b, 0.35), unit(b - a), 0.08, 0.036, 0.8)):
        q = p - at_
        near = np.exp(-(np.linalg.norm(q, axis=1) / reach) ** 2)
        side = q @ unit(np.cross(way, (0.3, 0.9, 0.2)))
        out += much * near * (np.abs(np.sin(PI * (q @ way / wave + 0.9 * n + 0.6 * side / reach))) ** 0.75 - 0.60)
    return d - (0.0075 * out + 0.0022 * n) * ramp(-0.085, -0.130, (p - WRIST) @ FORE)


def torso_sdf(p):
    q = p * (1, 1, 0.72)
    d = smin(capsule(q, (-0.125, 0.415, 0), (0.085, 0.285, 0), 0.128, 0.118), capsule(q, (0.085, 0.285, 0), (0.30, 0.215, 0), 0.118, 0.10), 0.05)
    d = smin(d, capsule(p, SHOULDER * (1, 1, -1) + A(0, -0.004, 0.01), SHOULDER + A(0, -0.004, -0.01), 0.066), 0.05)
    n = noise(p)
    return d - 0.0030 * n - 0.0040 * (np.abs(np.sin(PI * (p @ unit((0.7, -0.5, 0.25)) / 0.055 + 1.1 * n))) ** 0.8 - 0.6)


def strap(p, half=0.0215):
    """Less than 0 on the shoulder belts: distance from their middle line, seen from in front and above."""
    x, z = p[:, 0], np.abs(p[:, 2])
    mid = 0.020 + 0.066 * ramp(0.18, -0.06, x)
    return np.abs(z - mid) - half


def chest_sdf(p):
    d = torso_sdf(p)
    b = strap(p)
    d = d - 0.0045 * ramp(0.0015, -0.0015, b) * (p[:, 0] < 0.17)
    buckle = np.linalg.norm((p - A(0.165, 0.372, 0)) * (1, 1, 1) - 0, axis=1)
    return d


def yoke_sdf(p):
    """What rests on the shoulders and holds the helmet back in a crash."""
    z = np.abs(p[:, 2])
    q = np.stack([p[:, 0], p[:, 1], z], 1)
    P = line([(-0.150, 0.600, 0.092), (-0.095, 0.586, 0.091), (-0.040, 0.560, 0.088), (0.010, 0.522, 0.084), (0.056, 0.482, 0.079)], 3) * (1, 1, 0.62)
    arm = np.min([capsule(q * (1, 1, 0.62), a, b, 0.0140) for a, b in zip(P, P[1:])], 0)
    back = capsule(q * (1, 0.6, 1), A(-0.158, 0.640 * 0.6, 0.0), A(-0.140, 0.612 * 0.6, 0.092), 0.0155)
    return smin(arm, back, 0.03)


def driver(car):
    if car.L == 2:
        s = Shell(lambda p: np.minimum(torso_sdf(p), sleeve_sdf(p)), (-0.22, 0.28, -0.02), (0.36, 0.62, 0.27), 0.016, 110, "suit")
        put(car, "torso", s, dict(suit=("suit", 0)))
        return
    fine = car.L == 0
    s = Shell(sleeve_sdf, np.minimum(SHOULDER, WRIST) - 0.09, np.maximum(ELBOW, WRIST) + 0.09, (0.0045, 0.009)[car.L], (4200, 300)[car.L], "suit")
    if fine:  # a band of the second colour round the upper arm
        s.clip("band", lambda p: np.abs((p - mix(SHOULDER, ELBOW, 0.42)) @ unit(ELBOW - SHOULDER)) - 0.016)
    put(car, "arm", s, dict(suit=("suit", 0), band=("suit", 1)), kind=ARM, weight=bones, half=False, smooth=4e-3)
    s = Shell(glove_sdf, at(0.10, -0.08, -0.05) * (1, 1, 1) - A(0.14, 0.09, 0.01), at(0.17, 0.08, 0.05) + A(0.05, 0.03, 0.03), (0.0021, 0.0050)[car.L], (6400, 420)[car.L], "glove")
    if fine:
        s.clip("hem", lambda p: (p - WRIST) @ FORE + 0.074)
        s.clip("palm", lambda p: wheel_body(p) - 0.0125, ["glove"])
    hand = lambda p: 0.8 + 0.2 * ramp(-0.030, 0.022, (p - WRIST) @ FORE)
    put(car, "glove", s, dict(glove=("glove", 0.5 if fine else 0.25), hem=("glove", 0), palm=("glove", 0)), kind=ARM, weight=hand, half=False, smooth=1.6e-3)
    s = Shell(chest_sdf if fine else torso_sdf, (-0.27, 0.10, -0.02), (0.42, 0.62, 0.28), (0.0060, 0.013)[car.L], (4200, 260)[car.L], "suit")
    if fine:
        s.clip("belt", lambda p: np.maximum(strap(p, 0.0212), p[:, 0] - 0.17))
    put(car, "torso", s, dict(suit=("suit", 0), belt=("belt", 0)), smooth=3e-3)
    # legs, up to where they vanish below the dashboard
    s = Shell(lambda p: smin(capsule(p, (0.24, 0.245, 0.095), (0.66, 0.412, 0.118), 0.082, 0.060), capsule(p, (0.66, 0.412, 0.118), (1.10, 0.30, 0.105), 0.060, 0.050), 0.03) - 0.0035 * noise(p), (0.10, 0.14, -0.01), (1.20, 0.52, 0.22), (0.009, 0.016)[car.L], (1100, 90)[car.L], "suit")
    put(car, "leg", s, dict(suit=("suit", 0)), smooth=5e-3)
    if not fine:
        return
    s = Shell(yoke_sdf, (-0.20, 0.44, -0.01), (0.09, 0.70, 0.13), 0.0035, 2200, "carbon")
    put(car, "yoke", s, dict(carbon=("carbon", 0)))
    # buckle, tethers from the yoke to the helmet
    c = A(0.168, 0.374, 0)
    n = outward(torso_sdf, c[None])[0]
    e = unit(np.cross(n, A(0, 0, 1)))
    rows = [[c + n * h + A(0, 0, math.cos(g) * r) + e * math.sin(g) * r for g in np.linspace(-PI / 2, PI / 2, 12)] for r, h in ((0.034, -0.01), (0.034, 0.010), (0.030, 0.014), (0.014, 0.0145), (0.013, 0.019), (0.0, 0.019))]
    car.grid("buckle", np.array(rows), Z["metal"], angle=35)
    car.tube("tether", line([(-0.115, 0.628, 0.096), (-0.095, 0.660, 0.112), (-0.060, 0.690, 0.126)], 3), 0.0045, 6, Z["belt"], flat=(2.0, 0.6))


def helmet_extras(car):
    """Ducts, spoiler and hinges on the helmet that was there before."""
    if car.L:
        return
    at_ = lambda p: dict(kind=4, weight=np.ones(p))
    # a lip along the back of the crown
    rows = []
    for g in np.linspace(0, 1.0, 12):
        z = 0.074 * math.sin(g * PI / 2)
        x = -0.128 + 0.030 * (1 - math.cos(g * PI / 2))
        y = 0.822 - 0.020 * g * g
        rows.append([(x + 0.018 - 0.034 * v, y - 0.012 + 0.016 * v ** 1.4, z) for v in (0, 0.4, 0.8, 1.0)])
    car.plate("spoiler", rows, 0.003, Z["carbon"], kind=4, weight=np.ones(12 * 4 * 2))
    # hinge of the visor
    ring = [[(0.012 + math.cos(g) * r, 0.752 + math.sin(g) * r, z) for g in np.arange(20) / 20 * 2 * PI] for r, z in ((0.0165, 0.122), (0.0165, 0.1345), (0.0135, 0.1372), (0.006, 0.1378))]
    p = car.loft("hinge", ring, Z["satin"], caps=(False, True), kind=4, angle=35)
    p.weight[:] = 1


def cockpit(car):
    halo(car)
    tub(car)
    lip(car)
    pads(car)
    steering_wheel(car)
    driver(car)
    helmet_extras(car)
