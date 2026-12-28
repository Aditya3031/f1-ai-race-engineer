"""
Tools for drawing the car in Blender from code: spline surfaces, wing sections, tubes.

Car space in metres: +x forward, +y up, +z right, origin on the ground midway between the
axles. Blender space is (x, -z, y). Only the right half is drawn; the replay mirrors it.
"""
import math
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

PI = math.pi
Z = dict(paint=0, carbon=1, satin=2, metal=3, helmet=4, light=5, tcam=6, screen=7, wingF=8, wingR=9, plateR=10, glass=11, suit=12, glow=13, plateF=14, halo=15, torn=16, face=17, grip=18, tread=20, side=21, rim=22, cover=23, nut=24, barrel=25, glove=26, belt=27, foam=28, button=29, tub=30)
RIG = dict(fixed=0, armF=1, armR=2, wheel=3, head=4, upF=5, upR=6, driver=7)

A = lambda *p: np.array(p, float)
mix = lambda a, b, t: a + (b - a) * t
clamp = lambda v, a=0.0, b=1.0: a if v < a else b if v > b else v


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def tab(rows):
    """Smooth, never overshooting curves through a table; the first number of each row is x, falling."""
    T = np.array(sorted(rows, key=lambda r: r[0]), float)
    xs, Y = T[:, 0], T[:, 1:]
    h, d = np.diff(xs), np.diff(Y, axis=0) / np.diff(xs)[:, None]
    m = np.zeros_like(Y)
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(xs) - 1):
        w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
        ok = d[i - 1] * d[i] > 0
        with np.errstate(divide="ignore", invalid="ignore"):
            m[i] = np.where(ok, (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]), 0)

    def at(x):
        x = clamp(x, xs[0], xs[-1])
        i = min(len(xs) - 2, max(0, int(np.searchsorted(xs, x, side="right") - 1)))
        t = (x - xs[i]) / h[i]
        a, b = Y[i], Y[i + 1]
        return (2 * t**3 - 3 * t * t + 1) * a + (t**3 - 2 * t * t + t) * h[i] * m[i] + (3 * t * t - 2 * t**3) * b + (t**3 - t * t) * h[i] * m[i + 1]

    return at


# ------------------------------------------------------------------ splines


def _cox(knots, n, t):
    N = np.zeros((len(t), len(knots) - 1))
    last = np.max(np.nonzero(np.diff(knots) > 0))
    for i in range(len(knots) - 1):
        N[:, i] = (t >= knots[i]) & (t < knots[i + 1])
    N[t >= knots[last + 1], :] = 0
    N[t >= knots[last + 1], last] = 1
    for k in range(1, 4):
        M = np.zeros_like(N)
        for i in range(len(knots) - 1 - k):
            a, b = knots[i + k] - knots[i], knots[i + k + 1] - knots[i + 1]
            if a > 0:
                M[:, i] += (t - knots[i]) / a * N[:, i]
            if b > 0:
                M[:, i] += (knots[i + k + 1] - t) / b * N[:, i + 1]
        N = M
    return N[:, :n]


def basis(n, t):
    """Weights of n control points at parameters t (0 .. n-3), ends held."""
    m = n - 3
    return _cox(np.array([0] * 4 + list(range(1, m)) + [m] * 4, float), n, np.asarray(t, float))


def spans(m, per, a=0.0):
    k = max(1, int(round((m - a) * per)))
    return np.linspace(a, m, k + 1)


FLIP = A(1, 1, -1)


def surf(net, per=(4, 4), v="free", us=None, vs=None):
    """
    Cubic spline surface over a control net [row][column][xyz].
    v: "free"; "first"/"last": that column lies in the car's middle plane; "ring": both do.
    """
    net = np.asarray(net, float)
    R, C = net.shape[:2]
    u = spans(R - 3, per[0]) if us is None else us
    if v == "free":
        w, B = spans(C - 3, per[1]) if vs is None else vs, None
        B = basis(C, w)
    else:
        other = net[:, ::-1][:, :-1] * FLIP if v == "first" else net[:, ::-1][:, 1:] * FLIP
        if v == "first":
            net = np.concatenate([other, net], 1)
            n = net.shape[1]
            B = basis(n, spans(n - 3, per[1], (n - 3) / 2) if vs is None else vs)
        elif v == "last":
            net = np.concatenate([net, other], 1)
            n = net.shape[1]
            B = basis(n, (n - 3) / 2 - spans(n - 3, per[1], (n - 3) / 2)[::-1] + (n - 3) / 2 if vs is None else vs)
        else:  # closed ring through both middle points
            full = np.concatenate([net, (net[:, ::-1] * FLIP)[:, 1:-1]], 1)
            n = full.shape[1]
            t = spans(C - 1, per[1]) if vs is None else vs
            i = np.floor(t + 1e-9).astype(int)
            f = t - i
            B = np.zeros((len(t), n))
            for k, w in ((-1, (1 - f) ** 3 / 6), (0, (3 * f**3 - 6 * f * f + 4) / 6), (1, (-3 * f**3 + 3 * f * f + 3 * f + 1) / 6), (2, f**3 / 6)):
                np.add.at(B, (np.arange(len(t)), (i + k) % n), w)
            net = full
    P = np.einsum("ui,ijk,vj->uvk", basis(R, u), net, B)
    if v in ("first", "ring"):
        P[:, 0, 2] = 0
    if v in ("last", "ring"):
        P[:, -1, 2] = 0
    return P


