"""Cockpit: liner, moulded seat with pads, six-point belts, headrest, steering wheel, column, switches, pedals, front deflector, rear deck."""
from kit import *

C = "Cockpit"

# half width of the headrest's outer and inner edge along x
OUTER = tab([(0.00, 0.264), (0.10, 0.262), (0.20, 0.2665), (0.30, 0.270), (0.40, 0.2665), (0.44, 0.2590), (0.48, 0.2480), (0.55, 0.2300), (0.60, 0.2165), (0.65, 0.2030), (0.70, 0.1905), (0.75, 0.1780), (0.80, 0.1640)])
INNER = tab([(0.00, 0.163), (0.15, 0.163), (0.24, 0.158), (0.34, 0.151), (0.42, 0.1530), (0.50, 0.1610), (0.60, 0.1640), (0.80, 0.1560)])
SIDE = tab([(0.00, 0.7480), (0.10, 0.7470), (0.190, 0.7435), (0.222, 0.7390), (0.243, 0.7290), (0.270, 0.7050), (0.300, 0.6780), (0.330, 0.6570), (0.360, 0.6455), (0.40, 0.6415), (0.46, 0.6405), (0.66, 0.6405), (0.72, 0.6450), (0.80, 0.6560)])


def headrest_z(x, y):
    y = np.abs(y)
    x = np.asarray(x, float)
    s = SIDE(x.ravel())[:, 0].reshape(x.shape)
    return s + 0.043 * (1 - smooth(0.020, 0.125, y)) * (1 - smooth(0.10, 0.16, x)) + 0.002 * np.sin(np.clip((y - 0.163) / 0.1, 0, 1) * PI)


def headrest():
    x, y = np.linspace(0.004, 0.802, 260), np.linspace(-0.004, 0.280, 100)
    X, Y = np.meshgrid(x, y, indexing="ij")
    P = np.stack([X, Y, headrest_z(X, Y)], -1)
    bay = lambda V: np.linalg.norm(np.stack([np.maximum(0, 0.150 - V[:, 0]), np.maximum(0, V[:, 1] - (INNER(V[:, 0])[:, 0] - 0.055))], -1), axis=1) - 0.055
    # painted navy on top and in front, the sides towards the helmet and the rear are padded in yellow
    zone = lambda V: np.minimum(bay(V) - 0.0135, V[:, 0] - 0.105 + 0.30 * np.maximum(0, 0.215 - V[:, 1]) ** 1.2)
    for name, s, material, deep in (("Headrest", 0, "Paint", 0), ("Headrest, inside", 1, "Headrest", 0.170), ("Headrest, front inside", 2, "Black plastic", 0.100)):
        p = Panel(P, 1 if normals(P)[100, 50, 2] > 0 else -1)
        p.cut(lambda V: V[:, 1], rim=False)
        p.cut(zone if s == 0 else lambda V: -zone(V), rim=False)
        if s:
            p.cut(lambda V: (0.335 - V[:, 0]) * (1 if s == 1 else -1), rim=False)
        p.edge.clear()
        # outer edge
        p.cut(lambda V: np.minimum(OUTER(V[:, 0])[:, 0] - V[:, 1], np.minimum(V[:, 0] - 0.013, 0.792 - V[:, 0]))).rim(0.0065, 0.045, only=p.ncut, steps=7)
        # room for the head and the driver: a rounded bay open to the front
        if s:
            p.cut(bay).rim(0.0110, deep, only=p.ncut, steps=9)
        p.put(name, C, material)
    # the black pad behind the helmet
    y, z = np.linspace(-0.082, 0.074, 74), np.linspace(0.640, 0.785, 80)
    Y, Z = np.meshgrid(y, z, indexing="ij")
    P = np.stack([0.0985 + 0.016 * np.maximum(0, np.cos((Y + 0.0065) / 0.0815 * PI / 2)) ** 0.7 - 0.10 * np.maximum(0, Z - 0.745) ** 1.35 * 3, Y, Z], -1)
    p = Panel(P, 1 if normals(P)[30, 30, 0] > 0 else -1)
    p.cut(lambda V: box(V, A(-0.0745, 0.655), A(0.0615, 0.7665), 0.022, (1, 2))).rim(0.0075, 0.030, steps=6)
    p.put("Headrest pad", C, "Foam", False)
    # two straps to pull the headrest out, and its fixing pins
    for s in (1,):
        bar("Headrest pin", [(0.725, 0.170, 0.640), (0.7252, 0.170, 0.652)], 0.006, C, "Red plastic", 24)
        bar("Headrest rear pin", [(0.040, 0.215, 0.750), (0.0402, 0.215, 0.7625)], 0.006, C, "Red plastic", 24)


