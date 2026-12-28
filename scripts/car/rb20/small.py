"""Mirrors, cameras, aerials, intakes, lights, ducts behind the openings, jack points, screws, panel joints."""
from kit import *
import body


def rbox(y0, y1, z0, z1, r, n=10):
    """rounded rectangle (y, z), anticlockwise"""
    o = []
    for cy, cz, a in ((y1 - r, z1 - r, 0), (y0 + r, z1 - r, 90), (y0 + r, z0 + r, 180), (y1 - r, z0 + r, 270)):
        for t in np.linspace(0, 90, n):
            g = math.radians(a + t)
            o.append((cy + math.cos(g) * r, cz + math.sin(g) * r))
    return np.array(o)


def mirrors():
    """In real lengths, from photographs of both sides: the outer end stands further back, the housing is held by a plate that turns up beside it and by an upright below."""
    c = "Aerodynamics"
    Y0, Y1, Z0, Z1 = 0.5265, 0.7355, 0.7010, 0.7620
    skew = lambda P: P + np.stack([-0.194 * (P[..., 1] - 0.631), 0 * P[..., 1], 0 * P[..., 1]], -1)
    X = 0.5690  # rear edge at mid span
    # housing: front rounded, open to the rear with the glass inside
    rows = []
    for x, i in ((0.0040, 0.0060), (0.0012, 0.0045), (0.0, 0.0025), (0.0006, 0.0006), (0.0030, 0.0), (0.0200, 0.0), (0.0500, 0.0002), (0.0800, 0.0012), (0.0980, 0.0030), (0.1110, 0.0062), (0.1200, 0.0110), (0.1255, 0.0165), (0.1284, 0.0225), (0.1292, 0.0275)):
        q = rbox(Y0 + i * 1.0, Y1 - i * 1.0, Z0 + i, Z1 - i, max(0.0022, 0.0125 - i * 0.35))
        rows.append(skew(np.column_stack([np.full(len(q), X + x), q])))
    loft("Mirror housing", rows, c, "Paint", (False, True), True, 40)
    inner = [skew(np.column_stack([np.full(40, X + x), rbox(Y0 + i, Y1 - i, Z0 + i, Z1 - i, 0.0085)])) for x, i in ((0.0040, 0.0060), (0.0100, 0.0052), (0.0160, 0.0050))]
    sheet("Mirror housing, inside", np.array([np.vstack([r, r[:1]]) for r in inner]), c, "Black plastic", flip=False)
    q = rbox(Y0 + 0.005, Y1 - 0.005, Z0 + 0.005, Z1 - 0.005, 0.0085)
    m = q.mean(0)
    G = skew(np.stack([np.column_stack([X + 0.0115 - 0.0016 * (1 - t**2) * np.ones(41), np.vstack([m + (q - m) * t, m + (q[:1] - m) * t])]) for t in np.linspace(0.02, 1, 10)]))
    sheet("Mirror glass", G, c, "Mirror", flip=normals(G)[4, 10, 0] > 0)
    # plate from the blade on the chassis outwards, turning up beside the housing
    path = [(0.1985, 0.6880, 0.7205, 0.6400, 0), (0.2500, 0.6880, 0.7310, 0.6430, 0), (0.3000, 0.6880, 0.7385, 0.6450, 0), (0.3600, 0.6880, 0.7405, 0.6470, 0), (0.4200, 0.6880, 0.7390, 0.6490, 0), (0.4650, 0.6880, 0.7330, 0.6490, 0), (0.4850, 0.6895, 0.7285, 0.6480, 14), (0.4990, 0.6955, 0.7240, 0.6460, 40), (0.5070, 0.7060, 0.7200, 0.6440, 66), (0.5100, 0.7200, 0.7160, 0.6420, 85), (0.5105, 0.7400, 0.7120, 0.6400, 90), (0.5105, 0.7600, 0.7040, 0.6400, 90)]
    up = [(0, -math.sin(math.radians(a)), math.cos(math.radians(a))) for *_, a in path]
    wing("Mirror stay", [(x, y, z) for y, z, x, _, _ in path], [(x, y, z) for y, z, _, x, _ in path], c, "Paint", 0.062, 0.0, 26, 90, 0.002, up=up)
    # black blade on the chassis with the team partner's sign on its inner face; black upright from the sidepod
    plate("Mirror blade", [(0.7260, 0.6000), (0.7300, 0.6865), (0.7275, 0.6895), (0.6350, 0.6895), (0.6325, 0.6865), (0.6290, 0.6000)], 0.0050, c, "Black plastic", lambda a, b: np.stack([a, 0.2020 + 0.09 * (0.729 - a) * smooth(0.729, 0.63, a), b], -1))
    plate("Mirror foot", [(0.6620, 0.6000), (0.6620, 0.7040), (0.5700, 0.7040), (0.5230, 0.6950), (0.5170, 0.6880), (0.5150, 0.6000)], 0.0050, c, "Black plastic", lambda a, b: np.stack([a, 0.6180 - 0.194 * (a - 0.61) * 0.5, b], -1))