def line(pts, per=6):
    """Points along a cubic spline that starts and ends on the first and last control point."""
    p = np.asarray(pts, float)
    if len(p) < 4:
        p = np.array([p[0] + (p[-1] - p[0]) * i / 3 for i in range(4)]) if len(p) == 2 else np.array([p[0], p[0] / 3 + p[1] * 2 / 3, p[1] * 2 / 3 + p[2] / 3, p[2]])
    return basis(len(p), spans(len(p) - 3, per)) @ p


# ------------------------------------------------------------------ meshes


class Part:
    def __init__(self, name, v, f, zone, kind=0, weight=None, mask=None, angle=38):
        self.name, self.v, self.f, self.zone, self.kind, self.angle = name, np.asarray(v, float), f, zone, kind, angle
        self.weight = np.zeros(len(self.v)) if weight is None else np.asarray(weight, float)
        self.mask = np.zeros(len(self.v)) if mask is None else np.asarray(mask, float)
        self.normals = None


class Car:
    """A list of parts at one level of detail (0 finest .. 2)."""

    def __init__(self, level):
        self.L, self.parts = level, []

    def pick(self, *by_level):
        return by_level[min(self.L, len(by_level) - 1)]

    def add(self, *a, **k):
        p = Part(*a, **k)
        self.parts.append(p)
        return p

    def grid(self, name, P, zone, flip=False, ring=False, drop=None, **k):
        """Quads over points [i][j]. `ring` closes j. `drop(centre)` leaves faces out."""
        n, m = P.shape[:2]
        v = P.reshape(-1, 3)
        key, at, ids = {}, [], np.zeros(n * m, int)
        for i, p in enumerate(v):  # weld what coincides
            q = tuple(np.round(p * 1e5).astype(int))
            if q not in key:
                key[q] = len(at)
                at.append(i)
            ids[i] = key[q]
        f = []
        for i in range(n - 1):
            for j in range(m if ring else m - 1):
                a, b = i * m + j, i * m + (j + 1) % m
                q = [ids[a], ids[b], ids[b + m], ids[a + m]]
                q = [c for t, c in enumerate(q) if c != q[t - 1]]
                if len(set(q)) < 3 or (drop and drop(np.mean([v[at[c]] for c in q], 0))):
                    continue
                f.append(q[::-1] if flip else q)
        W = k.pop("weight", None)
        M = k.pop("mask", None)
        w = None if W is None else np.asarray(W).reshape(-1)[at]
        mk = None if M is None else np.asarray(M).reshape(-1)[at]
        return self.add(name, v[at], f, zone, weight=w, mask=mk, **k)

    def loft(self, name, rows, zone, caps=(True, True), **k):
        """Skin closed loops of points into a solid, turned the right way out by its volume."""
        R = np.asarray(rows, float)
        n, m = R.shape[:2]
        v, f = R.reshape(-1, 3), []
        for i in range(n - 1):
            for j in range(m):
                a, b = i * m + j, i * m + (j + 1) % m
                f.append([a, b, b + m, a + m])
        W = k.pop("weight", None)
        w = None if W is None else np.repeat(np.asarray([W(i / (n - 1)) for i in range(n)]), m)
        lids = []
        for e, i in ((0, 0), (1, n - 1)):
            if caps[e]:
                lids.append([i * m + j for j in range(m)][:: -1 if e == 0 else 1])
        vol = 0.0
        for q in f + lids:
            for t in range(1, len(q) - 1):
                vol += np.dot(v[q[0]], np.cross(v[q[t]], v[q[t + 1]]))
        if not all(caps):  # open ends: judge by the rows' own middles
            vol = 0.0
            mid = R.mean(1)
            for i in range(n - 1):
                for j in range(m):
                    a, b, c = R[i, j], R[i, (j + 1) % m], R[i + 1, j]
                    vol += np.dot((a + b + c) / 3 - (mid[i] + mid[i + 1]) / 2, np.cross(b - a, c - a))
        f += lids
        if vol < 0:
            f = [q[::-1] for q in f]
        return self.add(name, v, f, zone, weight=w, **k)

    def tube(self, name, path, r, sides, zone, flat=None, half=False, **k):
        """
        Round (or, with flat=(a, b), oval) bar along a path. r may depend on 0..1 along it.
        half: the path lies in the car's middle plane, so only the right side of the bar is drawn; the mirror adds the other.
        """
        P = np.asarray(path, float)
        rows, ref = [], None
        for i, p in enumerate(P):
            t = P[min(len(P) - 1, i + 1)] - P[max(0, i - 1)]
            t = t / (np.linalg.norm(t) or 1)
            if ref is None:
                ref = A(0, 1, 0) if abs(t[1]) < 0.9 else A(1, 0, 0)
            s = np.cross(t, ref)
            s /= np.linalg.norm(s) or 1
            ref = np.cross(s, t)
            q = r(i / (len(P) - 1)) if callable(r) else r
            a, b = (q, q) if flat is None else (q * flat[0], q * flat[1])
            if half:
                g = np.linspace(-PI / 2, PI / 2, max(3, sides // 2 + 1))
                rows.append(p + np.outer(np.cos(g) * a, s * (1 if s[2] > 0 else -1)) + np.outer(np.sin(g) * b, ref))
                continue
            g = np.arange(sides) / sides * 2 * PI
            rows.append(p + np.outer(np.cos(g) * a, s) + np.outer(np.sin(g) * b, ref))
        if half:  # closed at both ends by the middle of the first and last ring
            rows = [np.repeat(P[:1], len(rows[0]), 0), *rows, np.repeat(P[-1:], len(rows[0]), 0)]
            return self.grid(name, np.array(rows), zone, **k)
        return self.loft(name, rows, zone, **k)

    def wing(self, name, le, te, zone, camber=0.05, thick=0.1, n=None, tail=0.0012, flip=False, **k):
        """
        Aerofoil through leading and trailing edge points, one pair per station.
        camber > 0 bends the middle down, as wings that push a car down do.
        """
        le, te = np.asarray(le, float), np.asarray(te, float)
        n = n or self.pick(15, 8, 4)
        s = (1 - np.cos(np.linspace(0, 1, n + 1) * PI)) / 2
        rows, ups = [], []
        for i in range(len(le)):
            span = le[min(len(le) - 1, i + 1)] + te[min(len(le) - 1, i + 1)] - le[max(0, i - 1)] - te[max(0, i - 1)]
            up = np.cross(te[i] - le[i], span)
            ups.append(up / (np.linalg.norm(up) or 1))
        ups = np.array(ups) * (-1 if np.sum([u[1] for u in ups]) < 0 else 1) * (-1 if flip else 1)
        for i in range(len(le)):
            c, up = te[i] - le[i], ups[i]
            L = np.linalg.norm(c)
            tk = thick[i] if np.ndim(thick) else thick
            cb = camber[i] if np.ndim(camber) else camber
            t = 5 * tk * L * (0.2969 * np.sqrt(s) - 0.126 * s - 0.3516 * s**2 + 0.2843 * s**3 - 0.1036 * s**4) + tail * s / 2
            m = le[i] + np.outer(s, c) - np.outer(cb * L * 4 * s * (1 - s) * (1.25 - 0.5 * s), up)
            top, bot = m + np.outer(t, up), m - np.outer(t, up)
            rows.append(np.concatenate([top[::-1], bot[1:]]))
        return self.loft(name, rows, zone, **k)

    def plate(self, name, P, t, zone, bevel=0.3, **k):
        """Give a sheet of points [i][j] thickness t, with rounded edges."""
        P = np.asarray(P, float)
        n, m = P.shape[:2]
        du, dv = np.gradient(P, axis=0), np.gradient(P, axis=1)
        N = np.cross(du, dv)
        N /= np.maximum(1e-9, np.linalg.norm(N, axis=2, keepdims=True))
        T = np.full((n, m, 1), t / 2.0) if np.isscalar(t) else np.asarray(t)[..., None] / 2
        if self.L < 2:
            T[[0, -1], :] *= bevel
            T[:, [0, -1]] *= bevel
        top, bot = P + N * T, P - N * T
        v = np.concatenate([top.reshape(-1, 3), bot.reshape(-1, 3)])
        o, f = n * m, []
        for i in range(n - 1):
            for j in range(m - 1):
                a = i * m + j
                f += [[a, a + 1 * m, a + m + 1, a + 1], [o + a, o + a + 1, o + a + m + 1, o + a + m]]
        edge = [i * m for i in range(n)] + [(n - 1) * m + j for j in range(1, m)] + [i * m + m - 1 for i in range(n - 2, -1, -1)] + [j for j in range(m - 2, 0, -1)]
        for a, b in zip(edge, edge[1:] + edge[:1]):
            f.append([a, o + a, o + b, b])
        # orientation by volume
        vol = sum(np.dot(v[q[0]], np.cross(v[q[1]], v[q[2]]) + np.cross(v[q[2]], v[q[3]])) for q in f)
        if vol < 0:
            f = [q[::-1] for q in f]
        W = k.pop("weight", None)
        return self.add(name, v, f, zone, weight=W, **k)

    def spin(self, name, prof, zone, sides, centre=(0, 0, 0), smooth=35, **k):
        """Turn a profile of (radius, z) about the wheel axis."""
        rows = []
        for r, z in prof:
            g = np.arange(sides) / sides * 2 * PI
            rows.append(np.stack([np.cos(g) * r, np.sin(g) * r, np.full(sides, z)], 1) + A(*centre))
        return self.loft(name, rows, zone, caps=k.pop("caps", (False, False)), angle=smooth, **k)


def right_half(p):
    """Leaves only the right side of a part that stands in the car's middle plane: the mirror adds the other."""
    p.f = [q for q in p.f if p.v[q, 2].mean() > 1e-6]
    p.v[:, 2] = np.maximum(0, p.v[:, 2])
    return p


def even(n, a=0.0, b=1.0):
    return np.linspace(a, b, n + 1)


def soft(n, r=0.03):
    """0..1 with extra lines near both ends, for plates with rounded edges."""
    return np.concatenate([[0, r * 0.35, r], np.linspace(r, 1 - r, n + 1)[1:-1], [1 - r, 1 - r * 0.35, 1]])


def outside(parts, mirror=True):
    """Turn every surface so that its front is the side open to the air. The replay draws only fronts."""
    V, F, o = [], [], 0
    for p in parts:
        for s in (1, -1) if mirror else (1,):
            V.append(p.v * A(1, 1, s))
            F += [[c + o for c in q] for q in p.f]
            o += len(p.v)
    tree = BVHTree.FromPolygons(np.concatenate(V).tolist(), F)
    k = np.arange(14)
    y, g = 1 - (2 * k + 1) / 28, k * 2.39996
    dome = np.stack([np.cos(g) * np.sqrt(1 - y * y), np.sin(g) * np.sqrt(1 - y * y), y], 1)
    rng, turned = np.random.default_rng(1), []

    def room(c, n):
        t = np.cross(n, A(0, 0, 1) if abs(n[2]) < 0.9 else A(1, 0, 0))
        t /= np.linalg.norm(t)
        b = np.cross(n, t)
        s = 0.0
        for d in dome:
            hit = tree.ray_cast(Vector(c + n * 4e-4), Vector(t * d[0] + b * d[1] + n * d[2]), 6.0)[3]
            s += (1.0 if hit is None else 0.12 * min(hit, 0.6)) * d[2]  # sight of the sky counts most
        return s

    for p in parts:
        if p.normals is not None:
            continue
        # pieces that hang together
        root = list(range(len(p.v)))

        def find(i):
            while root[i] != i:
                root[i] = root[root[i]]
                i = root[i]
            return i

        for q in p.f:
            for c in q[1:]:
                root[find(c)] = find(q[0])
        groups = {}
        for i, q in enumerate(p.f):
            groups.setdefault(find(q[0]), []).append(i)
        for ids in groups.values():
            C, N = [], []
            for i in ids:
                q = p.v[p.f[i]]
                C.append(q.mean(0))
                N.append(sum(np.cross(q[t] - q[0], q[t + 1] - q[0]) for t in range(1, len(q) - 1)))
            w = np.linalg.norm(N, axis=1)
            if w.sum() <= 0:
                continue
            front = back = 0.0
            for i in rng.choice(len(ids), min(48, len(ids)), p=w / w.sum(), replace=False if (w > 0).sum() >= min(48, len(ids)) else True):
                n = N[i] / w[i]
                front += room(C[i], n)
                back += room(C[i], -n)
            if back > front:
                turned.append(p.name)
                for i in ids:
                    p.f[i] = p.f[i][::-1]
    return turned


# ------------------------------------------------------------------ into Blender


def to_blender(v):
    return np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)


def mesh_of(p, name=None):
    me = bpy.data.meshes.new(name or p.name)
    me.from_pydata(to_blender(p.v).tolist(), [], [list(map(int, q)) for q in p.f])
    me.update()
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    me.set_sharp_from_angle(angle=math.radians(p.angle))
    if p.normals is not None:
        me.normals_split_custom_set_from_vertices(to_blender(p.normals).tolist())
    return me


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)
