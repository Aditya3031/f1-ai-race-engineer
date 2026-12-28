"""
Tyres (305/720 and 405/720 R18), BBS-type magnesium rims, wheel covers, centre-lock nuts, valves, discs, calipers and brake drums.

Every wheel part has the wheel's centre as its origin, so that it can be steered and turned; the right side is a real copy, not a modifier.
"""
from kit import *

R = 0.360
AXLES = {"front": dict(x=1.800, inner=0.655, tread=0.305), "rear": dict(x=-1.800, inner=0.545, tread=0.405)}
OUT = 1.000


def tyre_profile(inner, n=170):
    """(radius, y) of the outside of the tyre, from the outer bead over the tread to the inner bead"""
    m = (OUT + inner) / 2
    w = OUT - m
    half = [(0.2335, w - 0.0245), (0.2385, w - 0.0150), (0.2460, w - 0.0095), (0.2580, w - 0.0052), (0.2740, w - 0.0018), (0.2920, w), (0.3090, w - 0.0026), (0.3240, w - 0.0095), (0.3370, w - 0.0205), (0.3470, w - 0.0350), (0.3535, w - 0.0530), (0.3570, w - 0.0760),
            (0.3588, w - 0.1050), (0.3597, w * 0.33), (0.3600, 0.0)]
    pts = [(r, m + y) for r, y in half] + [(r, m - y) for r, y in half[::-1][1:]]
    P = Curve(np.column_stack([np.array(pts), np.zeros(len(pts))]), power=1.0).even(n)[:, :2]
    # moulded rings on the sidewalls
    for r0, h, b in ((0.2615, 0.0009, 0.0011), (0.2660, 0.0006, 0.0008), (0.3185, 0.0007, 0.0010), (0.3385, 0.0006, 0.0009)):
        k = np.exp(-(((P[:, 0] - r0) / b) ** 2)) * h * (np.abs(P[:, 1] - m) > w * 0.7)
        P[:, 1] += np.sign(P[:, 1] - m) * k
    return P


def turned(name, prof, coll, material, sides, c, angle=35, closed=False):
    """spin about the wheel's axis, once per side of the car"""
    out = []
    for s, tag in ((1, "L"), (-1, "R")):
        p = np.asarray(prof, float) * A(1, 1)
        o = spin(f"{name} {tag}", p * A(1, s), coll, material, sides, (0, 0, 0), "y", False, angle, closed)
        o.location = (c, 0, R)
        out.append(o)
    return out


def twin(o, name, c):
    """an object drawn round the origin: puts it at the wheel and makes the right-hand copy"""
    o.name = name + " L"
    o.location = (c, 0, R)
    me = o.data.copy()
    me.transform(Matrix.Diagonal((1, -1, 1, 1)))
    me.flip_normals()
    q = bpy.data.objects.new(name + " R", me)
    o.users_collection[0].objects.link(q)
    q.location = (c, 0, R)
    return o, q


def dense(prof, step=0.0025):
    p = np.asarray(prof, float)
    out = [p[0]]
    for a, b in zip(p, p[1:]):
        n = max(1, int(np.hypot(*(b - a)) / step))
        out += [a + (b - a) * k / n for k in range(1, n + 1)]
    return np.array(out)


