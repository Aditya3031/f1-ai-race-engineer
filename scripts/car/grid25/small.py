"""Mirrors, cameras, aerials, winglets, the airbox, what is seen inside the openings, louvres, screws, lights."""
import importlib
import os

import bmesh
from mathutils import Matrix

import base
import body
from body import drawn, real, seen, picked
from kit import *

CAR = importlib.import_module(os.environ["CAR"])
W = base.rb20("small")
m_ = body.S["main"]
k_ = body.J["base"]


def mirrors():
    """Real lengths. A housing rounded in front with the glass at its rear, held by a flat arm from the chassis and an upright from the shelf."""
    c = "Aerodynamics"
    M = CAR.MIRROR
    Y0, Y1, Z0, Z1, X, L, sweep = (M[k] for k in ("y0", "y1", "z0", "z1", "x", "long", "sweep"))
    ym = (Y0 + Y1) / 2
    skew = lambda P: P + np.stack([-sweep * (P[..., 1] - ym), 0 * P[..., 1], M.get("lean", 0.0) * (P[..., 1] - ym)], -1)
    rows = []
    for t, i in ((0.004, 0.006), (0.0012, 0.0045), (0.0, 0.0025), (0.0006, 0.0006), (0.003, 0.0), (0.16 * L, 0.0), (0.40 * L, 0.0002), (0.62 * L, 0.0012), (0.76 * L, 0.0035), (0.86 * L, 0.0072), (0.93 * L, 0.0125), (0.97 * L, 0.0180), (0.99 * L, 0.0230), (L, 0.0268)):
        q = W.rbox(Y0 + i, Y1 - i, Z0 + min(i, (Z1 - Z0) * 0.44), Z1 - min(i, (Z1 - Z0) * 0.44), max(0.002, 0.012 - i * 0.40))
        rows.append(skew(np.column_stack([np.full(len(q), X + t), q])))
    loft("Mirror housing", rows, c, "Paint", (False, True), True, 40)
    inner = [skew(np.column_stack([np.full(40, X + x), W.rbox(Y0 + i, Y1 - i, Z0 + i, Z1 - i, 0.0085)])) for x, i in ((0.004, 0.006), (0.010, 0.0052), (0.016, 0.005))]
    sheet("Mirror housing, inside", np.array([np.vstack([r, r[:1]]) for r in inner]), c, "Black plastic", flip=False)
    q = W.rbox(Y0 + 0.005, Y1 - 0.005, Z0 + 0.005, Z1 - 0.005, 0.0085)
    m = q.mean(0)
    G = skew(np.stack([np.column_stack([X + 0.0115 - 0.0016 * (1 - t**2) * np.ones(41), np.vstack([m + (q - m) * t, m + (q[:1] - m) * t])]) for t in np.linspace(0.02, 1, 10)]))
    sheet("Mirror glass", G, c, "Mirror", flip=normals(G)[4, 10, 0] > 0)
    # arm: y, z, front x, rear x
    a = np.array(M["arm"], float)
    wing("Mirror stay", np.column_stack([a[:, 2], a[:, 0], a[:, 1]]), np.column_stack([a[:, 3], a[:, 0], a[:, 1]]), c, "Paint", 0.075, 0.0, 26, 90, 0.002)
    x0, x1, y, z0, z1 = M["foot"]
    plate("Mirror foot", [(x0, z0), (x0, z1), (x1, z1), (x1, z0)], 0.0050, c, "Black plastic", lambda a, b: np.stack([a, y + 0 * a, b], -1))


