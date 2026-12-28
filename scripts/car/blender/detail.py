"""Mirrors, cameras, aerials, cooling slats, halo fairing: the small things that make it look real."""
from lib import *


def mirrors(car):
    c = A(0.735, 0.752, 0.585)
    se = lambda a, b, n, g: (abs(math.cos(g)) ** (2 / n) * a * math.copysign(1, math.cos(g)), abs(math.sin(g)) ** (2 / n) * b * math.copysign(1, math.sin(g)))
    m = car.pick(24, 12, 8)
    rows = []
    # x, half height, half width, squareness
    for x, a, b, n in car.pick([(0.085, 0.004, 0.012, 2.2), (0.080, 0.015, 0.045, 2.4), (0.066, 0.025, 0.074, 2.7), (0.040, 0.0325, 0.096, 3.2), (0.008, 0.0365, 0.1065, 3.8), (-0.030, 0.0375, 0.109, 4.2), (-0.058, 0.037, 0.1085, 4.4), (-0.061, 0.0355, 0.107, 4.4), (-0.058, 0.0335, 0.105, 4.4), (-0.046, 0.0325, 0.104, 4.4)], [(0.082, 0.010, 0.03, 2.4), (0.040, 0.0325, 0.096, 3.2), (-0.058, 0.037, 0.1085, 4.4), (-0.050, 0.033, 0.105, 4.4)], [(0.07, 0.02, 0.06, 2.4), (-0.058, 0.037, 0.108, 4.4)]):
        rows.append([c + A(x + 0.030 * (z / 0.11) * 0.6 - 0.02 * abs(z / 0.11) ** 2, y + 0.006 * (z / 0.11), z) for y, z in (se(a, b, n, g) for g in np.arange(m) / m * 2 * PI)])
    car.loft("mirror", rows, Z["paint"], caps=(True, car.L == 2), angle=50)
    if car.L < 2:
        x = -0.047
        ring = [c + A(x + 0.030 * (z / 0.11) * 0.6 - 0.02 * abs(z / 0.11) ** 2, y + 0.006 * (z / 0.11), z) for y, z in (se(0.0326, 0.1041, 4.4, g) for g in np.arange(m) / m * 2 * PI)]
        mid = np.mean(ring, 0)
        G = np.array([ring, [mix(p, mid, 0.5) for p in ring], [mid] * m])
        p = car.grid("glass", G, Z["glass"], ring=True)
        if sum(np.cross(p.v[q[1]] - p.v[q[0]], p.v[q[2]] - p.v[q[0]])[0] for q in p.f) > 0:
            p.f = [q[::-1] for q in p.f]
        st = lambda n, a, b, w0, w1, t=0.2: car.wing(n, [A(*a) + (A(*b) - A(*a)) * v + A(mix(w0, w1, v) * 0.45, 0, 0) for v in even(car.pick(4, 1))], [A(*a) + (A(*b) - A(*a)) * v - A(mix(w0, w1, v) * 0.55, 0, 0) for v in even(car.pick(4, 1))], Z["carbon"], camber=0, thick=t, n=car.pick(8, 4))
        st("mstay1", (0.80, 0.640, 0.292), (0.752, 0.742, 0.500), 0.075, 0.052, 0.13)
        st("mstay2", (0.660, 0.640, 0.560), (0.722, 0.722, 0.592), 0.060, 0.048, 0.13)


def onboard(car):
    """Camera on the roll hoop, camera pods on the nose, aerials."""
    sect = lambda x, a, b, y, n=3.0: [(x, y + math.copysign(abs(math.cos(g)) ** (2 / n), math.cos(g)) * a, math.copysign(abs(math.sin(g)) ** (2 / n), math.sin(g)) * b) for g in even(car.pick(14, 7, 4), 0, PI)]
    Y = 1.028
    rows = [sect(x, a, b, Y) for x, a, b in ((-0.322, 0.001, 0.09), (-0.323, 0.010, 0.106), (-0.332, 0.0175, 0.1165), (-0.362, 0.0215, 0.121), (-0.410, 0.0205, 0.120), (-0.455, 0.0135, 0.112), (-0.478, 0.0055, 0.103), (-0.480, 0.001, 0.09))]
    p = car.grid("tcam", np.array(rows), Z["tcam"])
    if np.sum([np.cross(p.v[q[1]] - p.v[q[0]], p.v[q[2]] - p.v[q[0]]) @ (p.v[q].mean(0) - A(-0.4, Y, 0)) for q in p.f]) < 0:
        p.f = [q[::-1] for q in p.f]
    right_half(car.wing("tstalk", [(-0.340 - 0.02 * v, mix(0.965, 1.020, v), 0) for v in (0, 0.5, 1)], [(-0.475 + 0.0 * v, mix(0.965, 1.020, v), 0) for v in (0, 0.5, 1)], Z["carbon"], camber=0, thick=0.26, n=car.pick(8, 4, 2)))
    if car.L == 2:
        return
    # nose camera pods
    rows = []
    for x, a, b in ((2.505, 0.003, 0.004), (2.500, 0.012, 0.018), (2.480, 0.019, 0.030), (2.440, 0.0215, 0.034), (2.390, 0.018, 0.029), (2.345, 0.010, 0.017), (2.325, 0.002, 0.004)):
        m = car.pick(16, 8)
        rows.append([(x, 0.372 + 0.03 * (2.42 - x) + a * math.sin(g), 0.131 - 0.02 * (x - 2.42) + b * math.cos(g)) for g in np.arange(m) / m * 2 * PI])
    car.loft("nosecam", rows, Z["satin"], angle=60)
    if car.L:
        return
    car.tube("pitot", line([(2.02, 0.485, 0), (2.024, 0.535, 0), (2.030, 0.572, 0), (2.055, 0.582, 0), (2.085, 0.583, 0), (2.135, 0.583, 0)], 4), lambda t: 0.0058 - 0.0028 * t, 8, Z["metal"], half=True)
    for x, y, h in ((1.19, 0.615, 0.075), (1.09, 0.625, 0.055)):
        car.tube("aerial", [(x, y, 0), (x - 0.006, y + h * 0.5, 0), (x - 0.014, y + h, 0)], lambda t: 0.0052 - 0.0032 * t, 6, Z["satin"], half=True)