def rear_deck():
    """between headrest and airbox"""
    x, y = np.linspace(0.020, -0.150, 50), np.linspace(0, 0.200, 60)
    X, Y = np.meshgrid(x, y, indexing="ij")
    k = smooth(0.02, -0.05, X)
    Z = headrest_z(np.zeros_like(X), Y) - 0.0030 + 0.006 * k * smooth(0.13, 0.19, Y)
    P = np.stack([X, Y, Z], -1)
    sheet("Rear deck", P, C, "Paint", flip=normals(P)[20, 20, 2] < 0)


LINER = [
    (0.090, "16.4,62 19.5,58 20.5,50 19.5,40 16,32 11,22 7,12.5 3.5,11.2 0,11"),
    (0.200, "16.6,61 21.5,56.5 22.8,46 20.0,37 17.5,31 12,20 8,12.2 4,11 0,10.8"),
    (0.400, "16.8,61 22.8,57 23.4,46 20.3,36.8 18.3,31 12.5,20 8.5,12.2 4,11 0,10.8"),
    (0.600, "16.8,61 22.0,56.9 22.0,46 18.6,36.5 17.2,31 11.5,20 8.2,12.2 4,11 0,10.8"),
    (0.800, "14.6,63 18.2,56 18.2,46 17.2,36.5 15.6,31 10.4,20 7.7,13 4,11.8 0,11.6"),
    (0.920, "9.0,63.5 14.4,56 14.8,46 13.8,36.5 12.2,31 8.4,22 6.2,15.4 3.4,14 0,13.8"),
    (1.040, "3.0,62.5 9.6,54 10.8,46 9.8,36.5 8.6,30.3 6.4,22.5 4.6,17 2.4,15.8 0,15.6"),
]


