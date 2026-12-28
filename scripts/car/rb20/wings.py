"""Front wing (four elements, endplates, brackets), rear wing (main plane, flap, endplates, pylon, actuator) and the double beam wing."""
from kit import *

# ------------------------------------------------------------------ front wing
# y: leading edge x z, trailing edge x z, thickness and camber as shares of the chord (centimetres, left half)
FW = {
    1: [(0, 311.4, 18.9, 286.0, 17.1, .125, .02), (7, 310.0, 18.9, 286.0, 17.3, .125, .02), (13, 307.2, 18.8, 286.0, 17.6, .120, .03), (20, 303.7, 19.0, 284.2, 16.9, .085, .02), (30, 298.8, 18.7, 280.5, 16.2, .065, .02), (45, 291.9, 17.5, 273.9, 15.4, .060, .02),
        (60, 284.8, 16.1, 265.0, 14.9, .058, .025), (75, 278.1, 15.0, 256.2, 14.7, .052, .02), (86, 273.8, 14.8, 254.0, 14.9, .050, .015), (92, 271.4, 14.5, 254.0, 14.7, .055, .01), (95.4, 270.0, 14.6, 254.0, 15.0, .058, .0)],
    2: [(6, 299.0, 20.4, 277.0, 21.3, .050, .045), (13, 298.4, 20.6, 277.2, 21.3, .055, .045), (20, 293.8, 20.1, 275.4, 21.0, .055, .04), (30, 288.1, 19.4, 271.1, 20.3, .055, .04), (45, 278.9, 18.1, 262.5, 19.4, .056, .04),
        (60, 267.4, 17.0, 250.4, 18.0, .056, .045), (75, 258.1, 16.0, 241.8, 16.3, .058, .045), (86, 255.4, 16.0, 238.8, 16.1, .058, .04), (92, 254.7, 16.2, 236.6, 16.8, .058, .03), (95.0, 254.4, 17.2, 236.4, 18.8, .058, .02), (96.6, 254.2, 19.4, 236.4, 21.8, .060, .0), (97.3, 254.0, 22.2, 236.4, 25.0, .060, .0)],
    3: [(7, 278.6, 23.0, 265.5, 28.6, .060, .10), (13, 278.4, 23.0, 264.9, 28.4, .062, .10), (20, 276.7, 23.0, 262.5, 27.7, .062, .09), (30, 272.0, 21.8, 258.0, 27.0, .062, .09), (45, 263.2, 20.5, 248.5, 24.8, .060, .10),
        (60, 251.3, 19.3, 237.5, 22.6, .062, .11), (75, 242.8, 17.9, 228.5, 20.3, .064, .10), (86, 239.7, 17.1, 226.6, 18.8, .066, .08), (92, 236.6, 17.4, 225.6, 19.2, .070, .05), (95.2, 236.0, 19.2, 225.4, 21.8, .070, .02), (96.8, 235.8, 21.8, 225.4, 25.0, .070, .0), (97.4, 235.7, 24.8, 225.4, 28.2, .070, .0)],
    4: [(7, 269.4, 29.0, 260.0, 32.0, .065, .09), (13, 268.7, 29.1, 259.2, 32.2, .066, .09), (20, 266.4, 28.6, 256.6, 32.9, .066, .09), (30, 261.2, 27.8, 251.7, 32.9, .066, .10), (45, 251.8, 26.2, 240.3, 30.5, .064, .10),
        (60, 241.7, 23.7, 228.3, 28.2, .062, .10), (75, 232.6, 21.5, 220.0, 24.8, .064, .10), (86, 230.6, 20.0, 219.6, 22.2, .068, .08), (92, 229.8, 19.8, 220.6, 21.8, .072, .05), (95.4, 229.4, 21.6, 221.2, 24.0, .072, .02), (97.0, 229.2, 24.4, 221.4, 27.0, .072, .0), (97.5, 229.1, 27.4, 221.4, 30.0, .072, .0)],
}


def element(rows):
    """leading and trailing edge as functions of the span, shapes as functions of 0..1"""
    r = np.array(rows, float)
    le = np.column_stack([r[:, 1], r[:, 0], r[:, 2]]) / 100
    te = np.column_stack([r[:, 3], r[:, 0], r[:, 4]]) / 100
    s = chord(le)
    f = tab(np.column_stack([s, r[:, 5:7]]))
    return le, te, f


