"""Front: double wishbones with pull-rod, track rod, tyre deflector. Rear: double wishbones with push-rod, toe link, drive shaft, winglets."""
from kit import *

# name: inner point, outer point, chord and thickness of the streamlined section (m)
FRONT = {
    "Front upper wishbone, front leg": ((1.640, 0.150, 0.5815), (1.7460, 0.655, 0.5085), 0.084, 0.0215),
    "Front upper wishbone, rear leg": ((1.350, 0.186, 0.4360), (1.7020, 0.650, 0.5110), 0.076, 0.0205),
    "Front lower wishbone, front leg": ((1.797, 0.146, 0.3780), (1.7740, 0.655, 0.3290), 0.072, 0.0205),
    "Front lower wishbone, rear leg": ((1.420, 0.176, 0.3290), (1.7560, 0.652, 0.3350), 0.078, 0.0205),
    "Front pull-rod": ((1.7090, 0.156, 0.3330), (1.7880, 0.655, 0.4920), 0.040, 0.0200),
    "Front track rod": ((1.8830, 0.138, 0.3830), (1.8670, 0.652, 0.3290), 0.047, 0.0190),
}
REAR = {
    "Rear upper wishbone, front leg": ((-1.575, 0.060, 0.4560), (-1.7480, 0.600, 0.5450), 0.078, 0.0225),
    "Rear upper wishbone, rear leg": ((-1.795, 0.050, 0.5560), (-1.8010, 0.610, 0.5450), 0.080, 0.0230),
    "Rear lower wishbone, front leg": ((-1.215, 0.170, 0.3150), (-1.7560, 0.612, 0.3000), 0.086, 0.0225),
    "Rear lower wishbone, rear leg": ((-1.876, 0.058, 0.3740), (-1.8000, 0.600, 0.3240), 0.066, 0.0220),
    "Rear push-rod": ((-1.330, 0.150, 0.5610), (-1.7320, 0.575, 0.3080), 0.062, 0.0230),
    "Rear toe link": ((-2.022, 0.050, 0.4180), (-1.9330, 0.606, 0.3940), 0.070, 0.0185),
}


def arm(name, a, b, c, t, coll="Suspension", end=0.020):
    """streamlined arm, thicker where it meets the body, with a clevis and a bolt at the wheel's end"""
    a, b = A(*a), A(*b)

    def section(k):
        g = 1 + 0.30 * (1 - smooth(0, 0.16, k)) + 0.10 * smooth(0.90, 1, k)
        h = 1 + 0.55 * (1 - smooth(0, 0.12, k)) + 0.18 * smooth(0.90, 1, k)
        return c * g, t * h

    m = (a + b) / 2
    bar(name, [a, a + (b - a) * 0.25, m, a + (b - a) * 0.75, b], 0.01, coll, "Suspension carbon", 40, chordwise=section, n=60)
    # bonded sleeve near the body
    d = (b - a) / np.linalg.norm(b - a)
    p = a + d * 0.105
    bar(name + " sleeve", [p, p + d * 0.0065], 0.01, coll, "Carbon", 40, chordwise=(c * 1.045 + 0.0012, t * 1.10 + 0.0010), n=4)


def deflector():
    """Carbon plate beside the front tyre whose top edge rolls outwards over the tread."""
    c = 1.775
    # seen from the side, angle round the wheel: 0 = rear, 90 = top; inner radius .. outer radius
    n, m = 150, 40
    g = np.radians(np.linspace(24, 168, n))
    rin = tab([(24, 0.300), (40, 0.262), (70, 0.222), (110, 0.218), (140, 0.232), (168, 0.262)])(np.degrees(g))[:, 0]
    rout = tab([(24, 0.345), (38, 0.374), (58, 0.394), (80, 0.402), (105, 0.402), (122, 0.396), (140, 0.380), (156, 0.352), (168, 0.318)])(np.degrees(g))[:, 0]
    roll = tab([(24, 0.0), (48, 0.10), (66, 0.70), (80, 1.0), (104, 1.0), (116, 0.62), (134, 0.12), (168, 0.0)])(np.degrees(g))[:, 0]
    P = np.zeros((n, m, 3))
    for i, a in enumerate(g):
        s = np.linspace(0, 1, m)
        r = lerp(rin[i], rout[i], np.minimum(1, s / 0.62))
        q = np.clip((s - 0.62) / 0.38, 0, 1)
        # flat part, then a quarter roll outwards, 105 mm wide at the top
        w = 0.105 * roll[i]
        y = 0.6345 - 0.012 * np.minimum(1, s / 0.62) * (0.4 + 0.6 * roll[i])
        t = q * PI / 2
        r = r + 0.026 * np.sin(np.minimum(1, q * 2.0) * PI / 2) * roll[i] + 0.004 * q * (1 - roll[i])
        y = y + w * (1 - np.cos(np.minimum(1, q * 1.35) * PI / 2)) * 0.55 + w * 0.45 * q**1.4
        P[i] = np.column_stack([c + np.cos(a) * r * -1, y, 0.360 + np.sin(a) * r])
    p = Panel(P, 1 if normals(P)[75, 10, 1] < 0 else -1)
    p.border().rim(0.0014, 0.0042)
    p.put("Front tyre deflector", "Suspension", "Carbon satin")
    q = Panel(P - normals(P) * p.out * 0.0042, -p.out)
    q.put("Front tyre deflector, outside", "Suspension", "Carbon")


