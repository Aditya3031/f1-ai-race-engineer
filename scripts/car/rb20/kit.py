"""
Tools for modelling a car in Blender from code: fair spline skins, wing sections, bars, plates, panels with real gaps.

Metres, Blender's axes: +x forward, +y left, +z up, origin on the ground midway between the axles.
Parts are drawn on the left side and mirrored by a modifier, so the .blend stays easy to edit.
"""
import math
import bpy
import numpy as np
from mathutils import Matrix, Vector

PI = math.pi
A = lambda *p: np.array(p, float)
lerp = lambda a, b, t: a + (b - a) * t


def smooth(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ------------------------------------------------------------------ curves


def cox(knots, n, t, k=3):
    """Weights of n control points of a B-spline at the parameters t."""
    t = np.clip(np.asarray(t, float), knots[0], knots[-1])
    m = len(knots) - 1
    N = np.zeros((len(t), m))
    last = int(np.max(np.nonzero(np.diff(knots) > 0)))
    for i in range(m):
        N[:, i] = (t >= knots[i]) & (t < knots[i + 1])
    N[t >= knots[last + 1] - 1e-12] = 0
    N[t >= knots[last + 1] - 1e-12, last] = 1
    for d in range(1, k + 1):
        M = np.zeros_like(N)
        for i in range(m - d):
            a, b = knots[i + d] - knots[i], knots[i + d + 1] - knots[i + 1]
            if a > 0:
                M[:, i] += (t - knots[i]) / a * N[:, i]
            if b > 0:
                M[:, i] += (knots[i + d + 1] - t) / b * N[:, i + 1]
        N = M
    return N[:, :n]


def knots_for(t, n, k=3):
    """Knots that follow how the data lie (de Boor's averages)."""
    inner = []
    for j in range(1, n - k):
        s = j * (len(t) - 1) / (n - k) if len(t) != n else None
        inner.append(np.mean(t[j:j + k]) if s is None else np.interp(s, np.arange(len(t)), t))
    return np.array([t[0]] * (k + 1) + inner + [t[-1]] * (k + 1), float)


def chord(P, power=0.5):
    """0..1 along a row of points; the root of the distance keeps a curve from swinging out between uneven points."""
    d = np.linalg.norm(np.diff(P, axis=0), axis=-1) ** power
    c = np.concatenate([[0], np.cumsum(d)])
    return c / (c[-1] or 1)


def fit1(t, P, fair=0.0, flat0=False, flat1=False):
    """Control points of a cubic through rows P at t. fair > 0 irons it; flat: starts or ends without rising (z)."""
    n = len(t)
    K = knots_for(t, n)
    B = cox(K, n, t)
    rows, rhs = [B * 1.0], [P.reshape(n, -1)]
    if fair:
        D = np.zeros((n - 2, n))
        g = np.array([np.mean(K[i + 1:i + 4]) for i in range(n)])
        for i in range(n - 2):
            a, b = max(1e-4, g[i + 1] - g[i]), max(1e-4, g[i + 2] - g[i + 1])
            D[i, i], D[i, i + 1], D[i, i + 2] = 1 / a, -1 / a - 1 / b, 1 / b
        rows.append(D * fair)
        rhs.append(np.zeros((n - 2, rhs[0].shape[1])))
    M, y = np.concatenate(rows), np.concatenate(rhs)
    C = np.linalg.lstsq(M, y, rcond=None)[0]
    C = C.reshape(P.shape)
    if flat0:
        C[1, ..., 2] = C[0, ..., 2]
    if flat1:
        C[-2, ..., 2] = C[-1, ..., 2]
    return K, C


class Curve:
    """A smooth curve through points."""

    def __init__(self, P, fair=0.0, power=0.5):
        self.P = np.asarray(P, float)
        if len(self.P) < 4:
            self.P = np.array([lerp(self.P[int(s)], self.P[min(len(self.P) - 1, int(s) + 1)], s - int(s)) for s in np.linspace(0, len(self.P) - 1, 4)])
        self.t = chord(self.P, power)
        self.K, self.C = fit1(self.t, self.P, fair)

    def __call__(self, t):
        return cox(self.K, len(self.C), np.atleast_1d(t)) @ self.C

    def even(self, n):
        """n points at equal distances"""
        q = self(np.linspace(0, 1, 800))
        s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
        return self(np.interp(np.linspace(0, s[-1], n), s, np.linspace(0, 1, 800)))


def tab(rows):
    """Smooth, never overshooting curves through a table; the first number of each row is where."""
    T = np.array(sorted(rows, key=lambda r: r[0]), float)
    xs, Y = T[:, 0], T[:, 1:]
    h = np.diff(xs)
    d = np.diff(Y, axis=0) / h[:, None]
    m = np.zeros_like(Y)
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(xs) - 1):
        w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
        ok = d[i - 1] * d[i] > 0
        with np.errstate(divide="ignore", invalid="ignore"):
            m[i] = np.where(ok, (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]), 0)

    def at(x):
        x = np.clip(np.atleast_1d(np.asarray(x, float)), xs[0], xs[-1])
        i = np.clip(np.searchsorted(xs, x, side="right") - 1, 0, len(xs) - 2)
        t, H = ((x - xs[i]) / h[i])[:, None], h[i][:, None]
        return (2 * t**3 - 3 * t * t + 1) * Y[i] + (t**3 - 2 * t * t + t) * H * m[i] + (3 * t * t - 2 * t**3) * Y[i + 1] + (t**3 - t * t) * H * m[i + 1]

    return at