def fw_at(i, y):
    """leading and trailing edge of element i at the span y (metres)"""
    r = np.array(FW[i], float) / 100
    k = [np.interp(y, r[:, 0], r[:, c]) for c in (1, 2, 3, 4)]
    return A(k[0], y, k[1]), A(k[2], y, k[3])


def endplate_front():
    lead = Curve([(2.706, 0.1455), (2.690, 0.175), (2.664, 0.222), (2.628, 0.280), (2.580, 0.342), (2.518, 0.402), (2.450, 0.446), (2.385, 0.474), (2.335, 0.487)]).even(46)
    out = [tuple(p) for p in lead] + [(2.262, 0.490), (2.256, 0.485), (2.250, 0.36), (2.246, 0.24), (2.248, 0.156), (2.256, 0.1455)]

    def bend(x, b):
        k = 1 - smooth(0.1455, 0.215, b)
        return np.stack([x, 0.9765 - 0.030 * k**2.0 + (x - 2.45) * 0.012, b], -1)

    plate("Front wing endplate", out, 0.0052, "Front_Wing", "Paint carbon", bend)
    # dive plane outside, a shelf that rises and curls up at its edge
    u, v = np.meshgrid(np.linspace(0, 1, 60), np.linspace(0, 1, 18), indexing="ij")
    w = 0.040 * smooth(0, 0.45, u) + 0.001
    x = 2.522 - u * 0.276
    z = 0.262 + 0.020 * u + 0.062 * u**2 + 0.010 * v**3 * smooth(0, 0.5, u)
    P = np.stack([x, 0.9775 + (x - 2.45) * 0.012 + v * w, z], -1)
    sheet("Front wing dive plane", P, "Front_Wing", "Carbon", solid=0.0028, flip=True)
    # skid under the outer edge
    plate("Front wing skid", [(2.60, 0.1335), (2.61, 0.148), (2.38, 0.148), (2.37, 0.136)], 0.006, "Front_Wing", "Carbon", lambda x, b: np.stack([x, np.full_like(x, 0.936), b], -1))


def bracket(i, j, y, name, h=0.0085):
    """thin hook that holds element j to element i"""
    _, t = fw_at(i, y)
    l, u = fw_at(j, y)
    d = (u - l) / np.linalg.norm(u - l)
    a = t + A(0.024, 0, 0.0015)
    m = (t + l) / 2 + A(0.004, 0, 0.014)
    b = l + d * 0.020 + A(0, 0, 0.0065)
    c = l + d * 0.040 + A(0, 0, 0.0070)
    bar(name, [a, t + A(0.004, 0, 0.0065), m, b, c], 0.0042, "Front_Wing", "Carbon", 14, (0.40, 1.0), n=22)


def front():
    for i, rows in FW.items():
        le, te, f = element(rows)
        wing(f"Front wing element {i}", le, te, "Front_Wing", "Paint carbon" if i < 3 else "Carbon wing", lambda k: float(f(k)[0, 0]), lambda k: float(f(k)[0, 1]), 44, 150, 0.0012 if i > 1 else 0.0014, peak=0.45)
    endplate_front()
    for i, j, ys in ((1, 2, (0.285, 0.50, 0.735)), (2, 3, (0.235, 0.475, 0.665, 0.845)), (3, 4, (0.44, 0.62, 0.835))):
        for y in ys:
            bracket(i, j, y, f"Front wing bracket {i}{j} {int(y * 1000)}")
    # flap adjuster with its red cap, on top of the fourth element's inner end
    l, t = fw_at(4, 0.238)
    _, t3 = fw_at(3, 0.238)
    q = [l + A(0.018, 0, -0.002), l + A(0.006, 0, 0.013), l + A(-0.012, 0, 0.020), l + A(-0.034, 0, 0.025)]
    bar("Flap adjuster", q, lambda k: 0.0075 + 0.002 * math.sin(k * PI), "Front_Wing", "Carbon", 20, (0.8, 1.0), n=16)
    bar("Flap adjuster cap", [q[1] + A(0.0006, 0, 0.002), q[1] + A(0.0125, 0, 0.0045)], 0.0072, "Front_Wing", "Red plastic", 20)
    plate("Flap hinge plate", [(l[0] + 0.030, l[2] - 0.052), (l[0] + 0.022, l[2] + 0.002), (l[0] - 0.02, l[2] + 0.018), (l[0] - 0.075, l[2] + 0.044), (l[0] - 0.082, l[2] + 0.036), (l[0] - 0.02, l[2] - 0.004), (l[0] + 0.012, l[2] - 0.05)], 0.0026, "Front_Wing", "Carbon",
          lambda x, b: np.stack([x, np.full_like(x, 0.2215), b], -1))