def front_corner():
    c = 1.775
    # upright and brake duct on the inside of the drum
    prof = [(0.055, 0.628), (0.120, 0.632), (0.170, 0.644), (0.196, 0.660), (0.206, 0.674)]
    spin("Front duct shell", prof, "Suspension", "Carbon", 128, (c, 0, 0.360), "y", True, 40)
    # scoop that takes air behind the front wing
    rows = []
    for k in np.linspace(0, 1, 26):
        x = lerp(1.972, 1.800, k)
        w, h = lerp(0.046, 0.030, k), lerp(0.150, 0.110, k)
        y, z = lerp(0.606, 0.628, smooth(0, 1, k)), 0.385
        g = np.arange(40) / 40 * 2 * PI
        rows.append(np.column_stack([np.full(40, x) + 0.018 * np.sin(g) * (1 - k), y + np.sign(np.cos(g)) * np.abs(np.cos(g)) ** 0.45 * w / 2, z + np.sign(np.sin(g)) * np.abs(np.sin(g)) ** 0.45 * h / 2]))
    rows = np.array(rows)
    inner = rows.copy()
    ce = rows.mean(1, keepdims=True)
    inner = ce + (rows - ce) * A(1, 0.86, 0.955)
    loft("Front brake duct scoop", np.concatenate([inner[8::-1], rows]), "Suspension", "Carbon", (True, True), True, 40)
    for i in range(3):
        z = 0.345 + i * 0.040
        plate(f"Front duct vane {i + 1}", [(1.955, 0.588), (1.955, 0.626), (1.880, 0.632), (1.880, 0.596)], 0.0022, "Suspension", "Carbon", lambda a, b, z=z: np.stack([a, b, np.full_like(a, z)], -1))
    # winglets below, beside the tyre
    u, v = np.meshgrid(np.linspace(0, 1, 60), np.linspace(0, 1, 24), indexing="ij")
    x = lerp(2.060, 1.450, u)
    s = np.sin(np.clip(u * 1.05, 0, 1) * PI) ** 0.55
    y = 0.648 - (1 - v) ** 1.7 * 0.092 * s
    z = 0.128 - (1 - v) * 0.066 * s - 0.020 * np.sin(u * PI)
    sheet("Front lower winglet", np.stack([x, y, z], -1), "Suspension", "Carbon", solid=0.003, flip=True)
    plate("Front lower winglet stay", [(1.80, 0.085), (1.80, 0.175), (1.74, 0.175), (1.73, 0.085)], 0.003, "Suspension", "Carbon", lambda a, b: np.stack([a, 0.6330 - (0.175 - b) * 0.12, b], -1))
    # brake line and wheel tethers along the arm
    bar("Front brake line", [(1.655, 0.150, 0.553), (1.700, 0.300, 0.540), (1.722, 0.480, 0.522), (1.742, 0.630, 0.498)], 0.0035, "Suspension", "Black hose", 14, n=40)