class Skin:
    """
    A fair cubic surface through a table of points [station][column]. u runs over the stations, v over the columns, both 0..1.
    flat=(first, last): the surface meets those columns level, so that two skins join there without a crease.
    """

    def __init__(self, P, fair=(0.0, 0.0), flat=(False, False), power=0.5):
        P = np.asarray(P, float)
        self.P = P
        self.v = np.mean([chord(r, power) for r in P], 0)
        self.u = np.mean([chord(P[:, j], power) for j in range(P.shape[1])], 0)
        self.KV, C = fit1(self.v, P.transpose(1, 0, 2), fair[1], *flat)
        self.KU, C = fit1(self.u, C.transpose(1, 0, 2), fair[0])
        self.C = C

    def at(self, u, v):
        """Points at every pair of u and v (grid)."""
        return np.einsum("ui,ijk,vj->uvk", cox(self.KU, self.C.shape[0], np.atleast_1d(u)), self.C, cox(self.KV, self.C.shape[1], np.atleast_1d(v)))

    def on(self, u, v):
        """Points at u[i], v[i], whatever their shape."""
        u, v = np.broadcast_arrays(np.asarray(u, float), np.asarray(v, float))
        s = u.shape
        return np.einsum("pi,ijk,pj->pk", cox(self.KU, self.C.shape[0], u.ravel()), self.C, cox(self.KV, self.C.shape[1], v.ravel())).reshape(*s, 3)

    def normal(self, u, v, h=1e-4):
        a = self.on(np.clip(np.asarray(u) + h, 0, 1), v) - self.on(np.clip(np.asarray(u) - h, 0, 1), v)
        b = self.on(u, np.clip(np.asarray(v) + h, 0, 1)) - self.on(u, np.clip(np.asarray(v) - h, 0, 1))
        n = np.cross(a, b)
        return n / np.maximum(1e-12, np.linalg.norm(n, axis=-1, keepdims=True))

    def col(self, j):
        """v of column j, also between columns."""
        return float(np.interp(j, np.arange(len(self.v)), self.v))

    def u_at(self, x, v=0.5):
        """u where the surface has this x."""
        q = np.linspace(0, 1, 1501)
        X = self.on(q, np.full_like(q, v))[:, 0]
        o = np.argsort(X)
        return np.interp(x, X[o], q[o])

    def find(self, keep, u=(0, 1), v=(0, 1), n=400):
        """(u, v) of the point that minimises keep(points)."""
        for _ in range(4):
            U, V = np.linspace(*u, n), np.linspace(*v, n)
            S = keep(self.at(U, V))
            i, j = np.unravel_index(np.argmin(S), S.shape)
            du, dv = (u[1] - u[0]) / n * 4, (v[1] - v[0]) / n * 4
            u, v = (max(0, U[i] - du), min(1, U[i] + du)), (max(0, V[j] - dv), min(1, V[j] + dv))
            n = 60
        return U[i], V[j]


# ------------------------------------------------------------------ the file


COLLECTIONS = ["Chassis", "Bodywork", "Front_Wing", "Rear_Wing", "Aerodynamics", "Suspension", "Wheels", "Tires", "Cockpit", "Halo", "Decals", "Lighting"]
MATS = {}


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    MATS.clear()
    sc = bpy.context.scene
    car = bpy.data.collections.new("Car")
    sc.collection.children.link(car)
    for n in COLLECTIONS:
        c = bpy.data.collections.new(n)
        (sc.collection if n == "Lighting" else car).children.link(c)


def mat(name):
    """A material by name; materials.py gives it its look."""
    if name not in MATS:
        m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        m.use_nodes = True
        MATS[name] = m
    return MATS[name]


def put(name, me, coll, material, mirror=True, angle=40, loc=None):
    me.materials.append(mat(material))
    o = bpy.data.objects.new(name, me)
    bpy.data.collections[coll].objects.link(o)
    if loc is not None:
        o.location = loc
    if mirror:
        m = o.modifiers.new("Other side", "MIRROR")
        m.use_axis = (False, True, False)
        m.use_mirror_merge = False
    return o


def mesh(name, V, F, uv=None, angle=40):
    """uv: one pair per vertex, in metres."""
    me = bpy.data.meshes.new(name)
    V = np.asarray(V, float).reshape(-1, 3)
    F = np.asarray(F, np.int32) if not isinstance(F, list) else F
    if isinstance(F, np.ndarray):
        me.vertices.add(len(V))
        me.vertices.foreach_set("co", V.astype(np.float32).ravel())
        me.loops.add(F.size)
        me.loops.foreach_set("vertex_index", F.ravel())
        me.polygons.add(len(F))
        me.polygons.foreach_set("loop_start", np.arange(0, F.size, F.shape[1], dtype=np.int32))
        me.update(calc_edges=True)
        me.validate(clean_customdata=False)
    else:
        me.from_pydata(V.tolist(), [], [list(map(int, q)) for q in F])
        me.update()
    if uv is not None:
        lay = me.uv_layers.new(name="UVMap")
        idx = np.empty(len(me.loops), np.int32)
        me.loops.foreach_get("vertex_index", idx)
        lay.data.foreach_set("uv", np.asarray(uv, np.float32).reshape(-1, 2)[idx].ravel())
    me.polygons.foreach_set("use_smooth", np.ones(len(me.polygons), bool))
    me.set_sharp_from_angle(angle=math.radians(angle))
    return me