def cameras():
    c = "Aerodynamics"
    # T camera on the roll hoop: black on car 1
    rows = []
    for x, z0, z1 in ((-0.0985, 1.1190, 1.1215), (-0.0995, 1.1140, 1.1265), (-0.1040, 1.1075, 1.1325), (-0.1130, 1.1025, 1.1375), (-0.1290, 1.0990, 1.1412), (-0.1550, 1.0972, 1.1436), (-0.1900, 1.0966, 1.1440), (-0.2250, 1.0978, 1.1412), (-0.2600, 1.1010, 1.1350), (-0.2900, 1.1056, 1.1270), (-0.3100, 1.1095, 1.1200), (-0.3170, 1.1125, 1.1165)):
        r = min(0.0045, (z1 - z0) * 0.45)
        q = rbox(-0.1525, 0.1525, z0, z1, r)
        rows.append(np.column_stack([np.full(len(q), x), q]))
    loft("T camera", rows, c, "Camera black", (True, True), False, 40)
    rows = []
    for z, x0, x1, w in ((1.0130, -0.116, -0.268, 0.0240), (1.0350, -0.119, -0.262, 0.0215), (1.0600, -0.124, -0.250, 0.0195), (1.0850, -0.130, -0.236, 0.0190), (1.1010, -0.134, -0.230, 0.0200)):
        g = np.arange(56) / 56 * 2 * PI
        cx, l = (x0 + x1) / 2, (x0 - x1) / 2
        rows.append(np.column_stack([cx + np.sign(np.cos(g)) * np.abs(np.cos(g)) ** 0.75 * l, np.sign(np.sin(g)) * np.abs(np.sin(g)) ** 0.6 * w, np.full(56, z)]))
    loft("T camera pillar", rows, c, "Camera black", (True, True), False, 40)
    rows = []
    for z, k in ((1.0100, 1.0), (1.0215, 1.0), (1.0235, 0.985), (1.0242, 0.955)):
        q = rbox(-0.0300 * k, 0.0300 * k, -0.0860 * k, 0.0860 * k, 0.0120)
        rows.append(np.column_stack([-0.1920 + q[:, 1], q[:, 0], np.full(len(q), z)]))
    loft("T camera foot", rows, c, "Camera black", (True, True), False, 35)
    p = [(-0.192 + s * dx, y, 1.0243) for s in (1, -1) for dx in (0.030, 0.062) for y in (0.0252, -0.0252)]
    screws("T camera screws", p, [(0, 0, 1)] * len(p), c, 0.0030, mirror=False, proud=0.0012)
    for y in (0.018, -0.018):
        bar(f"T camera aerial {'left' if y > 0 else 'right'}", [(-0.178, y, 1.143), (-0.181, y, 1.156), (-0.186, y, 1.170)], lambda k: 1.0, c, "Black plastic", 20, flat=(0.0030, 0.0075), n=16, mirror=False)
    for s in (1, -1):  # lenses in the front
        f = Frame((-0.0995, s * 0.085, 1.1205), (0, 1, 0), (0, 0, 1), (1, 0, 0))
        knobs(f"T camera lens {'left' if s > 0 else 'right'}", f, [(0, 0, [(0.0075, -0.004), (0.0075, 0.0012), (0.0062, 0.0014), (0.0060, -0.0005), (0.0030, 0.0004), (0.0004, 0.0008)])], c, "Glass black", 32)
    # cameras on both sides of the airbox
    rows = []
    for y, k, x0, x1, h in ((0.080, 0, -0.196, -0.380, 0.0250), (0.120, 0, -0.193, -0.376, 0.0268), (0.200, 0, -0.191, -0.370, 0.0285), (0.262, 0, -0.191, -0.366, 0.0292), (0.274, 0, -0.1922, -0.364, 0.0284), (0.2795, 0, -0.1950, -0.360, 0.0262), (0.2815, 0, -0.2000, -0.354, 0.0225)):
        s = foil(30, 0.18, 0.0, 0.02, 0.35)
        l = x0 - x1
        rows.append(np.column_stack([x0 - s[:, 0] * l, np.full(len(s), y), 0.9285 + s[:, 1] / 0.09 * h]))
    loft("Airbox camera", rows, c, "Camera black", (True, True), True, 40)