def wheel(tag, x, inner, tread):
    T = tag.capitalize()
    P = tyre_profile(inner)
    inside = np.array([(0.2335, P[-1, 1] + 0.004), (0.300, inner + 0.030), (0.3400, inner + 0.045), (0.3400, OUT - 0.045), (0.300, OUT - 0.030), (0.2335, P[0, 1] - 0.004)])
    turned(f"{T} tyre", np.concatenate([P, inside]), "Tires", "Rubber", 256, x, 40, True)
    # ---------------- rim: barrel with both flanges; closed profile
    a, b = inner + 0.0145, OUT - 0.0155  # flanges
    o = [(0.2300, b - 0.030), (0.2300, b - 0.012), (0.2325, b - 0.0070), (0.2390, b - 0.0045), (0.2440, b - 0.0020), (0.2470, b + 0.0015), (0.2486, b + 0.0045), (0.2478, b + 0.0072), (0.2450, b + 0.0085), (0.2415, b + 0.0080), (0.2385, b + 0.0060), (0.2345, b + 0.0030), (0.2310, b - 0.0010),
         (0.2404, b + 0.0036), (0.2328, b + 0.0040), (0.2264, b + 0.0020), (0.2245, b - 0.0040), (0.2238, b - 0.0180), (0.2230, b - 0.0300), (0.2215, b - 0.0520)]
    i = [(0.2215, a + 0.0450), (0.2240, a + 0.0200), (0.2275, a + 0.0080), (0.2330, a - 0.0010), (0.2400, a - 0.0050), (0.2450, a - 0.0070), (0.2484, a - 0.0055), (0.2486, a - 0.0020), (0.2460, a + 0.0010), (0.2390, a + 0.0045), (0.2325, a + 0.0070), (0.2300, a + 0.0120), (0.2300, a + 0.0400), (0.2255, a + 0.070), (0.2255, b - 0.075)]
    turned(f"{T} rim", o + i, "Wheels", "Rim", 200, x, 35, True)
    # red ring on the rim's edge
    ring = [(0.2400, b + 0.0034), (0.2397, b + 0.0050), (0.2384, b + 0.0061), (0.2339, b + 0.0066), (0.2285, b + 0.0052), (0.2262, b + 0.0032), (0.2248, b - 0.0005), (0.2241, b - 0.0040), (0.2249, b - 0.0040), (0.2268, b + 0.0016), (0.2328, b + 0.0036), (0.2392, b + 0.0030)]  # measured on photo 10
    turned(f"{T} rim ring", ring, "Wheels", "Red ring", 200, x, 50, True)
    # ---------------- spokes, seen from inside
    k = 10
    rows = []
    for s in np.linspace(0, 1, 14):
        r = lerp(0.052, 0.2235, s)
        y = OUT - 0.085 + 0.022 * s**1.6
        w, h = 0.011 - 0.003 * math.sin(s * PI) + 0.010 * s**5, 0.017 - 0.006 * s
        g = np.arange(20) / 20 * 2 * PI
        c_, s_ = np.cos(g), np.sin(g)
        rows.append(np.column_stack([np.sign(c_) * np.abs(c_) ** 0.6 * w, y + np.sign(s_) * np.abs(s_) ** 0.6 * h, np.full(20, r)]))
    base = np.array(rows)
    V, F = [], []
    for j in range(k):
        t = j / k * 2 * PI
        M = np.array([[math.cos(t), 0, math.sin(t)], [0, 1, 0], [-math.sin(t), 0, math.cos(t)]])
        n0 = len(V)
        V += list((base @ M.T).reshape(-1, 3))
        F += [tuple(int(q) + n0 for q in f) for f in quads(14, 20, True)]
    me = mesh("spokes", V, F, None, 40)
    o_ = put(f"{T} spokes", me, "Wheels", "Rim", False)
    twin(o_, f"{T} spokes", x)
    turned(f"{T} hub", [(0.030, OUT - 0.120), (0.058, OUT - 0.118), (0.060, OUT - 0.112), (0.060, OUT - 0.062), (0.056, OUT - 0.056), (0.030, OUT - 0.055)], "Wheels", "Rim", 96, x, 35, True)
    # ---------------- cover: domed, dished at the middle, with holes near its edge
    pr = [(0.0690, -0.0560), (0.0695, -0.0530), (0.0712, -0.0500), (0.0745, -0.0455), (0.0800, -0.0375), (0.0860, -0.0290), (0.0930, -0.0212), (0.1010, -0.0152), (0.1100, -0.0115), (0.1210, -0.0095), (0.1340, -0.0086), (0.1500, -0.0084), (0.1650, -0.0092), (0.1790, -0.0112),
          (0.1910, -0.0148), (0.2010, -0.0202), (0.2085, -0.0272), (0.2130, -0.0345), (0.2146, -0.0390)]
    hub = 0.0660 if tag == "front" else 0.0560  # outside of the coloured ring
    pr = [(max(r, hub + 0.0006) * (1 + 0.008 * float(smooth(0.08, 0.14, r))), y) for r, y in pr]
    if tag == "rear":
        pr.insert(1, (0.0690, -0.0556))
    c = Curve(np.column_stack([np.array(pr), np.zeros(len(pr))]), power=1.0).even(110)[:, :2]
    n = 320
    g = np.linspace(0, 2 * PI, n + 1)
    G = np.stack([np.outer(c[:, 0], np.cos(g)), np.repeat((OUT + c[:, 1])[:, None], n + 1, 1), np.outer(c[:, 0], np.sin(g))], -1)
    N = normals(G)
    N[:, 0] = N[:, -1] = (N[:, 0] + N[:, -1]) / np.linalg.norm(N[:, 0] + N[:, -1], axis=1, keepdims=True)
    p = Panel(G, 1 if N[50, 10, 1] > 0 else -1, N)
    # seven small holes, evenly spaced, and a large one for the valve midway between two of them
    v0 = 73.6 if tag == "front" else 167.0
    hole = [(0.1710, v0, 0.0180)] + [(0.1740, v0 + 360 / 7 * (q + 0.5), 0.0068) for q in range(7)]
    for r, d, q in hole:
        h = A(math.cos(math.radians(d)) * r, math.sin(math.radians(d)) * r)
        p.cut(lambda V, h=h, q=q: np.hypot(V[:, 0] - h[0], V[:, 2] - h[1]) - q).rim(0.0016, 0.010, only=p.ncut)
    o_ = p.put(f"{T} cover", "Wheels", "Cover", False)
    twin(o_, f"{T} cover", x)
    turned(f"{T} cover edge", [(0.2156, OUT - 0.0390), (0.2156, OUT - 0.0460), (0.2262, OUT - 0.0465), (0.2264, OUT - 0.0445), (0.2176, OUT - 0.0440), (0.2170, OUT - 0.0390)], "Wheels", "Dark", 160, x, 30, True)
    # ring round the hub: green-yellow for car 1
    turned(f"{T} hub ring", [(hub - 0.0002, OUT - 0.0545), (hub, OUT - 0.0482), (hub - 0.0014, OUT - 0.0462), (hub - 0.0040, OUT - 0.0454), (hub - 0.0066, OUT - 0.0462), (hub - 0.0080, OUT - 0.0482), (hub - 0.0082, OUT - 0.0545)], "Wheels", "Hub ring", 128, x, 40, True)
    # ---------------- nut and axle end
    g6 = 36
    a_ = np.arange(g6) / g6 * 2 * PI
    lobes = 1 - 0.10 * (0.5 + 0.5 * np.cos(a_ * 6)) ** 2
    rows = []
    for r, y, k_ in ((0.0560, -0.060, 0), (0.0560, -0.048, 0), (0.0535, -0.0455, 0), (0.0455, -0.0450, 0.5), (0.0445, -0.0300, 1), (0.0425, -0.0275, 1), (0.0330, -0.0270, 0), (0.0315, -0.0285, 0), (0.0305, -0.0420, 0)):
        rr = r * lerp(np.ones(g6), lobes, k_) * (0.94 if tag == "front" else 0.80)
        rows.append(np.column_stack([np.cos(a_) * rr, np.full(g6, OUT + y), np.sin(a_) * rr]))
    o_ = loft("nut", rows, "Wheels", "Nut", (False, False), False, 30)
    twin(o_, f"{T} wheel nut", x)
    turned(f"{T} axle end", [(0.0300, OUT - 0.060), (0.0300, OUT - 0.0390), (0.0285, OUT - 0.0372), (0.0190, OUT - 0.0368), (0.0165, OUT - 0.0300), (0.0150, OUT - 0.0225), (0.0120, OUT - 0.0190), (0.0060, OUT - 0.0178), (0.0001, OUT - 0.0176)], "Wheels", "Titanium", 48, x, 30)
    # three pins of the nut's lock
    rows = []
    # valve, in the large hole
    h = A(math.cos(math.radians(v0)) * 0.1710, 0, math.sin(math.radians(v0)) * 0.1710)
    o_ = spin("valve", [(0.0001, OUT - 0.0120), (0.0030, OUT - 0.0120), (0.0036, OUT - 0.0128), (0.0036, OUT - 0.0215), (0.0044, OUT - 0.0220), (0.0044, OUT - 0.0300), (0.0062, OUT - 0.0305), (0.0062, OUT - 0.0500)], "Wheels", "Metal", 24, tuple(h), "y", False, 30)
    twin(o_, f"{T} valve", x)