def quads(n, m, ring=False, flip=False, keep=None):
    i, j = np.meshgrid(np.arange(n - 1), np.arange(m if ring else m - 1), indexing="ij")
    a, b = i * m + j, i * m + (j + 1) % m
    q = np.stack([a, b, b + m, a + m], -1).reshape(-1, 4)
    if keep is not None:
        q = q[np.asarray(keep).reshape(-1)]
    return q[:, ::-1] if flip else q


def metric(P):
    """Unrolled place of every grid point: metres along both ways, taken from the middle lines so that lettering is not stretched."""
    n, m = P.shape[:2]
    du = np.linalg.norm(np.diff(P, axis=0), axis=2)
    dv = np.linalg.norm(np.diff(P, axis=1), axis=2)
    U = np.concatenate([[0], np.cumsum(du.mean(1))])
    V = np.concatenate([[0], np.cumsum(dv.mean(0))])
    return np.stack(np.meshgrid(U, V, indexing="ij"), -1)


def normals(P):
    a, b = np.gradient(P, axis=0), np.gradient(P, axis=1)
    n = np.cross(a, b)
    return n / np.maximum(1e-12, np.linalg.norm(n, axis=2, keepdims=True))


def flange(P, sides="", deep=0.006, r=0.0009, out=1.0):
    """Turns the edges of a sheet inwards, so that a joint between two panels is a real gap with a rounded edge. sides: a (first row) b (last) c (first column) d (last)."""
    N = normals(P) * out
    prof = [(0.0, 0.0), (r * 0.62, r * 0.12), (r, r * 0.7), (r * 1.02, deep)]
    for s in sides:
        ax, end = (0, 0) if s == "a" else (0, -1) if s == "b" else (1, 0) if s == "c" else (1, -1)
        E, En = np.take(P, end, ax), np.take(N, end, ax)
        I = np.take(P, 1 if end == 0 else -2, ax)
        d = E - I
        d /= np.maximum(1e-9, np.linalg.norm(d, axis=1, keepdims=True))
        add = [E - d * r + d * a - En * b for a, b in prof]
        rows = [np.expand_dims(q, ax) for q in add]
        if end == 0:
            P = np.concatenate(rows[::-1] + [np.delete(P, 0, ax)], ax)
            N = np.concatenate([np.expand_dims(En, ax)] * len(rows) + [np.delete(N, 0, ax)], ax)
        else:
            P = np.concatenate([np.delete(P, P.shape[ax] - 1, ax)] + rows, ax)
            N = np.concatenate([np.delete(N, N.shape[ax] - 1, ax)] + [np.expand_dims(En, ax)] * len(rows), ax)
    return P


def sheet(name, P, coll, material, flip=False, ring=False, mirror=True, keep=None, uv=True, angle=40, solid=0.0):
    """A grid of points as a surface. flip turns its front round; solid gives it thickness inwards."""
    n, m = P.shape[:2]
    me = mesh(name, P, quads(n, m, ring, flip, keep), metric(P) if uv else None, angle)
    o = put(name, me, coll, material, mirror)
    if solid:
        s = o.modifiers.new("Thickness", "SOLIDIFY")
        s.thickness, s.offset, s.use_even_offset = solid, -1, True
        if mirror:
            o.modifiers.move(1, 0)
    return o


def loft(name, rows, coll, material, caps=(True, True), mirror=True, angle=40, uv=True):
    """Closed loops skinned to a solid, always facing out."""
    R = np.asarray(rows, float)
    n, m = R.shape[:2]
    F = quads(n, m, True).tolist()
    mid = R.mean(1)
    vol = 0.0
    for i in range(n - 1):
        a, b, c = R[i], np.roll(R[i], -1, 0), R[i + 1]
        vol += np.sum((a + b + c) / 3 * np.cross(b - a, c - a) - (mid[i] + mid[i + 1]) / 2 * np.cross(b - a, c - a))
    if vol < 0:
        F = [q[::-1] for q in F]
    V = R.reshape(-1, 3)
    if caps[0]:
        q = list(range(m))
        F.append(q[::-1] if vol > 0 else q)
    if caps[1]:
        q = [(n - 1) * m + j for j in range(m)]
        F.append(q if vol > 0 else q[::-1])
    return put(name, mesh(name, V, F, metric(R) if uv else None, angle), coll, material, mirror)


def bar(name, path, r, coll, material, sides=24, flat=None, ref=(0, 0, 1), n=None, mirror=True, caps=(True, True), chordwise=None):
    """
    Bar along a path. r: radius, or a function of 0..1. flat=(a, b): oval, a along ref x path, b along ref.
    chordwise=(front, thick): a streamlined section `front` long and `thick` high whose chord follows +x.
    """
    P = Curve(path).even(n or max(6, len(path) * 6)) if len(path) > 2 else np.array([lerp(A(*path[0]), A(*path[1]), t) for t in np.linspace(0, 1, n or 9)])
    rows = []
    T = np.gradient(P, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True)
    up = A(*ref)
    for i, p in enumerate(P):
        t, k = T[i], i / (len(P) - 1)
        s = np.cross(up, t)
        s /= np.linalg.norm(s)
        w = np.cross(t, s)
        q = r(k) if callable(r) else r
        if chordwise:
            c, h = (chordwise(k) if callable(chordwise) else chordwise)
            g = np.arange(sides) / sides * 2 * PI
            xx = np.cos(g)
            # rounded nose, long thin tail
            pro = np.sin(g) * np.sqrt(np.clip((1 + xx) / 2, 0, 1)) ** 0.9 * 1.25
            f = A(1, 0, 0) - t * t[0]
            f /= np.linalg.norm(f)
            z = np.cross(t, f)
            z *= 1 if z[2] >= 0 else -1
            rows.append(p + np.outer(xx * c / 2, f) + np.outer(pro * h / 2, z))
            continue
        a, b = (q, q) if flat is None else (q * flat[0], q * flat[1])
        g = np.arange(sides) / sides * 2 * PI
        rows.append(p + np.outer(np.cos(g) * a, s) + np.outer(np.sin(g) * b, w))
    return loft(name, rows, coll, material, caps, mirror)