# ------------------------------------------------------------------ rear wing
RW_MAIN = [(0, 191.2, 81.2, 229.2, 86.0, .046, .150), (12, 191.2, 81.2, 229.2, 86.0, .046, .150), (25, 191.1, 81.3, 229.2, 86.1, .046, .149), (38, 191.0, 81.7, 229.1, 86.8, .046, .139), (46, 191.0, 82.7, 228.9, 87.5, .046, .112), (52, 191.0, 83.9, 228.7, 88.0, .046, .078),
           (56, 191.0, 84.8, 227.6, 87.8, .046, .045), (58.2, 191.0, 85.3, 226.0, 87.0, .044, .020)]
RW_FLAP = [(0, 219.7, 85.9, 230.7, 99.9), (12, 219.7, 85.9, 230.7, 99.9), (25, 219.7, 85.9, 230.7, 99.9), (40, 219.7, 86.6, 230.6, 99.9), (51.3, 220.1, 88.0, 230.3, 99.6), (56, 220.4, 88.1, 230.2, 99.4), (59.2, 220.8, 87.6, 230.1, 99.0), (60.2, 221.0, 87.2, 230.0, 98.6)]
# the endplate seen from behind: (y, z) from its foot to where it rolls into the main plane
RW_SIDE = Curve([(0.424, 0.408), (0.440, 0.450), (0.461, 0.500), (0.490, 0.560), (0.518, 0.622), (0.544, 0.695), (0.569, 0.770), (0.587, 0.818), (0.5955, 0.841), (0.5950, 0.8505), (0.5880, 0.8555), (0.5760, 0.8560)])


