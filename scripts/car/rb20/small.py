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
    c = "Aerodynamics"
    # housing: front rounded, open to the rear with the glass inside
    rows = []
    Y0, Y1, Z0, Z1 = 0.5265, 0.7455, 0.7090, 0.7700
    for x, i in ((0.6540, 0.0060), (0.6512, 0.0045), (0.6500, 0.0025), (0.6506, 0.0006), (0.6530, 0.0), (0.6700, 0.0), (0.7000, 0.0002), (0.7300, 0.0012), (0.7500, 0.0030), (0.7640, 0.0062), (0.7740, 0.0110), (0.7800, 0.0165), (0.7830, 0.0225), (0.7838, 0.0275)):
        q = rbox(Y0 + i * 1.0, Y1 - i * 1.0, Z0 + i, Z1 - i, max(0.0022, 0.0125 - i * 0.35))
        rows.append(np.column_stack([np.full(len(q), x), q]))
    loft("Mirror housing", rows, c, "Paint", (False, True), True, 40)
    inner = [np.column_stack([np.full(40, x), rbox(Y0 + i, Y1 - i, Z0 + i, Z1 - i, 0.0085)]) for x, i in ((0.6540, 0.0060), (0.6600, 0.0052), (0.6660, 0.0050))]
    sheet("Mirror housing, inside", np.array([np.vstack([r, r[:1]]) for r in inner]), c, "Black plastic", flip=False)
    q = rbox(Y0 + 0.005, Y1 - 0.005, Z0 + 0.005, Z1 - 0.005, 0.0085)
    m = q.mean(0)
    G = np.stack([np.column_stack([0.6615 - 0.0016 * (1 - t**2) * np.ones(41), np.vstack([m + (q - m) * t, m + (q[:1] - m) * t])]) for t in np.linspace(0.02, 1, 10)])
    sheet("Mirror glass", G, c, "Mirror", flip=normals(G)[4, 10, 0] > 0)
    # stay to the chassis, blade on the chassis with a mark on it, stay to the sidepod
    wing("Mirror stay", [(0.792, 0.548, 0.7190), (0.797, 0.40, 0.7195), (0.800, 0.200, 0.7195)], [(0.732, 0.548, 0.7190), (0.729, 0.40, 0.7195), (0.728, 0.200, 0.7195)], c, "Paint", 0.15, 0.0, 26, 40, 0.002)
    plate("Mirror blade", [(0.7270, 0.6450), (0.7250, 0.7180), (0.7300, 0.7235), (0.7940, 0.7235), (0.8000, 0.7180), (0.8060, 0.6450)], 0.0085, c, "Paint", lambda a, b: np.stack([a, 0.1985 + 0.10 * np.maximum(0, 0.665 - b), b], -1))
    plate("Mirror foot", [(0.6620, 0.6380), (0.6640, 0.6850), (0.7200, 0.6900), (0.7300, 0.7150), (0.7640, 0.7150), (0.7620, 0.6380)], 0.0055, c, "Paint", lambda a, b: np.stack([a, 0.5660 + 0 * a, b], -1))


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
    bar("Aerial", [(1.0950, 0.030, 0.670), (1.0930, 0.030, 0.780), (1.0890, 0.030, 0.888)], lambda k: 0.0014 - 0.0005 * k, c, "Black plastic", 12, mirror=False)
    knobs("Aerial foot", Frame((1.0950, 0.030, 0.6765), (1, 0, 0), (0, 1, 0), (0, 0, 1)), [(0, 0, [(0.0060, -0.004), (0.0060, 0.0030), (0.0040, 0.0100), (0.0020, 0.0120)])], c, "Black plastic", 24)
    # speed sensor and its wire frame in front of the TAG Heuer panel
    x = 1.500
    z = 0.6315
    for s in (1, -1):
        bar(f"Sensor frame {'left' if s > 0 else 'right'}", [(x - 0.018, s * 0.036, z - 0.004), (x - 0.008, s * 0.028, z + 0.050), (x + 0.006, s * 0.017, z + 0.108), (x + 0.013, s * 0.009, z + 0.128), (x + 0.018, 0.0, z + 0.134)], 0.0016, c, "Metal", 12, n=40, mirror=False)
    bar("Pitot stem", [(x - 0.004, 0, z - 0.004), (x - 0.002, 0, z + 0.060), (x + 0.004, 0, z + 0.112), (x + 0.012, 0, z + 0.121), (x + 0.050, 0, z + 0.122)], 0.0021, c, "Metal", 14, n=50, mirror=False)
    f = Frame((x - 0.050, 0, 0.6405), (1, 0, 0), (0, 1, 0), (0, 0, 1))
    knobs("Sensor dome", f, [(0, 0, [(0.0200, -0.010), (0.0196, 0.0010), (0.0165, 0.0052), (0.0105, 0.0088), (0.0045, 0.0100), (0.0004, 0.0102)])], c, "Metal", 40)