def foil(n=40, thick=0.1, camber=0.06, tail=0.01, peak=0.4):
    """Wing section of chord 1 as a loop from the tail over the top to the nose and back below: (along, up)."""
    s = (1 - np.cos(np.linspace(0, PI, n + 1))) / 2
    t = 5 * thick * (0.2969 * np.sqrt(s) - 0.126 * s - 0.3516 * s**2 + 0.2843 * s**3 - 0.1036 * s**4) + tail * s / 2
    c = np.where(s < peak, camber / peak**2 * (2 * peak * s - s * s), camber / (1 - peak) ** 2 * ((1 - 2 * peak) + 2 * peak * s - s * s))
    top, bot = np.stack([s, -c + t], 1), np.stack([s, -c - t], 1)
    return np.concatenate([top[::-1], bot[1:]])


def wing(name, le, te, coll, material, thick=0.1, camber=0.06, n=40, stations=80, tail=0.0014, mirror=True, up=(0, 0, 1), peak=0.4, caps=(True, True), fair=0.0):
    """Wing between a leading and a trailing edge (points along the span). camber > 0 pushes the car down."""
    L, T = Curve(le, fair), Curve(te, fair)
    t = np.linspace(0, 1, stations)
    P, Q = L(t), T(t)
    U = np.broadcast_to(A(*up), P.shape) if np.ndim(up) == 1 else Curve(up)(t)
    rows = []
    for i in range(stations):
        c = Q[i] - P[i]
        l = np.linalg.norm(c)
        w = U[i] - c * np.dot(U[i], c) / l**2
        w /= np.linalg.norm(w)
        k = i / (stations - 1)
        f = foil(n, thick(k) if callable(thick) else thick, camber(k) if callable(camber) else camber, tail / l, peak)
        rows.append(P[i] + np.outer(f[:, 0], c) + np.outer(f[:, 1] * l, w))
    return loft(name, rows, coll, material, caps, mirror)


def plate(name, outline, thick, coll, material, bend=None, mirror=True, edge=0.4, inset=None):
    """
    Flat panel with rounded edges from an outline [(a, b)...] in its own plane. bend(a, b) -> point and is where the panel's middle goes; default (a, 0, b).
    """
    import mathutils
    o = np.asarray(outline, float)
    if np.sum(o[:, 0] * np.roll(o[:, 1], -1) - np.roll(o[:, 0], -1) * o[:, 1]) < 0:
        o = o[::-1]
    lo, hi = o.min(0), o.max(0)
    step = max(0.004, (hi - lo).max() / 90)
    # inner points on a grid, kept off the edge, then a triangulation that respects the outline
    d = np.roll(o, -1, 0) - o
    dense = np.concatenate([o[i] + np.outer(np.arange(max(1, int(np.ceil(np.hypot(*d[i]) / step)))) / max(1, int(np.ceil(np.hypot(*d[i]) / step))), d[i]) for i in range(len(o))])
    X, Y = np.meshgrid(np.arange(lo[0], hi[0], step), np.arange(lo[1], hi[1], step))
    g = np.stack([X.ravel() + (np.round(Y.ravel() / step) % 2) * step / 2, Y.ravel()], 1)
    e = np.roll(dense, -1, 0) - dense
    rel = g[:, None] - dense[None]
    k = np.clip((rel * e[None]).sum(2) / np.maximum(1e-12, (e * e).sum(1)), 0, 1)
    dist = np.linalg.norm(rel - k[..., None] * e[None], axis=2).min(1)
    y0, y1 = dense[:, 1], np.roll(dense[:, 1], -1)
    x0, x1 = dense[:, 0], np.roll(dense[:, 0], -1)
    with np.errstate(divide="ignore", invalid="ignore"):
        cr = ((y0[None] > g[:, 1:2]) != (y1[None] > g[:, 1:2])) & (g[:, :1] < (x1 - x0)[None] * (g[:, 1:2] - y0[None]) / (y1 - y0)[None] + x0[None])
    g = g[(cr.sum(1) % 2 == 1) & (dist > step * 0.6)]
    pts = np.concatenate([dense, g])
    m = len(dense)
    vv, _, ff, *_ = mathutils.geometry.delaunay_2d_cdt([Vector(p) for p in pts], [(i, (i + 1) % m) for i in range(m)], [], 1, 1e-7)
    vv = np.array([tuple(p) for p in vv])
    f = np.array(ff, int)
    bend = bend or (lambda a, b: np.stack([a, np.zeros_like(a), b], -1))
    mid = bend(vv[:, 0], vv[:, 1])
    h = 1e-3
    N = np.cross(bend(vv[:, 0] + h, vv[:, 1]) - bend(vv[:, 0] - h, vv[:, 1]), bend(vv[:, 0], vv[:, 1] + h) - bend(vv[:, 0], vv[:, 1] - h))
    N /= np.linalg.norm(N, axis=1, keepdims=True)
    T = np.asarray(thick(vv[:, 0], vv[:, 1]) if callable(thick) else np.full(len(vv), thick), float)[:, None]
    # which of the triangulation's points lie on the outline, in order
    from mathutils.kdtree import KDTree
    kd = KDTree(len(vv))
    for i, p in enumerate(vv):
        kd.insert((p[0], p[1], 0), i)
    kd.balance()
    ring = []
    for p in dense:
        i = kd.find((p[0], p[1], 0))[1]
        if not ring or ring[-1] != i:
            ring.append(i)
    if ring[0] == ring[-1]:
        ring.pop()
    n = len(vv)
    r = np.array(ring)
    # rounded rim: the faces stop short of the outline and a half round joins them
    out = np.zeros((n, 3))
    P = mid[r]
    tan = np.roll(P, -1, 0) - np.roll(P, 1, 0)
    o_ = np.cross(tan, N[r])
    o_ /= np.maximum(1e-9, np.linalg.norm(o_, axis=1, keepdims=True))
    front, back = mid + N * T / 2, mid - N * T / 2
    front[r] -= o_ * T[r] / 2 * edge
    back[r] -= o_ * T[r] / 2 * edge
    arc = [mid[r] - o_ * T[r] / 2 * edge * (1 - math.cos(g)) + N[r] * T[r] / 2 * math.sin(g) for g in (0.9, 0.0, -0.9)]
    V = np.concatenate([front, back] + arc)
    F = [list(q) for q in f] + [list(q[::-1] + n) for q in f]
    k = len(r)
    chain = [r] + [2 * n + i * k + np.arange(k) for i in range(3)] + [r + n]
    for a, b in zip(chain, chain[1:]):
        for i in range(k):
            j = (i + 1) % k
            F.append([a[i], b[i], b[j], a[j]])
    uv = np.concatenate([vv, vv] + [vv[r]] * 3)
    return put(name, mesh(name, V, F, uv, 50), coll, material, mirror)


