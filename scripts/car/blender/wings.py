"""Front wing, rear wing with its flap, beam wing, endplates."""
from lib import *

FW = 0.948
HINGE = (-2.405, 0.925)


def sheet(s, t):
    """One curved surface that all front wing elements are cut from: s front to back, t middle to tip."""
    xl, xt = 3.0 - 0.012 * step(0, 0.16, t) - 0.205 * t**1.8, 2.42 - 0.060 * t
    yl = 0.106 + 0.030 * math.sin(PI * clamp((t - 0.08) / 0.78)) - 0.036 * step(0.70, 1, t)
    yt = 0.285 + 0.050 * step(0.08, 0.34, t) - 0.142 * step(0.40, 1, t)
    return mix(xl, xt, s), yl + (yt - yl) * (0.14 * s + 0.86 * s * s)


CUTS = [(0.0, 0.375), (0.335, 0.575), (0.545, 0.775), (0.745, 1.0)]


def front_wing(car):
    cuts = car.pick(CUTS, CUTS, [(0, 0.5), (0.5, 1)])
    for k, (a, b) in enumerate(cuts):
        ts = np.concatenate([[0.0 if k == 0 else 0.085], even(car.pick(26, 10, 4), 0.0 if k == 0 else 0.10, 0.94)[1:], car.pick([0.975, 1.0], [1.0], [1.0])])
        le, te = [], []
        for t in ts:
            (x0, y0), (x1, y1) = sheet(a, t), sheet(b, t)
            lift = 0.0135 * (1 if k else 0)
            le.append((x0, y0 + lift - 0.004, t * FW))
            te.append((x1, y1 + (0.004 if k else 0.0), t * FW))
        car.wing(f"fw{k}", le, te, Z["wingF"], camber=0.052 if k else 0.045, thick=0.062 if k else 0.078, n=car.pick(14, 7, 3))
    # endplate: leans out at the foot, turns the air outwards at its trailing edge
    H = [(0.052, 2.800, 2.262, 0.962), (0.085, 2.812, 2.250, 0.960), (0.130, 2.796, 2.240, 0.958), (0.185, 2.742, 2.244, 0.957), (0.235, 2.668, 2.268, 0.959), (0.280, 2.580, 2.306, 0.963), (0.312, 2.500, 2.338, 0.968), (0.328, 2.440, 2.356, 0.972)]
    net = [[(mix(a, b, u), y + 0.010 * u, z + 0.024 * max(0, u - 0.45) ** 1.6 * 2.4 - 0.006 * (1 - u) ** 3) for u in (0, 0.08, 0.25, 0.45, 0.65, 0.82, 0.95, 1.0)] for y, a, b, z in H]
    car.plate("fwend", surf(net, car.pick((4, 4), (2, 1.5), (0.8, 0.6))), 0.010, Z["plateF"])
    if car.L == 2:
        return
    # foot: a strip that rolls the lower edge outwards
    foot = []
    for u in even(9):
        # an arch from the foot of the plate over to a skid on the outside, opening towards the back
        x, arch, wide = mix(2.822, 2.232, u), 0.016 + 0.052 * float(step(0.0, 0.85, u)), mix(0.030, 0.042, float(step(0, 0.6, u)))
        root = 0.958 + 0.024 * max(0, u - 0.45) ** 1.6 * 2.4 - 0.006 * (1 - u) ** 3
        foot.append([(x - 0.010 * v, 0.036 + arch * s, min(0.998, root + wide * w)) for v, s, w in ((0, 0.95, 0.0), (0.2, 1.02, 0.18), (0.4, 0.98, 0.42), (0.6, 0.78, 0.72), (0.8, 0.42, 0.93), (0.92, 0.12, 1.0), (1.0, 0.0, 1.0))])
    car.plate("fwfoot", surf(foot, car.pick((3, 4), (1, 1))), 0.0065, Z["carbon"])
    if car.L:
        return
    # small wing on the outside of the endplate
    car.wing("dive", [(2.66 - 0.06 * v * v, 0.140 + 0.014 * v, 0.944 + 0.054 * v) for v in even(4)], [(2.345 - 0.012 * v, 0.226 + 0.016 * v, 0.950 + 0.048 * v) for v in even(4)], Z["carbon"], camber=0.10, thick=0.042)
    car.wing("dive2", [(2.52 - 0.05 * v * v, 0.232 + 0.010 * v, 0.950 + 0.040 * v) for v in even(3)], [(2.352 - 0.010 * v, 0.284 + 0.012 * v, 0.957 + 0.034 * v) for v in even(3)], Z["carbon"], camber=0.09, thick=0.045)
    # strakes under the wing, brackets in the slots, adjusters
    for i, z in enumerate((0.30, 0.47, 0.64, 0.80)):
        P = []
        for u in even(8, 0.22, 0.92):
            x, y = sheet(u, z / FW)
            P.append([(x, y - 0.010 - v * (0.052 - 0.026 * u), z + 0.045 * (u - 0.22) ** 1.5 + 0.010 * v) for v in even(3)])
        car.plate(f"strake{i}", P, 0.0035, Z["carbon"])
    for k, zs in ((1, (0.20, 0.36, 0.53, 0.69, 0.85)), (2, (0.28, 0.45, 0.61, 0.77)), (3, (0.20, 0.36, 0.53, 0.69, 0.85))):
        for z in zs:
            P = []
            for u in even(5, CUTS[k][0] - 0.035, CUTS[k][0] + 0.075):
                x, y = sheet(u, z / FW)
                e = math.sin(PI * clamp((u - CUTS[k][0] + 0.035) / 0.11 * 0.9 + 0.1))
                P.append([(x, y - 0.002 + v * 0.021 * e, z) for v in (0, 0.5, 1)])
            car.plate("slot", P, 0.003, Z["carbon"])
    for z in (0.155, 0.40):
        a, b = sheet(0.72, z / FW), sheet(0.90, z / FW)
        car.tube("adjust", line([(a[0], a[1] + 0.012, z), (mix(a[0], b[0], 0.5), mix(a[1], b[1], 0.5) + 0.034, z), (b[0], b[1] + 0.026, z), (b[0] - 0.03, b[1] + 0.018, z)], 4), lambda t: 0.0085 * (1 - 0.5 * abs(t - 0.4)), 10, Z["metal"])