def rear_corner():
    c = -1.775
    spin("Rear duct shell", [(0.050, 0.556), (0.120, 0.560), (0.170, 0.570), (0.196, 0.582), (0.2045, 0.594)], "Suspension", "Carbon", 128, (c, 0, 0.360), "y", True, 40)
    bar("Drive shaft", [(-1.777, 0.045, 0.3575), (-1.777, 0.600, 0.3595)], 0.0150, "Suspension", "Metal", 32)
    for y in (0.085, 0.545):
        bar(f"Drive shaft joint {int(y * 1000)}", [(-1.777, y - 0.026, 0.3578), (-1.777, y - 0.010, 0.3578), (-1.777, y + 0.010, 0.3582), (-1.777, y + 0.030, 0.3585)], lambda k: 0.017 + 0.020 * math.sin(k * PI) ** 0.6, "Suspension", "Black hose", 36, n=24)
    # stack of winglets behind the rear tyre's inner face
    for i, z in enumerate((0.150, 0.205, 0.260, 0.330, 0.400, 0.462)):
        l = 0.085 if i < 3 else 0.070
        x0 = -1.985
        y1 = 0.560
        o = [(x0, y1 - l), (x0 - 0.004, y1 + 0.012), (x0 - 0.062, y1 + 0.012), (x0 - 0.070, y1 - 0.02), (x0 - 0.066, y1 - l)]
        plate(f"Rear winglet {i + 1}", o, 0.0030, "Suspension", "Carbon", lambda a, b, z=z: np.stack([a, b, z + 0.018 * ((a + 1.985) / 0.07) ** 2 + 0.012 * ((0.56 - b) / 0.08) ** 2], -1))
    plate("Rear winglet plate", [(-1.945, 0.128), (-1.945, 0.480), (-2.052, 0.500), (-2.066, 0.470), (-2.064, 0.170), (-2.050, 0.138)], 0.0032, "Suspension", "Carbon", lambda a, b: np.stack([a, 0.4760 + 0.090 * 0 + 0.012 * np.sin((b - 0.13) / 0.36 * PI), b], -1))
    plate("Rear winglet plate, outside", [(-1.900, 0.120), (-1.900, 0.500), (-2.030, 0.510), (-2.050, 0.480), (-2.050, 0.160), (-2.030, 0.126)], 0.0034, "Suspension", "Carbon", lambda a, b: np.stack([a, 0.5720 + 0 * a, b], -1))
    # scoop in front of the rear wheel
    rows = []
    for k in np.linspace(0, 1, 24):
        x = lerp(-1.475, -1.690, k)
        w, h = lerp(0.032, 0.026, k), lerp(0.205, 0.180, k)
        y, z = lerp(0.538, 0.566, smooth(0, 1, k)), 0.375
        g = np.arange(40) / 40 * 2 * PI
        rows.append(np.column_stack([np.full(40, x) - 0.020 * np.sin(g) * (1 - k), y + np.sign(np.cos(g)) * np.abs(np.cos(g)) ** 0.45 * w / 2, z + np.sign(np.sin(g)) * np.abs(np.sin(g)) ** 0.45 * h / 2]))
    rows = np.array(rows)
    ce = rows.mean(1, keepdims=True)
    loft("Rear brake duct scoop", np.concatenate([(ce + (rows - ce) * A(1, 0.82, 0.965))[8::-1], rows]), "Suspension", "Carbon", (True, True), True, 40)


def side_pods():
    """the two housings for cameras beside the nose"""
    rows = []
    for k in np.linspace(0, 1, 30):
        x = lerp(2.131, 1.955, k)
        s = np.sqrt(max(0.0, 1 - (1 - min(1, k / 0.14)) ** 2)) if k < 0.14 else 1 - 0.55 * smooth(0.45, 1, k) ** 1.4
        h = max(0.0015, 0.0195 * s)
        l = [(0.1380, -0.55), (0.1380, 0.55), (0.1430, 1.0), (0.2840, 1.0), (0.2905, 0.62), (0.2905, -0.62), (0.2840, -1.0), (0.1430, -1.0)]
        q = Curve([(a, b, 0) for a, b in l + l[:1]], power=1.0).even(60)[:-1] if False else np.array(l)
        # rounded box
        out = []
        for a, b in zip(q, np.roll(q, -1, 0)):
            for t in np.linspace(0, 1, 7)[:-1]:
                out.append(a + (b - a) * t)
        out = np.array(out)
        rows.append(np.column_stack([np.full(len(out), x), out[:, 0], 0.4590 + out[:, 1] * h]))
    loft("Side camera housing", rows, "Suspension", "Carbon satin", (True, True), True, 40)
    plate("Side camera foot", [(2.120, 0.120), (2.120, 0.150), (1.998, 0.150), (1.990, 0.120)], 0.020, "Suspension", "Carbon satin", lambda a, b: np.stack([a, b, np.full_like(a, 0.459)], -1))


def build():
    for n, (a, b, c, t) in FRONT.items():
        arm(n, a, b, c, t)
    for n, (a, b, c, t) in REAR.items():
        arm(n, a, b, c, t)
    deflector()
    front_corner()
    rear_corner()
    side_pods()