def spin(name, prof, coll, material, sides=128, at=(0, 0, 0), axis="y", mirror=False, angle=35, closed=False):
    """Turn a profile of (radius, along the axis) about an axis."""
    prof = np.asarray(prof, float)
    g = np.arange(sides) / sides * 2 * PI
    c, s = np.cos(g), np.sin(g)
    rows = []
    for r, h in prof:
        k = np.full(sides, h)
        rows.append(np.stack([c * r, k, s * r], 1) if axis == "y" else np.stack([k, c * r, s * r], 1) if axis == "x" else np.stack([c * r, s * r, k], 1))
    R = np.array(rows) + A(*at)
    if closed:
        R = np.concatenate([R, R[:1]])
    n = len(R)
    F = quads(n, sides, True)
    # out is away from the profile's own middle
    mid = R.mean(1)
    a = R[:-1]
    b = np.roll(R[:-1], -1, 1)
    d = R[1:]
    nn = np.cross(b - a, d - a)
    if closed:
        c0 = prof.mean(0)
        rad = a - mid[:-1, None]
        rad /= np.maximum(1e-9, np.linalg.norm(rad, axis=2, keepdims=True))
        ax = {"x": A(1, 0, 0), "y": A(0, 1, 0), "z": A(0, 0, 1)}[axis]
        out = rad * (prof[:, 0] - c0[0])[:, None, None] + ax * (prof[:, 1] - c0[1])[:, None, None]
        sgn = np.sum(nn * out)
    else:
        sgn = np.sum(nn * (a - mid[:-1, None]))
    U = np.stack(np.meshgrid(np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(R[:, 0], axis=0), axis=1))]), g * prof[:, 0].max(), indexing="ij"), -1)
    return put(name, mesh(name, R, F if sgn > 0 else F[:, ::-1], U, angle), coll, material, mirror)


def grid(a, b, n, ease=0.0):
    """n values from a to b; ease > 0 packs them towards both ends."""
    t = np.linspace(0, 1, n)
    return lerp(a, b, lerp(t, (1 - np.cos(t * PI)) / 2, ease))


def cm(text):
    """'y,z y,z ...' in centimetres"""
    return np.array([[float(c) for c in p.split(",")] for p in text.split()]) / 100


# ------------------------------------------------------------------ panels: a skin with parts cut away and turned-in edges


def chains(edges):
    """Joins edges (pairs of numbers) to rows; a row that ends where it starts is closed."""
    nb = {}
    for a, b in edges:
        nb.setdefault(a, []).append(b)
        nb.setdefault(b, []).append(a)
    left = {tuple(sorted(e)) for e in edges}
    out = []
    ends = [k for k, q in nb.items() if len(q) != 2] + list(nb)
    for s in ends:
        while True:
            q = [b for b in nb[s] if tuple(sorted((s, b))) in left]
            if not q:
                break
            row = [s]
            while True:
                q = [b for b in nb[row[-1]] if tuple(sorted((row[-1], b))) in left]
                if not q:
                    break
                left.discard(tuple(sorted((row[-1], q[0]))))
                row.append(q[0])
                if q[0] == s:
                    break
            out.append(row)
    return out