def at(P, f, x):
    """The point of a skin [front to back][round] at a share f of the way round, at length x."""
    j = f * (P.shape[1] - 1)
    a, k = j - int(j), int(j)
    c = P[:, k] * (1 - a) + P[:, min(k + 1, P.shape[1] - 1)] * a
    return A(*[np.interp(-x, -c[:, 0], c[:, i]) for i in range(3)])


def slats(car, P, spots, length, width, along, out, high=0.0095):
    """Cooling gills: lips raised out of the skin, dark behind."""
    n, m = P.shape[:2]
    du, dv = np.gradient(P, axis=0), np.gradient(P, axis=1)
    N = np.cross(du, dv)
    N /= np.maximum(1e-9, np.linalg.norm(N, axis=2, keepdims=True))
    flat, F = P.reshape(-1, 3), N.reshape(-1, 3)

    def on(p):
        d = ((flat - p) ** 2).sum(1)
        k = np.argpartition(d, 6)[:6]
        w = 1 / (d[k] + 1e-7)
        w /= w.sum()
        nn = (F[k] * w[:, None]).sum(0)
        nn /= np.linalg.norm(nn)
        if nn @ out < 0:
            nn = -nn
        o = (flat[k] * w[:, None]).sum(0)
        return p - nn * ((p - o) @ nn), nn

    for c in spots:
        c, nn = on(A(*c))
        t = A(*along) - nn * (A(*along) @ nn)
        t /= np.linalg.norm(t)
        s = np.cross(nn, t)
        G, D = [], []
        us, vs = (0, 0.25, 0.55, 0.85, 1.0), (0, 0.06, 0.2, 0.5, 0.8, 0.94, 1.0)
        for u in us:
            row = []
            for v in vs:
                p, k = on(c + t * (u - 0.5) * length + s * (v - 0.5) * width * (1 - 0.10 * u))
                e = min(1, v / 0.14, (1 - v) / 0.14)
                row.append(p + k * (high * float(step(0, 1, u)) * float(step(0, 1, e)) + (0.0002 if u else -0.0015)))
            G.append(row)
        for v, top in zip(vs, G[-1]):
            p, k = on(c + t * 0.5 * length + s * (v - 0.5) * width * 0.9)
            D.append([top, p - k * 0.001])
        g = car.grid("slat", np.array(G), Z["paint"], angle=50)
        d = car.grid("slatgap", np.array(D), Z["paint"], mask=np.ones((len(D), 2)))
        for p, want in ((g, nn), (d, t)):
            if sum(np.cross(p.v[q[1]] - p.v[q[0]], p.v[q[2]] - p.v[q[0]]) @ want for q in p.f) < 0:
                p.f = [q[::-1] for q in p.f]


def gills(car):
    if car.L:
        return
    k = car.pod[:, :, 0].argmax(0).max()
    pod, cov = car.pod[k + 2:], car.cover[: car.cover[:, 0, 0].argmin()]
    # two rows on the deck of the sidepod
    slats(car, pod, [at(pod, 0.625, -0.02 - 0.064 * i) for i in range(10)], 0.044, 0.092, (-1, -0.25, -0.05), A(0, 1, 0))
    slats(car, pod, [at(pod, 0.745, -0.10 - 0.064 * i) for i in range(8)], 0.044, 0.078, (-1, -0.25, -0.05), A(0, 1, 0))
    # a row up the side of the engine cover
    slats(car, cov, [at(cov, 0.50, -0.74 - 0.052 * i) for i in range(8)], 0.036, 0.110 , (-1, -0.35, 0), A(0, 0.4, 1))


def details(car):
    mirrors(car)
    onboard(car)
    gills(car)