def on_tub(x, y):
    """point and outward normal on the top of the survival cell"""
    t = body.S["tub"]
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
    # two small intakes on the number
    rows = []
    for x, w, h in ((1.6620, 0.0180, 0.0008), (1.6560, 0.0195, 0.0060), (1.6480, 0.0205, 0.0100), (1.6380, 0.0210, 0.0118), (1.6240, 0.0212, 0.0122)):
        g = np.linspace(0, PI, 30)
        p, n = on_tub(x, 0.075)
        rows.append(np.column_stack([np.full(30, x), 0.075 + np.sign(np.cos(g)) * np.abs(np.cos(g)) ** 0.5 * w, p[2] - 0.0012 + np.abs(np.sin(g)) ** 0.6 * h]))
    P = np.array(rows)
    s = Skin(P, (1e-6, 1e-6))
    P = s.at(np.linspace(0, 1, 30), np.linspace(0, 1, 60))
    sheet("Chassis intake", P, c, "Paint", flip=normals(P)[15, 30, 2] < 0, solid=0.0012)
    p, n = on_tub(1.6265, 0.075)
    plate("Chassis intake, dark", [(-0.0195, 0.0), (0.0195, 0.0), (0.0190, 0.0085), (-0.0190, 0.0085)], 0.0006, c, "Dark", lambda a, b: np.stack([np.full_like(a, 1.6285), 0.075 + a, p[2] + b], -1))
    # fixing points with a red ring behind the nose
    p, n = on_tub(1.848, 0.1395)
    a = np.cross(n, (1, 0, 0))
    a /= np.linalg.norm(a)
    f = Frame(p, a, np.cross(n, a), n)
    r = []
    knobs("Jack point ring L", f, [(0, 0, [(0.0135, -0.003), (0.0135, 0.0006), (0.0128, 0.0010), (0.0082, 0.0010), (0.0078, 0.0004), (0.0078, -0.010)])], c, "Red ring", 48)
    m = A(1, -1, 1)
    knobs("Jack point ring R", Frame(p * m, a * m, -np.cross(n, a) * m, n * m), [(0, 0, [(0.0135, -0.003), (0.0135, 0.0006), (0.0128, 0.0010), (0.0082, 0.0010), (0.0078, 0.0004), (0.0078, -0.010)])], c, "Red ring", 48)
    # medical light on the right of the cockpit's front
    p, n = on_tub(1.056, 0.105)
    knobs("Warning light", Frame(p, (1, 0, 0), (0, 1, 0), n), [(0, 0, [(0.0068, -0.002), (0.0068, 0.0016), (0.0060, 0.0024), (0.0040, 0.0046), (0.0004, 0.0054)])], c, "LED blue", 28)
    # screws
    pts, nn = [], []
    for x in (1.878,):
        for y in (0.020, 0.060, 0.098):
            q, n = on_tub(x, y)
            pts.append(q), nn.append(n)
    for x, y in ((1.560, 0.045), (1.470, 0.062), (1.400, 0.062), (1.700, 0.110), (1.600, 0.125), (1.300, 0.150), (1.150, 0.165), (1.000, 0.180)):
        q, n = on_tub(x, y)
        pts.append(q), nn.append(n)
    screws("Chassis screws", pts, nn, c, 0.0032)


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
    # airbox: the front of the roll hoop cover rolls into a rounded mouth, then a throat to the engine and two struts
    co = body.S["cover"]
    u = co.u_at(-0.0552, 0.2)
    E = co.on(np.full(700, float(u)), np.linspace(0, 1, 700))
    n = 150
    E = Curve(E).even(n)
    # mouth: a rounded box
    g = np.linspace(PI / 2, -PI / 2, 400)
    w, z0, z1 = 0.0865, 0.8455, 1.0000
    c_, s_ = np.cos(g), np.sin(g)
    O = np.column_stack([np.zeros(400), np.abs(c_) ** 0.62 * w * (1 - 0.05 * (s_ < 0) * np.abs(s_)), (z0 + z1) / 2 + np.sign(s_) * np.abs(s_) ** 0.62 * (z1 - z0) / 2])
    k = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(O, axis=0), axis=1))])
    L = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(E, axis=0), axis=1))])
    # points of the mouth that lie opposite the points of the edge
    q = tab([(0, 0), (0.42, 0.44), (0.62, 0.65), (1.0, 0.85)])(L / L[-1])[:, 0] * k[-1]
    # below the mouth the edge goes on along the deck to the middle
    m = 60
    deck = np.column_stack([np.full(m, -0.0552), np.linspace(E[-1, 1], 0, m + 1)[1:], np.zeros(m)])
    deck[:, 2] = headrest_top(deck[:, 1]) - 0.012 * smooth(0, 0.12, np.linspace(0, 1, m)) - 0.004
    E2 = np.vstack([E, deck])
    q = np.concatenate([q, np.linspace(q[-1], k[-1], m + 1)[1:]])
    M = np.column_stack([np.zeros(n + m), np.interp(q, k, O[:, 1]), np.interp(q, k, O[:, 2])])
    t = np.linspace(0, 1, 44)
    gap = np.linalg.norm((E2 - M)[:, 1:], axis=1)
    low = smooth(0.90, 0.80, E2[:, 2])
    G = np.zeros((n + m, 44, 3))
    for i in range(n + m):
        yz = E2[i, 1:] + (M[i, 1:] - E2[i, 1:]) * t[:, None]
        # round nose of the lip next to the mouth, level where it meets the cover
        rise = np.sin(np.minimum(1, t / 0.55) * PI / 2) ** 1.3 * np.sqrt(np.maximum(0, 1 - np.maximum(0, (t - 0.55) / 0.45) ** 2.4))
        fwd = lerp(0.0085, 0.0200, low[i])
        G[i] = np.column_stack([-0.0552 + rise * fwd - 0.006 * t**6, yz])
        if low[i] > 0.5 and i >= n:
            G[i, :, 0] += 0.018 * (1 - t) ** 2 * smooth(0, 0.35, (i - n) / m)
    # no crease from the corner at the deck: smoother and smoother towards the mouth
    for s in (3, 6, 10, 16):
        w = np.exp(-((np.arange(-3 * s, 3 * s + 1) / s) ** 2) / 2)
        w /= w.sum()
        a = np.concatenate([G[3 * s:0:-1] * A(1, -1, 1), G, G[-2:-3 * s - 2:-1] * A(1, -1, 1)])
        B = np.apply_along_axis(lambda v: np.convolve(v, w, "valid"), 0, a)
        f = (smooth(0.02, 0.5, t) * (1 - smooth(0.72, 0.95, t)))[None, :, None] * low[:, None, None]
        G = lerp(G, B, f)
    sheet("Airbox mouth", G, c, "Paint", flip=normals(G)[60, 20, 0] < 0)
    ce = A(0, 0.925)
    rows = [np.column_stack([np.full(n + m, x), ce + (M[:, 1:] - ce) * f]) for x, f in ((-0.0612, 1.0), (-0.0650, 0.992), (-0.0800, 0.975), (-0.1200, 0.94), (-0.1800, 0.88), (-0.2700, 0.79), (-0.3700, 0.69), (-0.4600, 0.60))]
    P = np.array(rows)
    sheet("Airbox throat", P, c, "Carbon satin", flip=np.sum(normals(P)[2, 60] * (P[2, 60] - A(-0.08, 0, 0.925))) > 0)
    b_ = P[-1][:, 1:]
    plate("Airbox filter", np.vstack([b_, (b_ * A(-1, 1))[-2:0:-1]])[::4], 0.004, c, "Dark", lambda a, b: np.stack([np.full_like(a, -0.452), a, b], -1), False)
    bar("Airbox strut", [(-0.085, 0.056, 0.846), (-0.105, 0.034, 0.920), (-0.120, 0.010, 1.000)], 0.01, c, "Carbon satin", 24, chordwise=(0.050, 0.0090), n=24)
    # sidepod: cores behind the slot under the lip and behind the upright opening
    plate("Radiator, slot", [(0.318, 0.562), (0.500, 0.576), (0.520, 0.600), (0.505, 0.638), (0.318, 0.640)], 0.010, c, "Radiator", lambda a, b: np.stack([0.850 - 0.5 * (b - 0.556), a, b], -1))
    plate("Radiator, upright", [(0.246, 0.300), (0.283, 0.300), (0.286, 0.530), (0.246, 0.530)], 0.010, c, "Radiator", lambda a, b: np.stack([0.735 - 0.10 * (b - 0.3), a, b], -1))
    for k in range(5):
        x = -0.485 - k * 0.047
        plate(f"Louvre blade {k + 1}", [(x + 0.020, 0.726), (x + 0.014, 0.664), (x - 0.026, 0.664), (x - 0.020, 0.726)], 0.0016, c, "Paint carbon", lambda a, b, x=x: np.stack([a, 0.352 - 0.55 * (x + 0.012 - a) * 0.9 - 0.008, b], -1))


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