def rear():
    r = np.array(RW_MAIN, float)
    s = chord(np.column_stack([-r[:, 1], r[:, 0], r[:, 2]]))
    f = tab(np.column_stack([s, r[:, 5:7]]))
    le, te = np.column_stack([-r[:, 1], r[:, 0], r[:, 2]]) / 100, np.column_stack([-r[:, 3], r[:, 0], r[:, 4]]) / 100
    wing("Rear wing main plane", le, te, "Rear_Wing", "Paint carbon", lambda k: float(f(k)[0, 0]), lambda k: float(f(k)[0, 1]), 56, 130, 0.0016, peak=0.42)
    r = np.array(RW_FLAP, float)
    le, te = Curve(np.column_stack([-r[:, 1], r[:, 0], r[:, 2]]) / 100), Curve(np.column_stack([-r[:, 3], r[:, 0], r[:, 4]]) / 100)
    q = np.linspace(0, 1, 2001)
    Y = le(q)[:, 1]
    for name, a, b in (("Rear wing flap", 0.0, 0.5135), ("Rear wing flap tip", 0.5165, 0.602)):
        k = np.interp(np.linspace(a, b, 26), Y, q)
        wing(name, le(k), te(k), "Rear_Wing", "Paint carbon", 0.060, 0.115, 48, 90 if a == 0 else 40, 0.0016, peak=0.42)
    # endplate
    path = RW_SIDE.even(400)
    arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
    top = 330
    b_of = lambda z: float(np.interp(z, path[:top, 1], arc[:top]))
    end = arc[-1]
    o = [(-1.915, end), (-2.366, end), (-2.374, end - 0.012), (-2.376, b_of(0.80)), (-2.374, b_of(0.672)), (-2.369, b_of(0.650)), (-2.352, b_of(0.622)), (-2.349, b_of(0.600)), (-2.346, b_of(0.452)), (-2.338, b_of(0.434)), (-2.322, b_of(0.427)), (-2.06, b_of(0.412)), (-2.052, b_of(0.416)),
         (-2.036, b_of(0.52)), (-2.018, b_of(0.62)), (-2.002, b_of(0.685)), (-1.985, b_of(0.722)), (-1.955, b_of(0.745)), (-1.926, b_of(0.762)), (-1.914, b_of(0.782)), (-1.911, b_of(0.82))]

    def bend(x, b):
        return np.stack([x, np.interp(b, arc, path[:, 0]), np.interp(b, arc, path[:, 1])], -1)

    plate("Rear wing endplate", o, 0.0062, "Rear_Wing", "Paint carbon", bend)
    # swan-neck pylon
    back = Curve([(-1.736, 0.585), (-1.768, 0.625), (-1.771, 0.72), (-1.770, 0.80), (-1.773, 0.866), (-1.782, 0.905), (-1.802, 0.930), (-1.835, 0.944), (-1.880, 0.950), (-1.930, 0.9455), (-1.975, 0.9455), (-2.005, 0.960), (-2.045, 0.9955)]).even(60)
    front_ = Curve([(-2.076, 0.905), (-2.040, 0.880), (-1.997, 0.847), (-1.984, 0.820), (-1.984, 0.792), (-1.960, 0.798), (-1.925, 0.812), (-1.898, 0.8145), (-1.874, 0.802), (-1.861, 0.775), (-1.856, 0.72), (-1.852, 0.64), (-1.850, 0.585)]).even(60)
    plate("Rear wing pylon", [tuple(p) for p in back] + [tuple(p) for p in front_], lambda x, z: 0.021 + 0 * x, "Rear_Wing", "Paint carbon", mirror=False)
    # actuator pod and its rod
    c = Curve([(-1.985, 0, 0.915), (-2.04, 0, 0.945), (-2.10, 0, 0.972), (-2.150, 0, 0.9615), (-2.185, 0, 0.9535)])
    bar("DRS actuator", c.even(9), lambda k: 0.006 + 0.026 * math.sin(min(1, k * 1.55 + 0.1) * PI * 0.5) * (1 - 0.45 * k), "Rear_Wing", "Paint carbon", 32, (0.80, 1.12), n=40, mirror=False)
    bar("DRS rod", [(-2.175, 0, 0.956), (-2.262, 0, 0.927)], 0.0045, "Rear_Wing", "Titanium", 20, mirror=False)
    plate("DRS bracket", [(-2.246, 0.921), (-2.262, 0.940), (-2.282, 0.948), (-2.272, 0.926), (-2.258, 0.912)], 0.012, "Rear_Wing", "Carbon", mirror=False)
    beam()


def beam():
    lo = [(6.5, 220.5, 47.0, 226.0, 51.0), (10, 221.8, 48.6, 227.4, 54.2), (15, 222.8, 49.0, 228.4, 56.0), (20, 223.3, 49.2, 228.9, 56.3), (30, 222.6, 49.3, 228.4, 56.4), (40, 221.4, 49.5, 227.3, 56.0), (45.2, 220.6, 49.6, 226.4, 54.9)]
    hi = [(6.5, 221.5, 52.5, 226.0, 55.5), (10, 222.6, 54.2, 226.8, 58.4), (15, 223.2, 55.0, 227.4, 61.2), (20, 223.4, 55.5, 227.5, 62.8), (30, 222.9, 55.7, 227.2, 64.0), (40, 222.2, 54.8, 226.3, 63.7), (47.2, 221.3, 53.9, 225.3, 61.7)]
    for name, rows, lean in (("Beam wing lower", lo, 2.6), ("Beam wing upper", hi, 3.6)):
        r = np.array(rows, float)
        k = smooth(30, r[-1, 0], r[:, 0]) * lean  # the ends follow the leaning endplate
        wing(name, np.column_stack([-r[:, 1], r[:, 0], r[:, 2]]) / 100, np.column_stack([-r[:, 3], r[:, 0] + k, r[:, 4]]) / 100, "Rear_Wing", "Carbon", 0.075, 0.10, 32, 70, 0.0012)


def build():
    front()
    rear()