def brakes(tag, x, inner):
    """disc, bell, caliper with pads, and the drum around them"""
    T = tag.capitalize()
    f = tag == "front"
    y0, y1 = (0.795, 0.827) if f else (0.800, 0.832)
    r1 = 0.1640 if f else 0.1400
    # disc with its drillings: a dark band of real holes on the rim
    n, rows_ = (168, 4) if f else (150, 4)
    u = np.linspace(0, 2 * PI, n * 6 + 1)
    v = np.linspace(y0 + 0.0008, y1 - 0.0008, 26)
    G = np.stack([np.outer(np.cos(u), np.full(26, r1)), np.repeat(v[None], len(u), 0), np.outer(np.sin(u), np.full(26, r1))], -1)
    p = Panel(G, 1 if normals(G)[5, 5, 0] > 0 else -1)

    def holes(V):
        a = np.arctan2(V[:, 2], V[:, 0]) / (2 * PI) * n
        b = (V[:, 1] - y0) / (y1 - y0) * rows_
        j = np.floor(b)
        a = a + 0.5 * (j % 2)
        da, db = (a - np.floor(a) - 0.5) * 2 * PI * r1 / n, (b - j - 0.5) * (y1 - y0) / rows_
        return np.hypot(da, db) - 0.00205

    p.cut(holes).rim(0.0003, 0.010, only=p.ncut, steps=1)
    o = p.put(f"{T} brake disc rim", "Wheels", "Carbon disc", False)
    twin(o, f"{T} brake disc rim", x)
    turned(f"{T} brake disc", [(r1, y1 - 0.0008), (r1 - 0.0008, y1), (0.098, y1), (0.0965, y1 - 0.0015), (0.0965, y0 + 0.0015), (0.098, y0), (r1 - 0.0008, y0), (r1, y0 + 0.0008)], "Wheels", "Carbon disc", 160, x, 30)
    turned(f"{T} disc bell", [(0.1000, y1 - 0.004), (0.1000, y1 + 0.004), (0.0880, y1 + 0.006), (0.0700, y1 + 0.022), (0.0560, y1 + 0.024), (0.0560, y1 + 0.018), (0.0680, y1 + 0.016), (0.0860, y0 + 0.004), (0.0980, y0 + 0.004)], "Wheels", "Titanium", 96, x, 30, True)
    # caliper: an arc over the disc
    mid = math.radians(196 if f else 172)
    half = math.radians(27)
    rows = []
    for t in np.linspace(-1, 1, 40):
        g = mid + half * t
        e = (1 - abs(t) ** 6) ** 0.5 if abs(t) < 1 else 0
        lo, hi = r1 - 0.064 * (0.75 + 0.25 * e), r1 + 0.004 + 0.018 * (0.55 + 0.45 * e)
        ya, yb = y0 - 0.034 * (0.55 + 0.45 * e), y1 + 0.034 * (0.55 + 0.45 * e)
        c = 0.006
        q = [(lo, y0 - 0.004), (lo, ya + c), (lo + c, ya), (hi - 2 * c, ya), (hi, ya + 2 * c), (hi, yb - 2 * c), (hi - 2 * c, yb), (lo + c, yb), (lo, yb - c), (lo, y1 + 0.004), (r1 + 0.0045, y1 + 0.004), (r1 + 0.0045, y0 - 0.004)]
        rows.append([(math.cos(g) * r, y, math.sin(g) * r) for r, y in q])
    o = loft("caliper", rows, "Wheels", "Caliper", (True, True), False, 25)
    twin(o, f"{T} caliper", x)
    # pistons seen from outside: six round caps
    V, F = [], []
    for s in (-1, 0, 1):
        g = mid + s * 0.27
        for y, d in ((y1 + 0.0335, 1), (y0 - 0.0335, -1)):
            k = 28
            a = np.arange(k) / k * 2 * PI
            e1, e2 = A(math.cos(g), 0, math.sin(g)), A(-math.sin(g), 0, math.cos(g))
            m = e1 * (r1 - 0.026) + A(0, y, 0)
            n0 = len(V)
            for r, h in ((0.0170, 0), (0.0170, 0.0022), (0.0160, 0.0030), (0.0110, 0.0030), (0.0100, 0.0016), (0.0001, 0.0016)):
                V += list(m + A(0, d * h, 0) + np.outer(np.cos(a) * r, e1) + np.outer(np.sin(a) * r, e2))
            for i in range(5):
                for j in range(k):
                    q = (n0 + i * k + j, n0 + i * k + (j + 1) % k, n0 + (i + 1) * k + (j + 1) % k, n0 + (i + 1) * k + j)
                    F.append(q if d < 0 else q[::-1])
    o = put("pistons", mesh("pistons", V, F, None, 30), "Wheels", "Titanium", False)
    twin(o, f"{T} caliper pistons", x)
    # ---------------- drum round the disc, open to the outside
    a, b = (0.672, 0.902) if f else (0.590, 0.900)
    rd = 0.2135 if f else 0.2100
    turned(f"{T} brake drum", [(0.0700, a + 0.006), (0.1700, a), (rd - 0.012, a), (rd - 0.003, a + 0.003), (rd, a + 0.012), (rd, b), (rd - 0.0012, b + 0.0012), (rd - 0.0030, b), (rd - 0.0035, a + 0.016), (rd - 0.014, a + 0.0045), (0.1700, a + 0.0045), (0.0700, a + 0.0105)], "Wheels", "Carbon", 160, x, 32, True)
    if f:
        turned("Front drum band", [(rd + 0.0004, b - 0.018), (rd + 0.0009, b - 0.0175), (rd + 0.0009, b - 0.0025), (rd + 0.0004, b - 0.002)], "Wheels", "Hub ring", 160, x, 30)


def build():
    for tag, a in AXLES.items():
        wheel(tag, a["x"], a["inner"], a["tread"])
        brakes(tag, a["x"], a["inner"])