class Panel:
    """
    A grid of points that can be trimmed by any function of position and then gets rounded, turned-in edges.

        p = Panel(P)                      P: grid of points; front faces along +normals(P) * out
        p.cut(f)                          keeps what has f(points) > 0
        p.rim(r, depth)                   turns every cut edge inwards (r: radius of the edge)
        p.put(name, collection, material)
    """

    def __init__(self, P, out=1, N=None):
        P = np.asarray(P, float)
        n, m = P.shape[:2]
        self.V = P.reshape(-1, 3).copy()
        self.N = (normals(P) if N is None else N).reshape(-1, 3) * out
        self.UV = metric(P).reshape(-1, 2)
        q = quads(n, m)
        # leave out faces without area (folds, poles)
        a, b, c, d = (self.V[q[:, k]] for k in range(4))
        self.F = [tuple(f) for f in q[np.linalg.norm(np.cross(c - a, d - b), axis=1) > 1e-12]]
        self.out = out
        self.edge = {}
        self.ncut = 0

    def cut(self, f, rim=True, snap=0.22):
        f_ = lambda V, N=None: np.asarray(f(V), float)
        val = f_(self.V)
        E = np.array(sorted({(min(a, b), max(a, b)) for q in self.F for a, b in zip(q, q[1:] + q[:1]) if (val[a] > 0) != (val[b] > 0)}), int).reshape(-1, 2)
        k = self.ncut = self.ncut + 1
        if len(E) == 0:
            self.F = [q for q in self.F if val[q[0]] > 0]
            return self

        def cross_at(a, b):
            lo, hi = np.zeros(len(a)), np.ones(len(a))
            va, vb = val[a], val[b]
            t = np.clip(va / (va - vb), 0, 1)
            for _ in range(7):
                g = f_(self.V[a] + (self.V[b] - self.V[a]) * t[:, None])
                same = (g > 0) == (va > 0)
                lo, hi = np.where(same, t, lo), np.where(same, hi, t)
                t = (lo + hi) / 2
            return t

        t = cross_at(E[:, 0], E[:, 1])
        # a corner close to the line moves onto it: no slivers
        best = {}
        for (a, b), s in zip(E, t):
            for i, j, w in ((a, b, s), (b, a, 1 - s)):
                if w < snap and w < best.get(i, (9,))[0]:
                    best[i] = (w, j)
        for i, (w, j) in best.items():
            best[i] = (w, j, self.V[i] + (self.V[j] - self.V[i]) * w, self.N[i] + (self.N[j] - self.N[i]) * w, self.UV[i] + (self.UV[j] - self.UV[i]) * w)
        for i, (_, _, p, n_, uv) in best.items():
            self.V[i], self.N[i], self.UV[i], val[i] = p, n_, uv, 0.0
        new, V, N, UV = {}, [], [], []
        E = [(a, b) for a, b in E if val[a] * val[b] < 0]
        if E:
            E = np.array(E)
            t = cross_at(E[:, 0], E[:, 1])[:, None]
            for i, e in enumerate(E):
                new[tuple(e)] = len(self.V) + i
            for name in ("V", "N", "UV"):
                X = getattr(self, name)
                setattr(self, name, np.concatenate([X, X[E[:, 0]] + (X[E[:, 1]] - X[E[:, 0]]) * t]))
        val = np.concatenate([val, np.zeros(len(self.V) - len(val))])
        F, seen = [], {}
        for q in self.F:
            v = val[list(q)]
            if v.min() >= 0:
                if v.max() > 0:
                    F.append(q)
                continue
            if v.max() <= 0:
                continue
            p = []
            for a, b in zip(q, q[1:] + q[:1]):
                if val[a] >= 0:
                    p.append(a)
                if val[a] * val[b] < 0:
                    p.append(new[(min(a, b), max(a, b))])
            p = [a for i, a in enumerate(p) if a != p[i - 1]]
            if len(p) > 2:
                F.append(tuple(p))
        self.F = F
        for q in F:
            for a, b in zip(q, q[1:] + q[:1]):
                if val[a] == 0 and val[b] == 0:
                    e = (min(a, b), max(a, b))
                    seen[e] = seen.get(e, 0) + 1
                    self.edge.pop(e, None)
        if rim:
            for e, c in seen.items():
                if c == 1:
                    self.edge[e] = k
        return self

    def open(self, side):
        """Marks a border of the grid as an edge to be turned in as well: call before any cut. side: a first row, b last, c first column, d last."""
        raise NotImplementedError

    def border(self):
        """All border edges of the panel become edges to turn in."""
        c = {}
        for q in self.F:
            for a, b in zip(q, q[1:] + q[:1]):
                e = (min(a, b), max(a, b))
                c[e] = c.get(e, 0) + 1
        for e, k in c.items():
            if k == 1:
                self.edge.setdefault(e, 0)
        return self

    def rim(self, r=0.0008, depth=0.006, only=None, prof=None, steps=4):
        """prof: own list of (outwards, inwards, (normal part, outward part))."""
        pick = [e for e, k in self.edge.items() if only is None or k in np.atleast_1d(only)]
        if not pick:
            return self
        for e in pick:
            self.edge.pop(e)
        side = {}
        for q in self.F:
            c = None
            for a, b in zip(q, q[1:] + q[:1]):
                e = (min(a, b), max(a, b))
                if e in side or e not in PICK(pick):
                    continue
                c = self.V[list(q)].mean(0) if c is None else c
                side[e] = (c, (a, b))
        if prof is None:
            g = np.linspace(0, PI / 2, steps + 1)[1:]
            prof = [(r * math.sin(a), r * (1 - math.cos(a)), (math.cos(a), math.sin(a))) for a in g] + [(r, depth, (0, 1))]
        self.loops = getattr(self, "loops", [])
        for row in chains(pick):
            closed = row[0] == row[-1]
            ids = np.array(row[:-1] if closed else row)
            P, N = self.V[ids], self.N[ids]
            N = N / np.maximum(1e-12, np.linalg.norm(N, axis=1, keepdims=True))
            if closed:
                T = np.roll(P, -1, 0) - np.roll(P, 1, 0)
            else:
                T = np.gradient(P, axis=0) if len(P) > 1 else np.zeros_like(P)
            T -= N * (T * N).sum(1, keepdims=True)
            D = np.cross(T, N)
            D /= np.maximum(1e-12, np.linalg.norm(D, axis=1, keepdims=True))
            i = len(ids) // 2
            e = (min(ids[i - 1], ids[i]), max(ids[i - 1], ids[i]))
            c, (a, b) = side.get(e, (P.mean(0), (0, 0)))
            s = 1 if np.dot(D[i], (P[i] + P[i - 1]) / 2 - c) > 0 else -1
            D *= s
            # smooth the outward direction a little along the row
            for _ in range(2):
                q = (np.roll(D, 1, 0) + 2 * D + np.roll(D, -1, 0)) / 4
                if not closed:
                    q[0], q[-1] = D[0], D[-1]
                D = q / np.maximum(1e-12, np.linalg.norm(q, axis=1, keepdims=True))
            prev = ids
            fwd = a == ids[i - 1]
            for o, h, (cn, cd) in prof:
                base = len(self.V)
                self.V = np.concatenate([self.V, P + D * o - N * h])
                self.N = np.concatenate([self.N, N * cn + D * cd])
                self.UV = np.concatenate([self.UV, self.UV[ids] + (o + h)])
                cur = np.arange(base, base + len(ids))
                m = len(ids)
                for j in range(m if closed else m - 1):
                    k = (j + 1) % m
                    f = (prev[j], prev[k], cur[k], cur[j])
                    self.F.append(f[::-1] if fwd else f)
                prev = cur
            self.loops.append((P, N, D, closed))
        return self

    def put(self, name, coll, material, mirror=True):
        used = np.unique(np.concatenate([np.array(q) for q in self.F]))
        k = np.full(len(self.V), -1)
        k[used] = np.arange(len(used))
        F = [tuple(int(k[a]) for a in (q[::-1] if self.out > 0 else q)) for q in self.F]
        me = mesh(name, self.V[used], F, self.UV[used], 180)
        N = self.N[used]
        L = np.linalg.norm(N, axis=1, keepdims=True)
        N = np.where(L > 1e-9, N / np.maximum(L, 1e-12), 0)
        if len(me.vertices) == len(N):
            me.normals_split_custom_set_from_vertices(N.astype(float).tolist())
        return put(name, me, coll, material, mirror)