def liner():
    R = np.array([np.column_stack([np.full(len(cm(s)), x), cm(s)]) for x, s in LINER])
    s = Skin(R, (2e-5, 2e-5))
    P = s.at(np.linspace(0, 1, 110), np.linspace(0, 1, 90))
    N = normals(P)
    flip = np.sum(N * (P - A(0.5, 0, 0.42))) > 0
    sheet("Cockpit liner", P, C, "Carbon satin", flip=flip)
    # front bulkhead with the pedals before it, rear bulkhead
    for x, f, nm in ((1.036, 1, "Front bulkhead"), (0.0935, -1, "Rear bulkhead")):
        o = P[-1] if f > 0 else P[0]
        n = len(o)
        c = np.column_stack([np.full(n, x), np.zeros(n), o[:, 2]])
        G = np.stack([c + (np.column_stack([np.full(n, x), o[:, 1], o[:, 2]]) - c) * t for t in np.linspace(0, 1, 6)])
        sheet(nm, G, C, "Carbon satin", flip=(normals(G)[2, n // 2, 0] > 0) == (f > 0))


# ------------------------------------------------------------------ seat
SPINE = Curve([(0.955, 0, 0.322), (0.905, 0, 0.276), (0.860, 0, 0.212), (0.815, 0, 0.150), (0.770, 0, 0.128), (0.700, 0, 0.119), (0.620, 0, 0.131), (0.540, 0, 0.170), (0.460, 0, 0.224), (0.380, 0, 0.278), (0.290, 0, 0.338), (0.215, 0, 0.415), (0.172, 0, 0.495), (0.148, 0, 0.560), (0.138, 0, 0.610)])
WIDTH = tab([(0.0, 0.118), (0.12, 0.135), (0.30, 0.148), (0.45, 0.156), (0.60, 0.160), (0.75, 0.172), (0.86, 0.182), (0.94, 0.172), (1.0, 0.140)])
HIGH = tab([(0.0, 0.075), (0.12, 0.100), (0.30, 0.125), (0.45, 0.130), (0.60, 0.120), (0.75, 0.125), (0.86, 0.105), (0.94, 0.060), (1.0, 0.012)])


def seat_at(s, q, off=0.0):
    """s along the back (0 knees .. 1 shoulders), q across (-1 .. 1)"""
    s, q = np.broadcast_arrays(np.asarray(s, float), np.asarray(q, float))

    def raw(s, q):
        c = SPINE(np.clip(s, 0, 1).ravel()).reshape(*s.shape, 3)
        t = SPINE(np.clip(s + 1e-3, 0, 1).ravel()) - SPINE(np.clip(s - 1e-3, 0, 1).ravel())
        t = (t / np.linalg.norm(t, axis=1, keepdims=True)).reshape(*s.shape, 3)
        n = np.stack([-t[..., 2], np.zeros_like(s), t[..., 0]], -1)
        n = n * np.where(n[..., 2:3] < 0, -1, 1)
        w = WIDTH(np.clip(s, 0, 1).ravel())[:, 0].reshape(s.shape)
        h = HIGH(np.clip(s, 0, 1).ravel())[:, 0].reshape(s.shape)
        a = np.abs(q) * PI / 2
        return c + n * (h * (1 - np.cos(a)) ** 1.25)[..., None] + A(0, 1, 0) * (np.sign(q) * w * np.sin(a) ** 0.80)[..., None]

    P = raw(s, q)
    if off is None:
        return P
    e = 2e-3
    a, b = raw(np.clip(s + e, 0, 1), q) - raw(np.clip(s - e, 0, 1), q), raw(s, np.clip(q + e, -1, 1)) - raw(s, np.clip(q - e, -1, 1))
    N = np.cross(a, b)
    N /= np.maximum(1e-9, np.linalg.norm(N, axis=-1, keepdims=True))
    m = A(0.55, 0, 0.42) - P
    N = N * np.where(np.sum(N * m, -1, keepdims=True) < 0, -1, 1)
    return P + N * np.asarray(off, float)[..., None], N


def seat():
    s, q = np.meshgrid(np.linspace(0, 1, 120), np.linspace(0, 1, 60), indexing="ij")
    P, N = seat_at(s, q)
    o = 1 if np.sum(normals(P) * N) > 0 else -1
    p = Panel(P, o)
    p.cut(lambda V: V[:, 1], rim=False)
    p.border()
    for e in [e for e in p.edge if abs(p.V[e[0]][1]) < 1e-4 and abs(p.V[e[1]][1]) < 1e-4]:
        p.edge.pop(e)
    p.rim(0.004, 0.010, steps=5)
    p.put("Seat", C, "Carbon")
    sheet("Seat, outside", P - N * 0.0055, C, "Carbon satin", flip=o > 0)
    # pads
    for i, (a, b, w) in enumerate(((0.36, 0.55, 0.70), (0.60, 0.75, 0.62), (0.785, 0.955, 0.66))):
        s, q = np.meshgrid(np.linspace(a - 0.01, b + 0.01, 60), np.linspace(-w - 0.03, w + 0.03, 70), indexing="ij")
        P, N = seat_at(s, q, 0.0055)
        S_, Q_ = s.ravel(), q.ravel()
        p = Panel(P, 1 if np.sum(normals(P) * N) > 0 else -1)
        # trimmed in its own coordinates
        UV = {tuple(np.round(v, 6)): (x, y) for v, x, y in zip(P.reshape(-1, 3), S_, Q_)}
        from_s = Curve(P[:, 35]).even
        d = np.linalg.norm(np.diff(P[:, 35], axis=0), axis=1).sum()
        w_ = np.linalg.norm(np.diff(P[30], axis=0), axis=1).sum() / 2
        uu = (s - a) / (b - a) * d
        vv = q / (w + 0.03) * w_
        val = lambda V, uu=uu, vv=vv, d=d, w_=w_: rounded(V, P.reshape(-1, 3), uu.ravel(), vv.ravel(), d, w_ * w / (w + 0.03))
        p.cut(val).rim(0.0035, 0.0058, steps=5)
        p.put(f"Seat pad {i + 1}", C, "Foam", False)


def rounded(V, P, u, v, d, w, r=0.022):
    """rounded rectangle in the coordinates of a grid: looks up the nearest grid points"""
    if len(V) == len(P) and np.allclose(V[:50], P[:50]):
        a, b = u, v
    else:
        a, b = np.zeros(len(V)), np.zeros(len(V))
        for k in range(0, len(V), 800):
            D = np.linalg.norm(V[k:k + 800, None] - P[None], axis=2)
            i = np.argsort(D, 1)[:, :4]
            g = 1 / np.maximum(1e-7, np.take_along_axis(D, i, 1)) ** 2
            g /= g.sum(1, keepdims=True)
            a[k:k + 800], b[k:k + 800] = (u[i] * g).sum(1), (v[i] * g).sum(1)
    q = np.stack([np.abs(a - d / 2) - (d / 2 - r), np.abs(b) - (w - r)], -1)
    return r - (np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0))


def strap(name, path, width=0.044, thick=0.0022, lift=0.013, material="Belt", mirror=True):
    """belt lying in the seat: path of (s, q)"""
    c = Curve([(a, b, 0) for a, b in path]).even(70)
    P, N = seat_at(c[:, 0], c[:, 1], lift + 0.0015 * np.sin(np.linspace(0, 9, 70)))
    T = np.gradient(P, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True)
    W = np.cross(N, T)
    W /= np.linalg.norm(W, axis=1, keepdims=True)
    N = np.cross(T, W)
    rows = []
    g = np.arange(28) / 28 * 2 * PI
    for p, w, n in zip(P, W, N):
        y, z = np.sign(np.cos(g)) * np.abs(np.cos(g)) ** 0.25 * width / 2, np.sign(np.sin(g)) * np.abs(np.sin(g)) ** 0.6 * thick / 2
        rows.append(p + np.outer(y, w) + np.outer(z, n))
    loft(name, rows, C, material, (True, True), mirror, 40)
    return P, N, T, W


def belts():
    P, N, T, W = strap("Shoulder belt", [(0.985, 0.42), (0.90, 0.36), (0.78, 0.30), (0.66, 0.20), (0.575, 0.12), (0.535, 0.075)])
    # adjuster on the shoulder belt
    i = 38
    f = Frame(P[i], W[i], T[i], N[i])
    plate("Belt adjuster", [(-0.027, -0.012), (0.027, -0.012), (0.027, 0.014), (-0.027, 0.014)], 0.004, C, "Metal", lambda a, b: f(a, b, 0.0035))
    strap("Lap belt", [(0.505, 1.0), (0.510, 0.75), (0.515, 0.45), (0.520, 0.12)], 0.044)
    strap("Crotch belt", [(0.36, 0.16), (0.43, 0.12), (0.505, 0.07)], 0.030)
    p, n = seat_at(np.array([0.522]), np.array([0.0]), 0.020)
    t = SPINE(np.array([0.53]))[0] - SPINE(np.array([0.51]))[0]
    t /= np.linalg.norm(t)
    f = Frame(p[0], (0, 1, 0), t, n[0])
    knobs("Belt buckle", f, [(0, 0, [(0.028, -0.010), (0.0290, -0.004), (0.0290, 0.004), (0.0275, 0.0065), (0.020, 0.0070), (0.0195, 0.0095), (0.0180, 0.0105), (0.001, 0.0108)])], C, "Metal", 64)
    knobs("Buckle lever", f, [(0, 0, [(0.0175, 0.0100), (0.0175, 0.0130), (0.0165, 0.0142), (0.001, 0.0145)], 3, 0.32)], C, "Red plastic", 72)


# ------------------------------------------------------------------ steering wheel
TH = math.radians(7)
WHEEL = Frame((0.7030, 0, 0.5870), (0, 1, 0), (math.sin(TH), 0, math.cos(TH)), (-math.cos(TH), 0, math.sin(TH)))
FACE = [(0, 8.2), (7.4, 8.2), (8.7, 7.7), (9.3, 6.6), (9.5, 3.6), (9.5, 0.4), (9.2, -2.9), (8.3, -5.6), (6.6, -7.7), (4.4, -8.6), (0, -8.6)]
BUTTONS = [  # a, b (cm), colour, radius (cm)
    (6.95, 6.55, "Red", 0.62), (6.95, 4.35, "Blue", 0.62), (6.95, 2.15, "Green", 0.62), (8.25, 0.15, "Yellow", 0.55),
    (-6.95, 6.55, "Green", 0.62), (-6.95, 4.35, "White", 0.62), (-6.95, 2.15, "Yellow", 0.62), (-8.25, 0.15, "Blue", 0.55),
    (3.35, -6.35, "White", 0.55), (-3.35, -6.35, "Red", 0.55), (7.35, -2.05, "Orange", 0.52), (-7.35, -2.05, "White", 0.52),
]
DIALS = [(4.75, -2.25, 1.30), (-4.75, -2.25, 1.30), (0.0, -4.95, 1.38)]


def steering_wheel():
    W = WHEEL
    o = [(a / 100, b / 100) for a, b in FACE + [(-a, b) for a, b in FACE[-2:0:-1]]]
    k = Curve([(a, b, 0) for a, b in o + o[:1]], power=1.0)
    plate("Steering wheel body", o, 0.0200, C, "Carbon", lambda a, b: W(a, b, -0.0100), False, edge=0.35)
    # face with its printing: its own sheet with (a, b) as the picture's place
    a, b = np.meshgrid(np.linspace(-0.099, 0.099, 180), np.linspace(-0.090, 0.086, 160), indexing="ij")
    P = W(a, b, 0.00035)
    p = Panel(P, 1 if normals(P)[90, 80, 0] < 0 else -1)
    p.UV = np.stack([(a.ravel() + 0.099) / 0.198, (b.ravel() + 0.090) / 0.176], -1)
    inside = np.array(o)
    p.cut(lambda V: poly(np.stack([V[:, 1], np.zeros(len(V)), (V - W.o) @ W.M[1]], -1), inside * 0.962, 0.004))
    p.edge.clear()
    p.put("Steering wheel face", C, "Wheel face", False)
    # display
    plate("Display frame", [(-0.0495, 0.0130), (0.0495, 0.0130), (0.0495, 0.0665), (-0.0495, 0.0665)], 0.0050, C, "Black plastic", lambda a, b: W(a, b, 0.0020), False)
    a, b = np.meshgrid(np.linspace(-0.0455, 0.0455, 12), np.linspace(0.0160, 0.0625, 8), indexing="ij")
    P = W(a, b, 0.0050)
    p = Panel(P, 1 if normals(P)[6, 4, 0] < 0 else -1)
    p.UV = np.stack([(a.ravel() + 0.0455) / 0.091, (b.ravel() - 0.0160) / 0.0465], -1)
    p.put("Display", C, "Display", False)
    # shift lights: 15, five green, five red, five blue
    for nm, r in (("Green", range(0, 5)), ("Red", range(5, 10)), ("Blue", range(10, 15))):
        knobs(f"Shift lights {nm.lower()}", W, [(0.0406 - i * 0.0058, 0.0725, [(0.0021, 0), (0.0021, 0.0016), (0.0016, 0.0025), (0.0004, 0.0028)]) for i in r], C, f"LED {nm.lower()}", 16)
    # buttons: collar, ring and cap
    knobs("Button collars", W, [(a / 100, b / 100, [(r / 100 + 0.0022, 0), (r / 100 + 0.0022, 0.0030), (r / 100 + 0.0014, 0.0040), (r / 100 + 0.0004, 0.0040), (r / 100 + 0.0002, 0.0015)]) for a, b, _, r in BUTTONS], C, "Black plastic", 32)
    for c in sorted({b[2] for b in BUTTONS}):
        knobs(f"Buttons {c.lower()}", W, [(a / 100, b / 100, [(r / 100, 0.0010), (r / 100, 0.0052), (r / 100 - 0.0007, 0.0062), (r / 100 * 0.55, 0.0060), (0.0003, 0.0057)]) for a, b, q, r in BUTTONS if q == c], C, f"Button {c.lower()}", 32)
    # rotary switches: knurled, with a pointer
    knobs("Rotary switches", W, [(a / 100, b / 100, [(r / 100, 0.0004), (r / 100, 0.0016), (r / 100 * 0.80, 0.0024), (r / 100 * 0.78, 0.0105), (r / 100 * 0.72, 0.0118), (0.0003, 0.0118)], 18, 0.07) for a, b, r in DIALS], C, "Black plastic", 108)
    V = []
    for i, (a, b, r) in enumerate(DIALS):
        g = math.radians((60, 130, 100)[i])
        c_, s_ = math.cos(g), math.sin(g)
        plate(f"Pointer {i + 1}", [(0.0015, -0.0009), (r / 100 * 0.70, -0.0009), (r / 100 * 0.70, 0.0009), (0.0015, 0.0009)], 0.0009, C, "Button white", lambda u, v, a=a, b=b, c_=c_, s_=s_: W(a / 100 + u * c_ - v * s_, b / 100 + u * s_ + v * c_, 0.0121), False)
    # thumb wheels at the edges of the display's lower corners
    for s in (1, -1):
        bar(f"Thumb wheel {'left' if s > 0 else 'right'}", [W(s * 0.0205 - 0.004, -0.0065, 0.0018), W(s * 0.0205 + 0.004, -0.0065, 0.0018)], 0.0085, C, "Button orange" if s > 0 else "Button blue", 36, mirror=False)
        # grips
        path = [W(s * a / 100, b / 100, d / 100) for a, b, d in ((8.6, 7.0, -0.9), (10.6, 7.1, -0.7), (12.1, 6.0, -0.4), (12.75, 3.6, -0.2), (12.7, 0.6, -0.3), (12.2, -2.2, -0.6), (11.2, -4.4, -0.9), (9.4, -5.6, -1.0), (7.9, -5.7, -1.0))]
        bar(f"Grip {'left' if s > 0 else 'right'}", path, lambda k: 1.0, C, "Grip", 40, flat=(0.0125, 0.0150), ref=tuple(W.M[2]), n=70, mirror=False)
        # paddles behind: gears above, clutch below
        plate(f"Gear paddle {'left' if s > 0 else 'right'}", [(s * a, b) for a, b in ((0.045, 0.020), (0.045, 0.052), (0.100, 0.060), (0.121, 0.055), (0.124, 0.020), (0.104, 0.012))], 0.0028, C, "Carbon", lambda a, b: W(a, b, -0.0330 + 0.30 * np.maximum(0, np.abs(a) - 0.09)), False)
        plate(f"Clutch paddle {'left' if s > 0 else 'right'}", [(s * a, b) for a, b in ((0.040, -0.040), (0.040, -0.014), (0.100, -0.006), (0.116, -0.012), (0.114, -0.044), (0.092, -0.050))], 0.0028, C, "Carbon", lambda a, b: W(a, b, -0.0350 + 0.30 * np.maximum(0, np.abs(a) - 0.085)), False)
    # hub, quick release, column
    back = Frame(W.o, W.M[0], W.M[1], -W.M[2])
    knobs("Quick release", back, [(0, 0, [(0.036, 0.018), (0.036, 0.026), (0.033, 0.030), (0.027, 0.031), (0.027, 0.046), (0.033, 0.048), (0.0335, 0.060), (0.030, 0.063), (0.020, 0.064)], 24, 0.03)], C, "Metal", 96)
    c = W(0, 0, -0.060)
    d = A(1.030, 0, 0.500)
    bar("Steering column", [c, lerp(c, d, 0.5), d], 0.0125, C, "Titanium", 32, mirror=False)
    knobs("Wheel screws", W, [(a, b, [(0.0026, 0), (0.0026, 0.0011), (0.0020, 0.0015), (0.0004, 0.0015)]) for a, b in ((0.082, 0.077), (-0.082, 0.077), (0.060, -0.071), (-0.060, -0.071), (0.052, 0.0095), (-0.052, 0.0095))], C, "Screw", 20)


def fittings():
    # deflector round the front of the opening, black with the team's name on it
    g = np.linspace(0, 1, 90)
    e = Curve([(0.874, 0.0, 0), (0.872, 0.035, 0), (0.864, 0.071, 0), (0.850, 0.105, 0), (0.830, 0.130, 0), (0.800, 0.149, 0), (0.768, 0.158, 0)]).even(90)
    h = 0.0450 - 0.0165 * smooth(0.070, 0.150, e[:, 1]) - 0.012 * smooth(0.80, 1.0, g)
    v = np.linspace(0, 1, 14)
    P = np.stack([np.column_stack([e[:, 0] - 0.012 * t * smooth(1, 0.6, g), e[:, 1] * (1 - 0.03 * t), 0.6360 + h * t]) for t in v], 1)
    p = Panel(P, 1 if normals(P)[5, 5, 0] > 0 else -1)
    p.border()
    for q in [q for q in p.edge if abs(p.V[q[0]][1]) < 1e-5 and abs(p.V[q[1]][1]) < 1e-5]:
        p.edge.pop(q)
    p.rim(0.0011, 0.0030, steps=4)
    p.put("Cockpit deflector", C, "Black plastic")
    sheet("Cockpit deflector, inside", P - normals(P) * p.out * 0.0030, C, "Black plastic", flip=p.out > 0)
    # switch panel on the right, brake balance and harness on the left
    plate("Switch panel", [(0.560, 0.478), (0.560, 0.556), (0.690, 0.556), (0.700, 0.545), (0.700, 0.478)], 0.004, C, "Black plastic", lambda a, b: np.stack([a, -0.2160 + 0.22 * np.maximum(0, a - 0.58), b], -1), False)
    f = Frame((0.63, -0.2030, 0.517), (1, 0, 0), (0, 0, 1), (0.21, 0.98, 0))
    knobs("Panel switches", f, [(x, z, [(0.0050, 0), (0.0050, 0.0040), (0.0030, 0.0046), (0.0026, 0.0130), (0.0015, 0.0150), (0.0003, 0.0152)]) for x in (-0.045, -0.018, 0.009, 0.036) for z in (-0.014, 0.018)], C, "Metal", 20)
    bar("Drink tube", [(0.300, 0.190, 0.560), (0.340, 0.170, 0.590), (0.370, 0.140, 0.585), (0.380, 0.115, 0.560)], 0.0045, C, "Black hose", 14)
    bar("Cable harness", [(0.150, 0.205, 0.330), (0.300, 0.212, 0.350), (0.480, 0.205, 0.352), (0.640, 0.190, 0.345), (0.790, 0.165, 0.350)], 0.0085, C, "Black hose", 16)
    bar("Cable harness, thin", [(0.150, 0.212, 0.355), (0.300, 0.219, 0.373), (0.480, 0.212, 0.375), (0.640, 0.196, 0.368), (0.790, 0.170, 0.372)], 0.0045, C, "Black hose", 12)
    bar("Extinguisher pipe", [(0.160, -0.200, 0.300), (0.320, -0.206, 0.330), (0.520, -0.200, 0.335), (0.760, -0.168, 0.340)], 0.0040, C, "Metal", 12, mirror=False)
    # pedals
    for y, w, nm in ((0.052, 0.036, "Brake pedal"), (-0.052, 0.034, "Throttle pedal")):
        plate(nm, [(-w, 0.0), (w, 0.0), (w, 0.150), (-w, 0.150)], 0.007, C, "Carbon", lambda a, b, y=y: np.stack([0.992 + 0.28 * (b - 0.07) + 1.2 * (b - 0.07) ** 2, y + a, 0.215 + b], -1), False)
        bar(nm + " arm", [(1.000, y, 0.290), (1.030, y, 0.250), (1.034, y, 0.190)], 0.008, C, "Titanium", 16, mirror=False)
    plate("Heel rest", [(0.900, -0.115), (0.990, -0.095), (0.990, 0.095), (0.900, 0.115)], 0.005, C, "Carbon", lambda a, b: np.stack([a, b, 0.205 + 0.10 * (a - 0.9)], -1), False)


def build():
    headrest()
    rear_deck()
    liner()
    seat()
    belts()
    steering_wheel()
    fittings()