def aerials():
    c = "Aerodynamics"
    for name, y in (("left", 0.030), ("right", -0.125)):
        p, n = on_tub(1.118, y)
        z = p[2]
        bar(f"Aerial {name}", [(1.1180, y, z), (1.1160, y, z + 0.110), (1.1120, y, z + 0.218)], lambda k: 0.0014 - 0.0005 * k, c, "Black plastic", 12, mirror=False)
        knobs(f"Aerial foot {name}", Frame((1.1180, y, z), (1, 0, 0), (0, 1, 0), (0, 0, 1)), [(0, 0, [(0.0110, -0.004), (0.0110, 0.0008), (0.0100, 0.0014), (0.0062, 0.0014), (0.0060, 0.0030), (0.0040, 0.0100), (0.0020, 0.0120)])], c, "Black plastic", 28)
    # speed sensor with its wire frame, and behind it the sensor under a glass dome on a wedge-shaped foot
    x = 1.500
    z = 0.6315
    for s in (1, -1):
        q = Curve([(x - 0.026, s * 0.036, z - 0.004), (x - 0.016, s * 0.029, z + 0.052), (x - 0.004, s * 0.019, z + 0.112), (x + 0.004, s * 0.010, z + 0.138), (x + 0.010, 0.0, z + 0.147)])
        bar(f"Sensor frame {'left' if s > 0 else 'right'}", q.even(16), 0.0016, c, "Metal", 12, n=40, mirror=False)
    bar("Pitot stem", Curve([(x + 0.008, 0, z - 0.004), (x + 0.009, 0, z + 0.060), (x + 0.011, 0, z + 0.118), (x + 0.020, 0, z + 0.131), (x + 0.040, 0, z + 0.1335), (x + 0.108, 0, z + 0.1335)]).even(24), 0.0021, c, "Black plastic", 14, n=70, mirror=False)
    bar("Pitot tip", [(x + 0.090, 0, z + 0.1335), (x + 0.114, 0, z + 0.1335)], 0.0024, c, "Metal", 14, n=6, mirror=False)
    p, n = on_tub(1.388, 0.0)
    f = Frame((1.388, 0, p[2] + 0.0075), (1, 0, 0), (0, 1, 0), (0, 0, 1))
    knobs("Sensor dome ring", f, [(0, 0, [(0.0232, -0.010), (0.0232, 0.0008), (0.0224, 0.0016), (0.0206, 0.0016), (0.0200, 0.0004)])], c, "Metal", 48)
    knobs("Sensor dome", f, [(0, 0, [(0.0204, -0.002), (0.0196, 0.0040), (0.0165, 0.0084), (0.0105, 0.0118), (0.0045, 0.0131), (0.0004, 0.0133)])], c, "Glass black", 48)
    rows = []
    for a, w, h in ((-0.024, 0.0240, 0.0002), (-0.022, 0.0262, 0.0062), (0.0, 0.0300, 0.0078), (0.030, 0.0295, 0.0062), (0.060, 0.0285, 0.0040), (0.068, 0.0280, 0.0030), (0.0705, 0.0272, 0.0002)):
        q, n = on_tub(1.388 + a, 0.0)
        g = np.linspace(0, PI, 34)
        k = np.abs(np.sin(g)) ** 0.22 * np.sign(np.sin(g) + 1e-12)
        rows.append(np.column_stack([np.full(34, 1.388 + a), np.sign(np.cos(g)) * np.abs(np.cos(g)) ** 0.35 * w, q[2] - 0.0015 + k * (h + 0.0015) - 0.28 * (np.cos(g) * w) ** 2]))
    P = np.array(rows)
    sheet("Sensor foot", P, c, "Paint", flip=normals(P)[3, 17, 2] < 0, mirror=False, angle=28)