class PICK:
    """quick membership for edges"""
    _last = (None, None)

    def __new__(cls, pick):
        if cls._last[0] is not pick:
            cls._last = (pick, set(pick))
        return cls._last[1]


# signed shapes for cuts (positive inside)
def box(P, lo, hi, r=0.0, axes=(0, 2)):
    """Rounded rectangle in two of the axes: > 0 inside, in metres."""
    lo, hi = np.minimum(lo, hi), np.maximum(lo, hi)
    c, h = (lo + hi) / 2, (hi - lo) / 2 - r
    d = np.abs(P[:, list(axes)] - c) - h
    return r - (np.linalg.norm(np.maximum(d, 0), axis=1) + np.minimum(d.max(1), 0))


def poly(P, outline, r=0.0, axes=(0, 2)):
    """Distance to an outline (points in order) in two axes, > 0 inside; r rounds the corners."""
    o = np.asarray(outline, float)
    X = P[:, list(axes)]
    d = np.full(len(X), 1e9)
    ins = np.zeros(len(X), bool)
    for a, b in zip(o, np.roll(o, -1, 0)):
        e = b - a
        k = np.clip(((X - a) @ e) / (e @ e), 0, 1)
        d = np.minimum(d, np.linalg.norm(X - a - k[:, None] * e, axis=1))
        with np.errstate(divide="ignore", invalid="ignore"):
            ins ^= ((a[1] > X[:, 1]) != (b[1] > X[:, 1])) & (X[:, 0] < e[0] * (X[:, 1] - a[1]) / e[1] + a[0])
    return np.where(ins, d, -d) + r