def tip(name, P, mat="Paint", solid=0.004):
    sheet(name, np.array(P, float), "Aerodynamics", mat, solid=solid, flip=normals(np.array(P, float))[len(P) // 2, len(P[0]) // 2, 2] < 0)


def winglets():
    """small flat plates on the shoulder beside the halo; corners in real lengths"""
    for n, (a, b, c, d) in getattr(CAR, "WINGLETS", {}).items():
        u, v = np.meshgrid(np.linspace(0, 1, 30), np.linspace(0, 1, 14), indexing="ij")
        a, b, c, d = (A(*q) for q in (a, b, c, d))
        P = (a * (1 - v[..., None]) + b * v[..., None]) * (1 - u[..., None]) + (d * (1 - v[..., None]) + c * v[..., None]) * u[..., None]
        r = 0.22 * np.maximum(0, v - 0.75) * 4 * (np.abs(u - 0.5) * 2) ** 6
        P = P + (P.mean((0, 1)) - P) * r[..., None] * 0.5
        tip(n, drawn(P))


def airbox():
    """mouth of the engine's intake, its rim and the dark duct behind; the holes for cooling air on both sides"""
    c = "Bodywork"
    x0 = float(drawn([[CAR.AIRBOX, 0, 0]])[0, 0])
    E = m_.on(np.full(500, float(m_.u_at(x0, 0.1))), np.linspace(0, m_.col(k_), 500))
    zlow = CAR.MOUTH_LOW
    keep = E[:, 2] > float(drawn([[CAR.AIRBOX, 0, zlow]])[0, 2])
    e = Curve(np.vstack([E[keep][:, 1:], [(0.5 * E[keep][-1, 1], E[keep][-1, 2]), (0.0, E[keep][-1, 2])]]) @ A((0, 1, 0), (0, 0, 1)), power=1.0).even(160)[:, 1:]
    top, low = e[0, 1], e[-1, 1]

    def inset(d):
        q = e.copy()
        q[:, 1] = low + d * 0.6 + (e[:, 1] - low) * (1 - d * (1.6 + CAR.MOUTH_TOP) / (top - low))
        w = np.interp(q[:, 1], e[::-1, 1] + np.linspace(1e-6, 0, len(e)), e[::-1, 0])
        q[:, 0] = np.maximum(0, np.minimum(e[:, 0], w) - d)
        q[0, 0] = q[-1, 0] = 0
        return q

    r = CAR.MOUTH_RIM
    rows = [np.column_stack([np.full(160, x0), e])]
    for a in np.linspace(0, PI, 15)[1:]:
        rows.append(np.column_stack([np.full(160, x0 + 0.42 * r * math.sin(a)), inset(r * (1 - math.cos(a)) / 2)]))
    P = np.array(rows)
    sheet("Airbox mouth", P, c, "Carbon satin", flip=normals(P)[7, 60, 0] < 0)
    rows = [np.column_stack([np.full(160, x0 - d), inset(r + s)]) for d, s in ((0.0, 0.0), (0.02, 0.001), (0.06, 0.003), (0.14, 0.006), (0.26, 0.010))]
    P = np.array(rows)
    sheet("Airbox throat", P, c, "Dark", flip=np.sum(normals(P)[2, 60] * (P[2, 60] - A(P[2, 60, 0], 0, P[2, 60, 2] - 0.01))) > 0)
    b = P[-1][:, 1:]
    plate("Airbox filter", np.vstack([b, (b * A(-1, 1))[-2:0:-1]])[::2], 0.004, c, "Dark", lambda a, b, x=P[-1, 0, 0]: np.stack([np.full_like(a, x), a, b], -1), False)


def backing():
    """dark walls behind the holes in the skin, and the slats of the louvre panel"""
    for i, h in enumerate(getattr(CAR, "HOLES", [])):
        if h.get("open"):
            continue
        ring = np.array(h["ring"], float)
        m = ring.mean(0)
        eye = seen(h["eye"])
        G = []
        for t in np.linspace(0.02, 1.12, 9):
            P, N = picked(m_, eye, (m + (Curve(np.column_stack([np.vstack([ring, ring[:1]]), np.zeros(len(ring) + 1)]), power=1.0).even(33)[:, :2] - m) * t), h["x"], h.get("v", (0, 1)))
            G.append(P - N * h.get("back", 0.022))
        G = np.array(G)
        sheet(f"Opening {i + 1}, inside", G, "Bodywork", h.get("mat", "Dark"), flip=normals(G)[4, 8, 1] < 0)


def louvres():
    L = getattr(CAR, "SLATS", None)
    if not L:
        return
    eye = seen(L["eye"])
    top, low = (Curve(np.column_stack([np.array(L[k], float), np.zeros(len(L[k]))]), power=1.0) for k in ("top", "low"))
    ends = L["ends"]
    for i in range(len(ends) - 1):
        a, b = A(*ends[i]), A(*ends[i + 1])
        s = np.linspace(-0.06 if i else 0.0, 1.0, 16)
        G = []
        t0, l0 = a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s
        T, B = top(np.clip(t0, 0, 1))[:, :2], low(np.clip(l0, 0, 1))[:, :2]
        for j in range(len(s)):
            q = T[j] + (B[j] - T[j]) * np.linspace(0.004, 0.996, 26)[:, None]
            P, N = picked(m_, eye, q, L["x"], L.get("v", (0, 1)))
            G.append(P + N * (-L["deep"] + (L["deep"] + L["proud"]) * smooth(0, 1, s[j]) ** 0.8))
        G = np.array(G)
        sheet(f"Louvre {i + 1}", G, "Bodywork", "Carbon satin", solid=0.0016, flip=normals(G)[8, 12, 1] < 0)


def inlet():
    """black lip round the front of the sidepod, walls and cooler behind it"""
    c = "Bodywork"
    p = np.array(CAR.INLET_LIP, float)
    q = drawn(p[:, :3])
    w = p[:, 3:]
    t = np.linspace(0, 1, len(p))
    s = chord(q)
    bar("Inlet lip", q, 0.01, c, "Carbon satin", 28, chordwise=lambda k: (float(np.interp(k, s, w[:, 0])), float(np.interp(k, s, w[:, 1]))), n=110)
    for n, (pts, x, slope) in CAR.COOLERS.items():
        plate(n, [tuple(drawn([[x, a, b]])[0, 1:]) for a, b in pts], 0.010, c, "Radiator", lambda a, b, x=float(drawn([[x, 0, 0]])[0, 0]): np.stack([x + slope * (a - 0.4), a, b], -1))


def screws_():
    P, N = [], []
    for v, x in CAR.SCREWS:
        xd = float(drawn([[x, 0, 0]])[0, 0])
        vv = m_.col(v)
        u = float(m_.u_at(xd, vv))
        q, n = m_.on(np.array([u]), np.array([vv]))[0], m_.normal(np.array([u]), np.array([vv]))[0]
        n = n if n @ (q - A(q[0], 0.12, 0.45)) > 0 else -n
        P.append(q), N.append(n)
    screws("Bodywork screws", P, N, "Bodywork", 0.0036)


def jack():
    x, y = CAR.JACK
    p, n = W.on_tub(float(drawn([[x, 0, 0]])[0, 0]), y, "nose")
    a = np.cross(n, (1, 0, 0))
    a /= np.linalg.norm(a)
    m = A(1, -1, 1)
    r = [(0, 0, [(0.0135, -0.003), (0.0135, 0.0006), (0.0128, 0.0010), (0.0082, 0.0010), (0.0078, 0.0004), (0.0078, -0.010)])]
    knobs("Jack point ring L", Frame(p, a, np.cross(n, a), n), r, "Bodywork", "Titanium", 48)
    knobs("Jack point ring R", Frame(p * m, a * m, -np.cross(n, a) * m, n * m), r, "Bodywork", "Titanium", 48)


def cameras():
    old = set(bpy.data.objects)
    W.cameras()
    t, a = getattr(CAR, "CAMERAS", ((0, 0), (0, 0)))
    for o in set(bpy.data.objects) - old:
        box = o.name.startswith("Airbox")
        m = a if box else t
        k = m[2] if len(m) > 2 else 1.0  # narrower than the RB20's
        if k != 1 and not box and "pillar" not in o.name and "foot" not in o.name:
            for v in o.data.vertices:
                v.co.y *= k
        if box and len(m) > 2:  # shorter, and on the left side only
            for d in [d for d in o.modifiers if d.type == "MIRROR"]:
                o.modifiers.remove(d)
            b = bmesh.new()
            b.from_mesh(o.data)
            bmesh.ops.delete(b, geom=[v for v in b.verts if v.co.y < 0], context="VERTS")
            for v in b.verts:
                v.co.y = 0.09 + (v.co.y - 0.09) * m[2]
            b.to_mesh(o.data)
            b.free()
        o.data.transform(Matrix.Translation((m[0], 0, m[1])))


def fin():
    """thin plate standing on the spine of the engine cover"""
    F = getattr(CAR, "FIN", None)
    if not F:
        return
    n = len(F) // 2
    top, low = Curve([(x, 0, z) for x, z in F[:n]], power=1.0), Curve([(x, 0, z - 0.02) for x, z in F[n:][::-1]], power=1.0)
    s, t = np.linspace(0, 1, 60), np.linspace(0, 1, 16)[:, None]
    G = np.array([a + (b - a) * t for a, b in zip(top(s), low(s))])
    P = drawn(G + A(0, 0.0015, 0))
    sheet("Shark fin", P, "Bodywork", "Paint", solid=0.003, flip=normals(P)[30, 8, 1] < 0, mirror=False)


def build():
    fin()
    mirrors()
    cameras()
    W.aerials()
    winglets()
    airbox()
    backing()
    louvres()
    inlet()
    screws_()
    jack()
    W.lights()