def on_tub(x, y, skin="tub"):
    """point and outward normal on the top of the survival cell"""
    t = body.S[skin]
    u = t.u_at(x, t.col(1))
    v = np.linspace(0, t.col(4), 400)
    P = t.on(np.full(400, float(u)), v)
    i = int(np.argmin(np.abs(P[:, 1] - abs(y))))
    n = t.normal(np.array([float(u)]), v[i:i + 1])[0]
    n = n if n[2] > 0 else -n
    p = P[i].copy()
    if y < 0:
        p[1] *= -1
        n = n * A(1, -1, 1)
    return p, n


def chassis_top():
    c = "Bodywork"
    # two small intakes beside the number: a low mouth facing forwards, the skin behind it falls back to the chassis (photos 12, 48)
    import fit
    g = np.linspace(-2.6, 3.2, 4000)
    x0, y0 = float(np.interp(1.629, fit.x_real(g), g)), 0.0605
    t = np.linspace(1, -1, 71)
    tub = body.S["tub"]

    def top_z(x, y):
        """height of the chassis top"""
        Q = tub.on(np.full(1200, float(tub.u_at(x, 0.2))), np.linspace(0, 1, 1200))
        Q = Q[: int(np.argmax(Q[:, 1] > 0.115))]
        return np.interp(y, Q[:, 1], Q[:, 2])

    def hood(d, w, h, sink=0.0, soft=0.0):
        """one section d behind the mouth, standing on the chassis: boxy at the mouth, a gentle swell behind it"""
        y = y0 + t * w
        z = top_z(x0 - d, y)
        f = (1 - np.abs(t) ** 6.0) ** 0.52
        f = f + (np.cos(t * PI / 2) ** 2 - f) * soft
        return np.column_stack([np.full(len(t), x0 - d), y, z - sink + f * h])

    # inside, a rounded lip, and the skin running out behind it
    form = tab([(0.0, 0.0212, 0.0131, 0), (0.0060, 0.0213, 0.0132, 0.02), (0.0140, 0.0217, 0.0127, 0.12), (0.0230, 0.0221, 0.0117, 0.24), (0.0330, 0.0226, 0.0098, 0.65), (0.0440, 0.0231, 0.0074, 0.88), (0.0560, 0.0235, 0.0048, 1), (0.0690, 0.0238, 0.0024, 1), (0.0820, 0.0240, 0.0008, 1), (0.0940, 0.0240, 0.0, 1)])
    rows = [(d, 0.0200 - 0.0333 * d, 0.0119 - 0.06 * d, 0) for d in np.linspace(0.030, 0.0010, 12)]
    rows += [(0.0008 - 0.0008 * math.sin(a), 0.0206 - 0.0006 * math.cos(a), 0.0125 - 0.0006 * math.cos(a), 0) for a in np.linspace(0, PI, 11)]
    rows += [(d, *form(np.array([d]))[0]) for d in np.linspace(0.0014, 0.094, 64)]
    P = np.array([hood(d, w, h, 0.0004, min(1, max(0, q))) for d, w, h, q in rows])
    sheet("Chassis intake", P, c, "Paint", flip=normals(P)[60, 35, 2] < 0)
    Q = np.array([hood(d, w, h, 0.0007) for d, w, h in ((0.0295, 0.0192, 0.0102), (0.0150, 0.0194, 0.0108), (0.0060, 0.0196, 0.0112))])
    sheet("Chassis intake, inside", Q, c, "Dark", flip=normals(Q)[1, 30, 2] > 0)
    B = hood(0.0290, 0.0192, 0.0102, 0.0007)
    m = B.mean(0)
    sheet("Chassis intake, dark", np.array([m + (B - m) * t for t in np.linspace(0, 1, 5)]), c, "Dark", flip=False)
    # fixing points with a red ring at the rear end of the nose
    p, n = on_tub(1.8465, 0.1370, "nose")
    a = np.cross(n, (1, 0, 0))
    a /= np.linalg.norm(a)
    f = Frame(p, a, np.cross(n, a), n)
    r = []
    knobs("Jack point ring L", f, [(0, 0, [(0.0135, -0.003), (0.0135, 0.0006), (0.0128, 0.0010), (0.0082, 0.0010), (0.0078, 0.0004), (0.0078, -0.010)])], c, "Red ring", 48)
    m = A(1, -1, 1)
    knobs("Jack point ring R", Frame(p * m, a * m, -np.cross(n, a) * m, n * m), [(0, 0, [(0.0135, -0.003), (0.0135, 0.0006), (0.0128, 0.0010), (0.0082, 0.0010), (0.0078, 0.0004), (0.0078, -0.010)])], c, "Red ring", 48)


