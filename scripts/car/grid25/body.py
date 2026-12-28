"""
Nose, survival cell, engine cover and sidepods of the 2025 cars.

One builder for all of them: a car is a set of lines running along it (ridge, cover edge, crest of the sidepod, lower edge ...), measured in real
lengths by finding the same point in two photographs whose cameras had been solved from the tyres. See sf25.py, mcl39.py, w16.py.
The parts shared with the RB20 (halo, cockpit, floor, wheels) are drawn in that car's coordinates and moved by its fit.py at the end, so everything
here is turned into those coordinates first.
"""
import importlib
import os

import fit
from kit import *

CAR = importlib.import_module(os.environ["CAR"])
_X = np.linspace(-2.7, 3.35, 6000)
_R = np.array(fit.x_real(_X))


def drawn(P):
    P = np.array(P, float)
    r = P[..., 0].copy()
    P[..., 0] = np.interp(r, _R, _X)
    P[..., 2] -= fit.droop(r)
    return P


def real(P):
    P = np.array(P, float)
    P[..., 0] = np.interp(P[..., 0], _X, _R)
    P[..., 2] += fit.droop(P[..., 0])
    return P


def table(rows):
    return np.array([np.column_stack([np.full(len(cm(s)), x), cm(s)]) for x, s in rows])


def shell(rows):
    """x, top, half width, lower edge of the paint, bottom, crown of the top, share of the width that is flat on top"""
    out = []
    for x, zt, w, ze, zb, c, k in rows:
        h = zt - zb
        r = min(0.030, 0.30 * h, 0.35 * w)
        out.append([(x, 0, zt), (x, 0.42 * w * k, zt - 0.06 * c), (x, 0.80 * w * k, zt - 0.35 * c), (x, w * k + (w - w * k) * 0.45, zt - c - 0.12 * r), (x, w * 0.985, zt - c - 0.75 * r), (x, w, (zt - c + ze) / 2), (x, w * 0.985, ze), (x, w * 0.93, zb + 0.55 * r), (x, w * 0.78, zb + 0.08 * r), (x, w * 0.40, zb), (x, 0, zb)])
    return np.array(out)


def lines():
    """sections of the big body at common stations from the lines of the car"""
    X = np.array(CAR.STATIONS)
    T = np.zeros((len(X), len(CAR.ORDER), 3))
    for j, n in enumerate(CAR.ORDER):
        T[:, j, 0] = X
        T[:, j, 1:] = tab(CAR.LINES[n])(X)
    return T


def skins():
    return {
        "nose": Skin(drawn(shell(CAR.NOSE)), fair=(2e-5, 2e-5), flat=(True, True)),
        "tub": Skin(drawn(shell(CAR.TUB)), fair=(4e-5, 2e-5), flat=(True, True)),
        "main": Skin(drawn(lines()), fair=(5e-5, 2e-5), flat=(True, False)),
    }


S = skins()
J = {n: i for i, n in enumerate(CAR.ORDER)}
OPENING = [(-0.4, -0.5), (-0.4, 0.262), (0.42, 0.262), (0.44, 0.2605), (0.48, 0.2495), (0.55, 0.2315), (0.60, 0.2180), (0.65, 0.2045), (0.70, 0.1920), (0.75, 0.1795), (0.79, 0.1640), (0.812, 0.146), (0.834, 0.126), (0.850, 0.103), (0.862, 0.070), (0.869, 0.035), (0.871, 0.0), (0.871, -0.5)]


def cols(skin, j0, j1, step=0.005):
    a, b = skin.col(j0), skin.col(j1)
    P = skin.at(np.linspace(0, 1, 30), np.linspace(a, b, 60))
    return np.linspace(a, b, max(4, int(np.linalg.norm(np.diff(P, axis=1), axis=2).sum(1).max() / step) + 1))