# rear endplate: height, front edge, rear edge, distance from the middle
END = [(0.285, -2.150, -2.300, 0.418), (0.34, -2.135, -2.322, 0.430), (0.42, -2.105, -2.350, 0.447), (0.50, -2.062, -2.385, 0.466), (0.57, -2.005, -2.420, 0.481), (0.64, -1.962, -2.450, 0.492), (0.73, -1.940, -2.472, 0.500), (0.81, -1.932, -2.482, 0.503), (0.875, -1.940, -2.484, 0.499), (0.918, -1.962, -2.480, 0.485), (0.940, -2.000, -2.472, 0.464), (0.947, -2.045, -2.462, 0.440)]


def rear_wing(car):
    # main plane: hollow in the middle, its ends curl up into the endplates
    le, te, tk, cb = [], [], [], []
    for v in even(car.pick(18, 8, 3), 0, 1):
        z = 0.452 * v
        le.append((-1.968 - 0.010 * step(0.6, 1, v), 0.748 + 0.050 * step(0.10, 0.85, v), z))
        te.append((-2.254, 0.842 + 0.010 * v * v, z))
        tk.append(0.095 - 0.030 * float(step(0.8, 1, v)))
        cb.append(0.085)
    if car.L < 2:
        for a in even(car.pick(6, 3), 0, PI / 2)[1:]:
            r = 0.0375
            q = 0.022
            le.append((-1.978 - 0.02 * math.sin(a), 0.798 + r * (1 - math.cos(a)), 0.452 + r * math.sin(a)))
            te.append((-2.254, 0.852 + q * (1 - math.cos(a)), 0.452 + 0.012 * a / (PI / 2) + q * math.sin(a)))
            tk.append(mix(0.062, 0.032, a / (PI / 2)))
            cb.append(0.085 * math.cos(a))
    else:
        le.append((-1.98, 0.80, 0.494))
        te.append((-2.254, 0.853, 0.494))
        tk.append(0.03)
        cb.append(0.02)
    car.wing("rwmain", le, te, Z["wingR"], camber=cb, thick=tk, n=car.pick(16, 8, 3))
    net = [[(mix(a, b, u), y, z) for u in (0, 0.04, 0.2, 0.4, 0.6, 0.8, 0.96, 1)] for y, a, b, z in END]
    car.plate("rwend", surf(net, car.pick((3, 3), (1.4, 1), (0.6, 0.5))), 0.012, Z["plateR"])
    if car.L < 2:
        # beam wing, two elements
        for k in (0, 1):
            vs = even(car.pick(10, 5))
            car.wing(f"beam{k}", [(-2.015 - 0.128 * k - 0.02 * v * v, 0.348 + 0.046 * k + (0.082 + 0.012 * k) * v**1.6, mix(0.0, 0.452, v)) for v in vs], [(-2.165 - 0.122 * k - 0.01 * v * v, 0.384 + 0.052 * k + (0.090 + 0.022 * k) * v**1.6, mix(0.0, 0.452, v)) for v in vs], Z["carbon"], camber=0.075, thick=0.075)
        car.tube("rwlight", [(mixrow(y)[1] - 0.004, y, mixrow(y)[2]) for y in even(car.pick(12, 5), 0.47, 0.80)], 0.0056, 8, Z["light"], flat=(0.6, 1.0))
        # louvres low in the endplate
    # swan neck
    path = line([(-1.905, 0.43, 0), (-1.880, 0.55, 0), (-1.876, 0.68, 0), (-1.888, 0.80, 0), (-1.935, 0.885, 0), (-2.02, 0.915, 0), (-2.095, 0.896, 0), (-2.13, 0.862, 0)], car.pick(5, 2, 1))
    d = np.gradient(path, axis=0)
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    side = np.stack([-d[:, 1], d[:, 0], d[:, 2]], 1)
    s = np.linspace(0, 1, len(path))
    w = (0.112 - 0.048 * np.minimum(1, s * 1.9))[:, None]
    n = car.pick(10, 5, 3)
    q = (1 - np.cos(np.linspace(0, 1, n + 1) * PI)) / 2
    prof = 5 * 0.16 * (0.2969 * np.sqrt(q) - 0.126 * q - 0.3516 * q**2 + 0.2843 * q**3 - 0.1036 * q**4)
    G = np.stack([path + side * w * (0.5 - u) * -1 + np.outer(w[:, 0] * max(p, 0.0), A(0, 0, 1)) for u, p in zip(q, prof)], 1)
    G[:, [0, -1], 2] = 0
    car.grid("swan", G, Z["carbon"])
    if car.L == 0:
        # flap motor
        rows = []
        for x, a, b in ((-2.085, 0.002, 0.002), (-2.095, 0.012, 0.012), (-2.13, 0.018, 0.017), (-2.19, 0.020, 0.018), (-2.24, 0.016, 0.014), (-2.285, 0.009, 0.008), (-2.295, 0.002, 0.002)):
            rows.append([(x, 0.903 + 0.02 * (-2.13 - x) + a * math.cos(g), b * math.sin(g)) for g in even(8, 0, PI)])
        car.grid("motor", surf(rows, (3, 2)), Z["carbon"], flip=True)
        car.tube("rod", [(-2.28, 0.910, 0.0), (-2.345, 0.921, 0.0)], 0.0045, 8, Z["metal"], half=True)


def mixrow(y):
    ys = [e[0] for e in END]
    return [np.interp(y, ys, [e[i] for e in END]) for i in (1, 2, 3)]


def flap(car):
    """The part of the rear wing that opens, drawn about its hinge."""
    vs = even(car.pick(14, 6, 2))
    zmax = 0.437
    le = [(-2.232 - HINGE[0], 0.850 + 0.010 * v * v - HINGE[1], zmax * v) for v in vs]
    te = [(-2.412 - HINGE[0], 0.932 + 0.004 * v * v - HINGE[1], zmax * v) for v in vs]
    car.wing("flap", le, te, Z["wingR"], camber=0.10, thick=0.085, n=car.pick(14, 7, 3))
    if car.L < 2:
        car.plate("gurney", [[(-2.410 - HINGE[0] - 0.004 * h, 0.930 + 0.016 * h - HINGE[1], z) for z in even(car.pick(6, 3), 0, zmax - 0.004)] for h in (0, 0.5, 1)], 0.0022, Z["wingR"])