def body_screws():
    """rows of fasteners along the joints of the covers"""
    c, p = body.S["cover"], body.S["pod"]
    P, N = [], []

    def add(s, x, v, far):
        u = s.u_at(x, 0.3)
        q = s.on(np.array([float(u)]), np.array([v]))[0]
        n = s.normal(np.array([float(u)]), np.array([v]))[0]
        n = n if n @ far(q) > 0 else -n
        P.append(q), N.append(n)

    for v in (0.10, 0.24, 0.38, 0.52, 0.66, 0.80):
        for x in (-0.372, -0.390):
            add(c, x, v, lambda q: q - A(q[0], 0, 0.80))
    for j in (4.2, 8.0, 13.0, 16.0, 17.6, 19.0):
        for x in (-1.690,):
            add(p, x, p.col(j), lambda q: q - A(q[0], 0.15, 0.42))
    for x in (0.60, 0.35, 0.10, -0.15, -0.40, -0.65, -0.90, -1.15):
        add(p, x, p.col(20.4), lambda q: q - A(q[0], 0.35, 0.40))
    for x in (0.78, 0.55, 0.32):
        add(p, x, p.col(12.0), lambda q: A(0, 0, 1))
    screws("Bodywork screws", P, N, "Bodywork", 0.0036)


def ducts():
    """what is seen inside the openings"""
    c = "Bodywork"
    # airbox: the front of the roll hoop cover rolls into a rounded mouth; the ring stands on two struts with open space beneath
    co = body.S["cover"]
    x0 = -0.0552
    E = co.on(np.full(900, float(co.u_at(x0, 0.2))), np.linspace(0, 1, 900))
    ce, w, h, r = A(0, 0.9365), 0.0830, 0.0565, 0.0430
    zf, zb = 0.905, 0.8720  # the ring leaves the flank here and closes underneath

    def turn(P):
        """evenly by angle around the middle of the mouth, from the top (0) to the bottom (pi)"""
        a = np.arctan2(P[:, 0], P[:, 1] - ce[1])
        g = np.linspace(0, PI, 260)
        return np.column_stack([np.interp(g, a, P[:, 0]), np.interp(g, a, P[:, 1])])

    e = E[E[:, 2] > zf][:, 1:]
    p0, k0 = e[-1], (e[-1] - e[-12]) / np.linalg.norm(e[-1] - e[-12])
    t = np.linspace(0, 1, 120)[1:, None]
    p3 = A(0.042, zb)
    curl = (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * (p0 + k0 * 0.024) + 3 * (1 - t) * t**2 * (p3 + A(0.030, 0)) + t**3 * p3
    B = turn(np.vstack([e, curl, np.column_stack([np.linspace(p3[0], 0, 40)[1:], np.full(39, zb)])]))
    # mouth: a rounded box
    g = np.linspace(0, PI / 2, 60)
    M = turn(np.vstack([[(0, ce[1] + h)], np.column_stack([w - r + r * np.sin(g), ce[1] + h - r + r * np.cos(g)]), np.column_stack([w - r + r * np.cos(g), ce[1] - h + r - r * np.sin(g)]), [(0, ce[1] - h)]]))
    n, t = len(B), np.linspace(0, 1, 40)
    rise = np.sin(np.minimum(1, t / 0.55) * PI / 2) ** 1.3 * np.sqrt(np.maximum(0, 1 - np.maximum(0, (t - 0.55) / 0.45) ** 2.4))
    G = np.zeros((n, 40, 3))
    for i in range(n):
        G[i] = np.column_stack([x0 + 0.0085 * rise - 0.006 * t**6, B[i] + (M[i] - B[i]) * t[:, None]])
    sheet("Airbox mouth", G, c, "Paint", flip=normals(G)[20, 20, 0] < 0)
    rows = [np.column_stack([np.full(n, x), ce + (M - ce) * f]) for x, f in ((-0.0612, 1.0), (-0.0650, 0.992), (-0.0800, 0.975), (-0.1200, 0.95), (-0.1800, 0.92), (-0.2700, 0.88), (-0.3700, 0.84), (-0.4600, 0.80))]
    P = np.array(rows)
    sheet("Airbox throat", P, c, "Carbon satin", flip=np.sum(normals(P)[2, 60] * (P[2, 60] - A(-0.08, *ce))) > 0)
    b_ = P[-1][:, 1:]
    plate("Airbox filter", np.vstack([b_, (b_ * A(-1, 1))[-2:0:-1]])[::4], 0.004, c, "Dark", lambda a, b: np.stack([np.full_like(a, -0.452), a, b], -1), False)
    bar("Airbox strut", [(-0.085, 0.050, 0.878), (-0.105, 0.037, 0.937), (-0.120, 0.026, 0.996)], 0.01, c, "Carbon satin", 24, chordwise=(0.050, 0.0070), n=24)
    # underside of the ring, running back and down into the wall behind the struts
    k = np.nonzero(B[:, 1] < zf + 0.004)[0]
    L = B[k]
    T = np.gradient(L, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True)
    out = np.column_stack([T[:, 1], -T[:, 0]])
    out *= np.sign(np.sum(out * (L - ce), 1))[:, None]
    grow = smooth(0, 0.30, np.linspace(0, 1, len(k)))[:, None]
    flank = lambda x, z: np.interp(z, *(lambda q: (q[::-1, 2], q[::-1, 1]))(co.on(np.full(300, float(co.u_at(x, 0.4))), np.linspace(0.02, 1, 300))[60:]))
    rows = []
    for a in np.linspace(0, PI / 2, 9):
        rows.append(np.column_stack([np.full(len(k), x0 - 0.009 * (1 - math.cos(a))), L + out * grow * 0.0085 * math.sin(a)]))
    low = rows[-1][:, 1:]
    for x in np.linspace(-0.075, -0.185, 14):
        rows.append(np.column_stack([np.full(len(k), x), low]))
    R_ = 0.040
    for a in np.linspace(0, PI / 2, 14)[1:]:
        q = low - A(0, 1) * R_ * (1 - math.cos(a))
        rows.append(np.column_stack([np.full(len(k), -0.185 - R_ * math.sin(a)), q]))
    for d in np.linspace(0, 0.13, 14)[1:]:
        rows.append(np.column_stack([np.full(len(k), -0.225), rows[22 + 13][:, 1:] - A(0, 1) * d]))
    P = np.array(rows)
    for i in range(10, len(P)):  # the wall is as wide as the space between the struts
        f = flank(P[i, 0, 0], P[i, 0, 2]) - 0.008
        P[i, :, 1] *= 1 + (f / P[i, 0, 1] - 1) * (P[i, :, 1] / P[i, 0, 1]) ** 2
    sheet("Airbox underside", P, c, "Paint", flip=normals(P)[15, -10, 2] > 0)
    # inner faces of the two struts with their rounded front edge
    xs = np.concatenate([[x0, -0.0610, -0.0680], np.linspace(-0.076, -0.236, 40)])
    vs = np.linspace(0, 1, 900)
    row = []
    for x in xs:
        q = co.on(np.full(900, float(co.u_at(x, 0.4))), vs)
        z = q[:, 2]
        j = np.nonzero(z > 0.915)[0][-1]
        q = Curve(q[j:]).even(140)
        row.append(q)
    S_ = np.array(row)
    N_ = normals(S_)
    N_ *= np.sign(N_[20, 60, 1])
    I_ = S_ - N_ * 0.0165
    a, b, d0, d1 = S_[0], I_[2], S_[0] - S_[1], I_[2] - I_[4]
    d0, d1 = (d / np.linalg.norm(d, axis=1, keepdims=True) * 0.0120 for d in (d0, d1))
    s_ = np.linspace(0, 1, 13)[:, None, None]
    nose = (1 - s_) ** 3 * a + 3 * (1 - s_) ** 2 * s_ * (a + d0) + 3 * (1 - s_) * s_**2 * (b + d1) + s_**3 * b
    P = np.concatenate([nose, I_[3:]])
    p = Panel(P, 1 if normals(P)[30, 60, 1] < 0 else -1)
    p.cut(lambda V: -poly(V, body.HOLE, 0.006)).rim(0.003, 0.008, only=p.ncut, steps=4)
    p.put("Roll hoop strut", c, "Paint")
    # sidepod: cores behind the slot under the lip and behind the upright opening
    plate("Radiator, slot", [(0.318, 0.562), (0.500, 0.576), (0.520, 0.600), (0.505, 0.638), (0.318, 0.640)], 0.010, c, "Radiator", lambda a, b: np.stack([0.850 - 0.5 * (b - 0.556), a, b], -1))
    plate("Radiator, upright", [(0.246, 0.300), (0.283, 0.300), (0.286, 0.530), (0.246, 0.530)], 0.010, c, "Radiator", lambda a, b: np.stack([0.735 - 0.10 * (b - 0.3), a, b], -1))
    # cooling louvres: each one a ramp from the wall down to its open front end
    for k, x in enumerate(body.LOUVRES):
        plate(f"Louvre ramp {k + 1}", [(x - 0.006, 0.7225), (x - 0.006, 0.6735), (x - 0.0615, 0.6735), (x - 0.0615, 0.7225)], 0.0014, c, "Carbon satin", lambda a, b, x=x: np.stack([a, body.wall(a, b) - 0.0012 - 0.024 * np.clip((a - x + 0.0600) / 0.060, 0, 1) ** 1.15, b], -1))


def headrest_top(y):
    import cockpit
    return cockpit.headrest_z(np.zeros_like(y), y) - 0.0035


def lights():
    """Two rows of red lamps on the rear edge of each rear wing endplate, behind one clear strip."""
    import wings
    side = lambda z: np.interp(z, wings.RW_SIDE.even(200)[:, 1], wings.RW_SIDE.even(200)[:, 0])
    z = np.linspace(0.650, 0.790, 40)
    path = np.column_stack([np.full(40, -2.3755), side(z), z])
    bar("Endplate light housing", path, 0.0058, "Rear_Wing", "Black plastic", 16, (1.0, 1.0), n=40)
    bar("Endplate light", path[1:-1] + A(-0.0036, 0, 0), 0.0046, "Rear_Wing", "Red lens", 16, (1.0, 1.0), n=38)


def build():
    mirrors()
    cameras()
    aerials()
    chassis_top()
    body_screws()
    ducts()
    lights()