def us(skin, x0, x1, step=0.0075, v=0.5):
    a, b = (float(drawn([[x, 0, 0]])[0, 0]) for x in (x0, x1))
    return skin.u_at(np.linspace(a, b, max(4, int(abs(b - a) / step) + 1)), v)


def outward(P, inside):
    return 1 if np.sum(normals(P) * (P - A(*inside))) > 0 else -1


class Eye:
    """a photograph's camera: places in the picture for points on the car"""

    def __init__(self, c):
        self.C, self.R, self.f, self.c = A(*c["C"]), np.array(c["R"]), c["f"], A(c["u0"], c["v0"])

    def __call__(self, V):
        q = (real(V) - self.C) @ self.R.T
        return self.c + self.f * q[:, :2] / q[:, 2:]


def seen(name):
    """camera of a photograph, kept in eyes.json"""
    import json
    return Eye(json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "eyes.json")))[name])


def picked(skin, eye, UV, near, v=(0, 1)):
    """points and normals of a skin that show at the places UV (n, 2) of a photograph; near: x range (real)"""
    U = us(skin, *near, 0.012)
    V = np.linspace(*v, 260)
    P = skin.at(U, V)
    I = eye(P.reshape(-1, 3)).reshape(*P.shape[:2], 2)
    N = normals(P)
    N *= outward(P, (float(P[..., 0].mean()), 0.1, 0.5))
    face = np.sum(N * (drawn(eye.C[None])[0] - P), -1) > 0
    UV = np.asarray(UV, float)
    flat, ok = I.reshape(-1, 2), np.nonzero(face.ravel())[0]
    k = np.concatenate([ok[np.argmin(((flat[ok][None] - q[:, None]) ** 2).sum(-1), 1)] for q in np.array_split(UV, max(1, len(UV) // 60))])
    i, j = np.unravel_index(k, face.shape)
    u, w, h = U[i].astype(float), V[j].astype(float), 1e-4
    for _ in range(12):
        p, pu, pw = eye(skin.on(u, w)), eye(skin.on(u + h, w)), eye(skin.on(u, w + h))
        a, b, r = (pu - p) / h, (pw - p) / h, UV - p
        d = a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]
        d = np.where(np.abs(d) < 1e-6, 1e-6, d)
        u = np.clip(u + np.clip((r[:, 0] * b[:, 1] - r[:, 1] * b[:, 0]) / d, -0.02, 0.02), 0, 1 - 2 * h)
        w = np.clip(w + np.clip((a[:, 0] * r[:, 1] - a[:, 1] * r[:, 0]) / d, -0.02, 0.02), 0, 1 - 2 * h)
    n = skin.normal(u, w)
    return skin.on(u, w), n * np.sign(np.sum(n * N[i, j], 1))[:, None]


def above(z):
    """keeps what lies above a line (x, z) in real lengths, seen from the side"""
    f = tab(z)
    return lambda V: (lambda r: r[:, 2] - f(r[:, 0])[:, 0])(real(V))


def nose_and_tub():
    n, t = S["nose"], S["tub"]
    end = CAR.NOSE[0][0]
    joint, seam = CAR.JOINT, CAR.SEAM
    u = np.concatenate([np.linspace(0, float(us(n, end - 0.07, end - 0.08)[0]), 30)[:-1], us(n, end - 0.07, joint - 0.03, 0.008)])
    P = n.at(u, cols(n, 0, 10, 0.004))
    o = outward(P, (2.4, 0, 0.35))
    X = lambda V: real(V)[:, 0]
    edge = tab([(r[0], r[3]) for r in CAR.NOSE[::-1]])
    low = lambda V: (lambda r: r[:, 2] - edge(r[:, 0])[:, 0])(real(V))
    for name, f in (("Nose tip", lambda V: X(V) - seam - 0.0006), ("Nose", lambda V: np.minimum(seam - 0.0006 - X(V), X(V) - joint - 0.0012))):
        for part, g in (("", low), (", underside", lambda V: -low(V))):
            q = Panel(P, o)
            q.cut(g, rim=False)
            q.edge.clear()
            q.cut(f).rim(0.0005, 0.010, only=q.ncut)
            q.put(name + part, "Chassis", "Paint" if not part else "Carbon satin")
    P = t.at(us(t, joint + 0.10, 0.28, 0.008), cols(t, 0, 10, 0.005))
    o = outward(P, (1.0, 0, 0.45))
    edge = tab([(r[0], r[3]) for r in CAR.TUB[::-1]])
    for part, g in (("", lambda V: (lambda r: r[:, 2] - edge(r[:, 0])[:, 0])(real(V))), (", lower part", lambda V: -(lambda r: r[:, 2] - edge(r[:, 0])[:, 0])(real(V)))):
        q = Panel(P, o)
        q.cut(g, rim=False)
        q.edge.clear()
        q.cut(lambda V: joint - 0.0012 - X(V)).rim(0.0008, 0.012, only=q.ncut)
        if not part:
            q.cut(lambda V: np.where(V[:, 2] > 0.5, -poly(np.abs(V) * A(0, 1, 1) + V * A(1, 0, 0), OPENING, axes=(0, 1)), 0.05))
            q.rim(0.006, 0.030, only=q.ncut, steps=7)
        q.put("Survival cell" + part, "Chassis", "Paint" if not part else "Carbon satin")


def big_body():
    m = S["main"]
    x0, x1 = CAR.STATIONS[0], CAR.STATIONS[-1]
    X = lambda V: real(V)[:, 0]
    k = J["base"]
    # ---- engine cover, from the ridge to the line where it meets the shoulder
    U = us(m, CAR.AIRBOX, x1 + 0.004, 0.0075, m.col(k))
    P = m.at(U, cols(m, 0, k, 0.0045))
    o = outward(P, (-0.8, 0, 0.6))
    main_out = o
    holes = getattr(CAR, "HOLES", [])

    def trim(q, part):
        for h in holes:
            if part in h["on"]:
                eye = seen(h["eye"])
                x_, y_ = h["x"], h.get("y", 0.0)
                ring = np.array(h["ring"], float)
                if h.get("round"):
                    ring = Curve(np.column_stack([np.vstack([ring, ring[:1]]), np.zeros(len(ring) + 1)])).even(49)[:-1, :2]
                f = lambda V, h=h, eye=eye, ring=ring: np.where((X(V) < x_[0] + 0.1) & (X(V) > x_[1] - 0.1) & (V[:, 1] > y_), -poly(np.column_stack([eye(V) / h["px"], V[:, 0]]), ring / h["px"], h.get("r", 0.004), (0, 1)), 0.05)
                q.cut(f).rim(h.get("rim", 0.0015), h.get("deep", 0.018), only=q.ncut, steps=4)
        for a in getattr(CAR, "HATCHES", []):
            if part in a["on"]:
                f = tab([(z, x) for x, z in a["line"]])
                q.cut(lambda V: (lambda r: r[:, 0] - f(r[:, 2])[:, 0])(real(V)) * a["keep"])
        return q

    joints = CAR.COVER_JOINT
    for name, f in (("Roll hoop cover", lambda V: X(V) - joints - 0.0008), ("Engine cover", lambda V: joints - 0.0008 - X(V))):
        q = Panel(P, o)
        q.cut(f).rim(0.0008, 0.010, only=q.ncut)
        if name == "Engine cover":
            q.cut(lambda V: X(V) - x1 - 0.008).rim(0.0010, 0.012, only=q.ncut)
        trim(q, "cover")
        q.put(name, "Bodywork", "Paint")
    # ---- shoulder and sidepod
    U = np.concatenate([us(m, x0 - 0.001, x1 + 0.004, 0.0075, m.col(J["crest"]))])
    V_ = cols(m, k, len(CAR.ORDER) - 1, 0.005)
    P = m.at(U, V_)
    o = outward(P[60:200], tuple(drawn([[-0.2, 0.45, 0.4]])[0]))
    import halo
    N = normals(P) * o
    r = np.nonzero((X(P[:, 0]) < 0.42) & (X(P[:, 0]) > -0.20))[0]
    r = slice(r[0], r[-1] + 1)
    mm = int(np.searchsorted(V_, m.col(J["edge"])))
    H, HN = halo.hoop()
    e = H[:, :, 0].max(1) < 0.40
    H, HN = H[e], HN[e]
    f1, f2 = Field(P[r, :mm], N[r, :mm]), Field(H, HN)
    P[r, :mm], N[r, :mm] = melt(P[r, :mm], N[r, :mm], f1, f2, 0.032)
    H, HN = melt(H, HN, f2, f1, 0.032)
    j = 1 if np.sum(normals(H) * HN) > 0 else -1
    q = Panel(H, j, HN * j)
    q.cut(lambda V: f1(V)[0] - f2(V)[0])
    q.edge.clear()
    q.cut(lambda V: 0.2550 - V[:, 0]).rim(0.0010, 0.008, only=q.ncut)
    q.put("Halo fairing", "Halo", "Paint")
    lip = Curve(np.column_stack([CAR.LIP, np.zeros(len(CAR.LIP))])).even(400)[:, :2]
    lip = lip[np.argsort(lip[:, 1])]
    xl = lambda y: np.interp(y, lip[:, 1], lip[:, 0])
    front = CAR.MOUTH
    split = tab(CAR.LINES["low"])
    crest = tab(CAR.LINES["crest"])

    def mouth(V):
        r = real(V)
        return np.where(r[:, 2] > front["z"], xl(r[:, 1]), front["x"]) - r[:, 0]

    gap = np.array(CAR.TROUGH_EDGE) if getattr(CAR, "TROUGH_EDGE", None) else None
    a, b = m.col(J["low"]), len(V_)
    s = int(np.searchsorted(V_, a))
    for name, c, mat_ in (("Sidepod and shoulder", slice(0, s + 1), "Paint"), ("Undercut", slice(s, None), "Carbon satin")):
        q = Panel(P[:, c], o, (N * o)[:, c])
        if c.start == 0:
            q.cut(lambda V: np.where((np.abs(V[:, 0] - 0.12) < 0.24) & (V[:, 2] > 0.6) & (V[:, 1] < 0.40), f2(V)[0] - f1(V)[0] + 1e-9, 1.0))
            q.edge.clear()
        q.cut(mouth).rim(0.0060, 0.045, only=q.ncut, steps=6)
        if c.start == 0:
            if gap is not None:  # the open channel between the engine cover and the sidepod
                low_ = tab([(a[0], a[2]) for a in CAR.LINES["edge"][::-1]])
                top_ = tab([(a[0], a[2]) for a in CAR.LINES["crest"][::-1]])  # not the side of the sidepod below it

                def channel(V):
                    r = real(V)
                    return np.maximum.reduce([-poly(r, gap, 0.0, (0, 1)), r[:, 2] - low_(r[:, 0])[:, 0] - 0.001, top_(r[:, 0])[:, 0] - 0.06 - r[:, 2]])

                q.cut(channel).rim(0.0030, 0.016, only=q.ncut, steps=4)
            q.cut(lambda V: X(V) - x1 - 0.008).rim(0.0010, 0.012, only=q.ncut)
            trim(q, "pod")
        else:
            q.cut(lambda V: X(V) - CAR.UNDERCUT_END, rim=False)
        q.edge.clear()
        q.put(name, "Bodywork", mat_)
    # ---- the channel below, and the skin round the gearbox behind it
    if gap is not None:
        T = Skin(drawn(table(CAR.TROUGH)), fair=(4e-5, 3e-5))
        G = T.at(np.linspace(0, 1, 230), np.linspace(0, 1, 120))
        sheet("Rear channel", G, "Bodywork", "Carbon", flip=normals(G)[60, 60, 2] < 0)
    return m


def build():
    nose_and_tub()
    big_body()