def screws(name, P, N, coll, r=0.0035, material="Screw", mirror=True, proud=0.0004):
    """Countersunk screws with a hexagon socket at points P, standing along N."""
    P, N = np.asarray(P, float).reshape(-1, 3), np.asarray(N, float).reshape(-1, 3)
    N = N / np.linalg.norm(N, axis=1, keepdims=True)
    k = 18
    g = np.arange(k) / k * 2 * PI
    # radius, height, corners (0 round, 1 hexagon)
    prof = [(1.0, -0.0006, 0), (1.0, proud * 0.6, 0), (0.93, proud, 0), (0.5, proud, 1), (0.47, -0.0011, 1)]
    hexa = np.cos(PI / 6) / np.cos((g + PI / 6) % (PI / 3) - PI / 6)
    V, F = [], []
    for p, n in zip(P, N):
        a = np.cross(n, A(0, 0, 1) if abs(n[2]) < 0.9 else A(1, 0, 0))
        a /= np.linalg.norm(a)
        b = np.cross(n, a)
        s = len(V)
        for q, h, hx in prof:
            rr = r * q * (hexa if hx else 1)
            V += list(p + n * h + np.outer(np.cos(g) * rr, a) + np.outer(np.sin(g) * rr, b))
        for i in range(len(prof) - 1):
            for j in range(k):
                F.append((s + i * k + j, s + i * k + (j + 1) % k, s + (i + 1) * k + (j + 1) % k, s + (i + 1) * k + j))
        F.append(tuple(s + (len(prof) - 1) * k + j for j in range(k)))
    return put(name, mesh(name, V, F, None, 30), coll, material, mirror)


# ------------------------------------------------------------------ two surfaces melted together


class Field:
    """Signed distance to a grid of points, positive outside, good near the surface."""

    def __init__(self, P, N):
        self.P, self.N = P.reshape(-1, 3), N.reshape(-1, 3)
        ok = np.linalg.norm(self.N, axis=1) > 0.5
        self.P, self.N = self.P[ok], self.N[ok]
        self.lo, self.hi = self.P.min(0), self.P.max(0)
        from mathutils.kdtree import KDTree
        self.tree = KDTree(len(self.P))
        for i, p in enumerate(self.P):
            self.tree.insert(p, i)
        self.tree.balance()

    def __call__(self, X, far=0.05):
        d, n = np.full(len(X), 1.0), np.zeros((len(X), 3))
        near = np.nonzero(np.all((X > self.lo - far) & (X < self.hi + far), axis=1))[0]
        if len(near) == 0:
            return d, n
        find = self.tree.find
        j = np.array([find(p)[1] for p in X[near]])
        v = X[near] - self.P[j]
        along = np.sum(v * self.N[j], 1)
        dist = np.linalg.norm(v, axis=1)
        # beside the edge of the surface the plane is no measure: use the plain distance there
        side = np.sqrt(np.maximum(0, dist**2 - along**2))
        d[near] = np.where(side > 0.012, np.maximum(along, side), along)
        n[near] = self.N[j]
        return d, n


def melt(P, N, own, other, k=0.04, steps=5):
    """Moves a grid to the smooth union of its own surface and another one; k: size of the fillet. Returns points and normals."""
    s = P.shape
    X, M = P.reshape(-1, 3).copy(), N.reshape(-1, 3).copy()
    for _ in range(steps):
        a, na = own(X)
        b, nb = other(X)
        h = np.maximum(k - np.abs(a - b), 0) / k
        f = np.minimum(a, b) - h * h * k / 4
        wa = np.where(a < b, 1 - h / 2, h / 2)[:, None]
        g = na * wa + nb * (1 - wa)
        l = np.maximum(1e-9, np.linalg.norm(g, axis=1, keepdims=True))
        t = h > 0
        X[t] -= (f[:, None] * g / l)[t]
        M[t] = (g / l)[t]
    return X.reshape(s), M.reshape(s)


def ring_skin(rows, nu, nv, fair=(0.0, 0.0), wrap=4):
    """Closed loops with matching columns -> dense grid of points, last column = first"""
    R = np.asarray(rows, float)
    m = R.shape[1]
    W = np.concatenate([R[:, -wrap:], R, R[:, :wrap + 1]], 1)
    s = Skin(W, fair)
    v = np.linspace(s.col(wrap), s.col(wrap + m), nv + 1)
    P = s.at(np.linspace(0, 1, nu), v)
    P[:, -1] = P[:, 0]
    return P


def ring_normals(P):
    N = normals(P)
    e = N[:, 0] + N[:, -1]
    e /= np.maximum(1e-12, np.linalg.norm(e, axis=1, keepdims=True))
    N[:, 0] = N[:, -1] = e
    return N


class Frame:
    """Local axes (a, b, d) placed in the car, for things such as the steering wheel."""

    def __init__(self, at, a, b, d):
        self.o, self.M = A(*at), np.array([a, b, d], float)

    def __call__(self, a, b, d=0.0):
        a, b, d = np.broadcast_arrays(np.asarray(a, float), np.asarray(b, float), np.asarray(d, float))
        return self.o + np.stack([a, b, d], -1) @ self.M


def knobs(name, frame, items, coll, material, sides=32, angle=30):
    """Many turned parts in one object. items: (a, b, profile [(radius, height)...], corners=0, depth of the corners)"""
    V, F = [], []
    g = np.arange(sides) / sides * 2 * PI
    for it in items:
        a, b, prof = it[:3]
        k, amp = (it[3], it[4]) if len(it) > 3 else (0, 0)
        n0 = len(V)
        for r, h in prof:
            q = r * (1 - amp * (0.5 + 0.5 * np.cos(g * k))) if k else np.full(sides, r)
            V += list(frame(a + np.cos(g) * q, b + np.sin(g) * q, h))
        for i in range(len(prof) - 1):
            for j in range(sides):
                F.append((n0 + i * sides + j, n0 + i * sides + (j + 1) % sides, n0 + (i + 1) * sides + (j + 1) % sides, n0 + (i + 1) * sides + j))
        F.append(tuple(n0 + (len(prof) - 1) * sides + j for j in range(sides)))
    return put(name, mesh(name, V, F, None, angle), coll, material, False)
