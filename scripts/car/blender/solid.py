"""
Solids described by a formula (how far a point is from the surface, negative inside), turned
into meshes with smooth normals, and cut along curves into pieces of different material.

Same space as lib.py: metres, +x forward, +y up, +z right.
"""
import bpy
import numpy as np
import openvdb as vdb
from mathutils import Vector, kdtree
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt
from lib import Part, tab

# ------------------------------------------------------------------ formulas


def smax(a, b, k):
    """The larger of two, with the edge between them rounded over about k metres."""
    h = np.clip(0.5 + 0.5 * (a - b) / k, 0, 1)
    return b + (a - b) * h + k * h * (1 - h)


def smin(a, b, k):
    return -smax(-a, -b, k)


def curve(rows, lo, hi, n=2000):
    """lib.tab for many places at once, one value per row."""
    f, x = tab(rows), np.linspace(lo, hi, n)
    y = np.array([f(v)[0] for v in x])
    return lambda q: np.interp(q, x, y)


def capsule(p, a, b, ra, rb=None):
    """A limb from a to b, as thick as ra there and rb here."""
    a, b, rb = np.asarray(a, float), np.asarray(b, float), ra if rb is None else rb
    d = b - a
    t = np.clip(((p - a) @ d) / max(1e-9, d @ d), 0, 1)
    return np.linalg.norm(p - a - t[:, None] * d, axis=1) - (ra + (rb - ra) * t)


def ellipsoid(p, c, r):
    q, r = p - np.asarray(c, float), np.asarray(r, float)
    k, g = np.linalg.norm(q / r, axis=1), np.linalg.norm(q / (r * r), axis=1)
    return np.where(g > 1e-9, k * (k - 1) / np.maximum(g, 1e-9), -np.min(r))


def box(p, c, h, r=0.0):
    """Box around c with half sizes h, edges rounded by r."""
    q = np.abs(p - np.asarray(c, float)) - (np.asarray(h, float) - r)
    return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - r


def slope(f, p, e=1.5e-3):
    return np.stack([f(p + d) - f(p - d) for d in np.eye(3) * e], 1) / (2 * e)


def settle(f, p, n=5):
    """Move points onto the surface."""
    for _ in range(n):
        g = slope(f, p)
        p = p - g * (f(p) / np.maximum(1e-6, (g * g).sum(1)))[:, None]
    return p


def outward(f, p, e=3e-3):
    g = slope(f, p, e)
    return g / np.maximum(1e-9, np.linalg.norm(g, axis=1, keepdims=True))


def polygons(f, lo, hi, step, share=1.0):
    """Triangles of the surface f = 0 inside a box; `share` of them are kept, or that many when it is above 1, fewest where it is flat."""
    lo, hi = np.asarray(lo, float), np.asarray(hi, float)
    n = np.ceil((hi - lo) / step).astype(int) + 1
    X = np.stack(np.meshgrid(*[lo[k] + step * np.arange(n[k]) for k in range(3)], indexing="ij"), -1).reshape(-1, 3)
    D = np.concatenate([f(X[i : i + 400000]) for i in range(0, len(X), 400000)]).reshape(n)
    g = vdb.FloatGrid(3 * step)
    g.copyFromArray(np.clip(D, -3 * step, 3 * step).astype(np.float32))
    P, T, Q = g.convertToPolygons(isovalue=0.0, adaptivity=0.0)
    me = bpy.data.meshes.new("s")
    me.from_pydata(settle(f, lo + P * step).tolist(), [], [list(map(int, t)) for t in T] + [list(map(int, q)) for q in Q])
    me.validate()
    o = bpy.data.objects.new("s", me)
    bpy.context.scene.collection.objects.link(o)
    o.modifiers.new("t", "TRIANGULATE")
    if share > 1:
        share /= len(T) + 2 * len(Q)
    if share < 1:
        o.modifiers.new("d", "DECIMATE").ratio = share
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    V, K = np.zeros(len(e.vertices) * 3), np.zeros(len(e.polygons) * 3, int)
    e.vertices.foreach_get("co", V)
    e.loops.foreach_get("vertex_index", K)
    V, K = settle(f, V.reshape(-1, 3), 3), K.reshape(-1, 3)
    bpy.data.objects.remove(o)
    bpy.data.meshes.remove(me)
    c = np.cross(V[K[:, 1]] - V[K[:, 0]], V[K[:, 2]] - V[K[:, 0]])
    turn = (c * outward(f, V)[K].mean(1)).sum(1) < 0
    K[turn] = K[turn][:, ::-1]
    return V, K


# ------------------------------------------------------------------ curves in a plane


def outline(points, per=8):
    """Closed smooth curve through points; a point given as (x, y, 1) is a corner."""
    n, out = len(points), []
    P, hard = [np.array(p[:2], float) for p in points], [len(p) > 2 and p[2] for p in points]
    for i in range(n):
        a, b = P[i], P[(i + 1) % n]
        ta = (b - a) if hard[i] else (b - P[i - 1]) / 2
        tb = (b - a) if hard[(i + 1) % n] else (P[(i + 2) % n] - a) / 2
        straight = hard[i] and hard[(i + 1) % n]
        for t in (0.0,) if straight else np.arange(per) / per:
            out.append((2 * t**3 - 3 * t * t + 1) * a + (t**3 - 2 * t * t + t) * ta + (3 * t * t - 2 * t**3) * b + (t**3 - t * t) * tb)
    return np.array(out)


def grow(o, w):
    """The same closed curve, w metres further out."""
    t = np.roll(o, -1, 0) - np.roll(o, 1, 0)
    n = np.stack([t[:, 1], -t[:, 0]], 1) / np.maximum(1e-9, np.linalg.norm(t, axis=1, keepdims=True))
    return o + w * n * np.sign(np.sum(o[:, 0] * np.roll(o[:, 1], -1) - np.roll(o[:, 0], -1) * o[:, 1]))


def stripe(points, width, per=6):
    """A band along an open smooth curve, as a closed curve."""
    P, c = [np.array(p, float) for p in points], []
    for i in range(len(P) - 1):
        a, b = P[i], P[i + 1]
        ta, tb = (b - P[max(0, i - 1)]) / 2, (P[min(len(P) - 1, i + 2)] - a) / 2
        for t in np.arange(per + (i == len(P) - 2)) / per:
            c.append((2 * t**3 - 3 * t * t + 1) * a + (t**3 - 2 * t * t + t) * ta + (3 * t * t - 2 * t**3) * b + (t**3 - t * t) * tb)
    c = np.array(c)
    d = np.gradient(c, axis=0)
    n = np.stack([-d[:, 1], d[:, 0]], 1) / np.linalg.norm(d, axis=1, keepdims=True) * (np.asarray(width).reshape(-1, 1) if np.ndim(width) else width) / 2
    return np.concatenate([c + n, (c - n)[::-1]])


def lettering(text, height, spacing=1.06, bold=0.022):
    """A word as closed curves, its middle at 0, 0."""
    c = bpy.data.curves.new("t", "FONT")
    c.body, c.size, c.align_x, c.align_y, c.resolution_u, c.space_character, c.offset = text, 1.0, "CENTER", "CENTER", 3, spacing, bold
    o = bpy.data.objects.new("t", c)
    bpy.context.scene.collection.objects.link(o)
    me = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    me.calc_loop_triangles()
    v = np.array([p.co[:2] for p in me.vertices])
    after = rim([t.vertices[:] for t in me.loop_triangles])
    bpy.data.objects.remove(o)
    v = v - (v.max(0) + v.min(0)) / 2
    v *= height / (v[:, 1].max() - v[:, 1].min())
    out = []
    while after:
        i, l = next(iter(after)), []
        while i in after:
            l.append(i)
            i = after.pop(i)
        out.append(v[l])
    return out


def rim(tris):
    """Edges with only one triangle beside them, as start -> end."""
    e = set()
    for t in tris:
        for a, b in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
            if (b, a) in e:
                e.discard((b, a))
            else:
                e.add((a, b))
    return dict(e)


def within(segs, q):
    """Is q inside the closed curves made of these pieces? Curves inside curves are holes."""
    x, y, u, v = segs[:, 0, 0], segs[:, 0, 1], segs[:, 1, 0], segs[:, 1, 1]
    return bool(np.count_nonzero(((y > q[1]) != (v > q[1])) & (q[0] < (u - x) * (q[1] - y) / np.where(v == y, 1e-12, v - y) + x)) % 2)


def fill(loops, cell=1e9):
    """Triangles inside closed curves, with extra points about `cell` metres apart."""
    pts, edges = [], []
    for l in loops:
        o = len(pts)
        pts += [tuple(p) for p in l]
        edges += [(o + i, o + (i + 1) % len(l)) for i in range(len(l))]
    segs = np.concatenate([np.stack([l, np.roll(l, -1, 0)], 1) for l in loops])
    lo, hi = segs.min((0, 1)), segs.max((0, 1))
    a, d = segs[:, 0], segs[:, 1] - segs[:, 0]
    if cell < 1e6:
        for i, x in enumerate(np.arange(lo[0] + cell / 2, hi[0], cell)):
            for y in np.arange(lo[1] + cell / 2 + (i % 2) * cell / 2, hi[1], cell):
                q = np.array((x, y))
                t = np.clip(((q - a) * d).sum(1) / np.maximum(1e-12, (d * d).sum(1)), 0, 1)
                if within(segs, q) and np.min(np.linalg.norm(a + d * t[:, None] - q, axis=1)) > cell * 0.4:
                    pts.append((x, y))
    v, _, f, *_ = delaunay_2d_cdt([Vector(p) for p in pts], edges, [], 0, 1e-6)
    v = np.array([tuple(p) for p in v])
    return v, np.array([t for t in f if within(segs, v[list(t)].mean(0))])


# ------------------------------------------------------------------ a surface that can be cut


class Shell:
    """Triangles of a formula's surface, each belonging to a zone (a material)."""

    def __init__(self, f, lo, hi, step, share, zone):
        V, K = polygons(f, lo, hi, step, share)
        self.f, self.T, self.Z = f, V[K], np.array([zone] * len(K), dtype=object)
        self.tree = BVHTree.FromPolygons(V.tolist(), K.tolist())

    def _swap(self, gone, T, Z):
        keep = np.ones(len(self.T), bool)
        keep[gone] = False
        self.T = np.concatenate([self.T[keep], np.array(T).reshape(-1, 3, 3)])
        z = np.empty(len(Z), dtype=object)
        z[:] = Z
        self.Z = np.concatenate([self.Z[keep], z])

    def cut(self, zone, loops, axes, face, on=None, mirror=True, where=None):
        """
        What lies inside closed curves becomes `zone`. axes: the two directions of space the curves are
        drawn in; face: the side they are seen from; on: only these zones; mirror: on both halves of the car;
        where: only at these places.
        """
        for s in (1, -1) if mirror else (1,):
            self._cut(zone, [np.asarray(l) * [s if k == 2 else 1 for k in axes] for l in loops], list(axes), np.array(face, float) * (1, 1, s), on, where)

    def _cut(self, zone, loops, axes, face, on, where):
        A = self.T[:, :, axes]
        n = np.cross(self.T[:, 1] - self.T[:, 0], self.T[:, 2] - self.T[:, 0])
        n /= np.maximum(1e-12, np.linalg.norm(n, axis=1, keepdims=True))
        segs = np.concatenate([np.stack([l, np.roll(l, -1, 0)], 1) for l in loops])
        lo, hi, slo, shi = segs.min((0, 1)), segs.max((0, 1)), segs.min(1), segs.max(1)
        pick = (n @ face > 0.1) & (A.min(1) <= hi).all(1) & (A.max(1) >= lo).all(1)
        if on:
            pick &= np.isin(self.Z.astype(str), on)
        if where:
            pick &= where(self.T.mean(1))
        gone, T, Z = [], [], []
        for i in np.nonzero(pick)[0]:
            a = A[i]
            S = segs[((slo <= a.max(0)) & (shi >= a.min(0))).all(1)]
            M = np.array([a[1] - a[0], a[2] - a[0]]).T
            if abs(np.linalg.det(M)) < 1e-12:
                continue
            I = np.linalg.inv(M)
            if len(S):  # leave out what passes by the triangle
                q = (S - a[0]) @ I.T
                w = np.concatenate([q, 1 - q.sum(2, keepdims=True)], 2)
                S = S[~(w < 0).all(1).any(1)]
            if not len(S):
                if within(segs, a.mean(0)):
                    self.Z[i] = zone
                continue
            m = len(S)
            v, _, f, *_ = delaunay_2d_cdt([Vector(p) for p in np.concatenate([a, S.reshape(-1, 2)])], [(0, 1), (1, 2), (2, 0)] + [(3 + 2 * k, 4 + 2 * k) for k in range(m)], [], 0, 1e-7)
            v = np.array([tuple(p) for p in v])
            q = (v - a[0]) @ I.T
            w = np.stack([1 - q.sum(1), q[:, 0], q[:, 1]], 1)
            got = []
            for t in f:
                t = list(t)
                if w[t].mean(0).min() < -1e-7:
                    continue
                p = np.clip(w[t], 0, 1) @ self.T[i]
                g = np.cross(p[1] - p[0], p[2] - p[0])
                if np.linalg.norm(g) < 2e-9:
                    continue
                got.append((p if g @ n[i] > 0 else p[::-1], zone if within(segs, v[t].mean(0)) else self.Z[i]))
            if len({z for _, z in got}) > 1:
                gone.append(i)
                T += [p for p, _ in got]
                Z += [z for _, z in got]
            elif got:
                self.Z[i] = got[0][1]
        self._swap(gone, T, Z)

    def clip(self, zone, g, on=None):
        """Where g is negative becomes `zone`."""
        neg = g(self.T.reshape(-1, 3)).reshape(-1, 3) < 0
        ok = np.isin(self.Z.astype(str), on) if on else np.ones(len(self.T), bool)
        mixed = np.nonzero(neg.any(1) & ~neg.all(1) & ok)[0]
        self.Z[neg.all(1) & ok] = zone
        s = neg[mixed]
        if not len(s):
            return
        k = np.where((s.sum(1) == 1)[:, None], s, ~s).argmax(1)  # the corner that is alone on its side
        i = np.arange(len(mixed))
        t = self.T[mixed]
        a, b, c = t[i, k], t[i, (k + 1) % 3], t[i, (k + 2) % 3]

        def root(p, q):
            p, q, sign = p.copy(), q.copy(), g(p) < 0
            for _ in range(24):
                m = (p + q) / 2
                same = (g(m) < 0) == sign
                p[same], q[~same] = m[same], m[~same]
            return (p + q) / 2

        p, q = root(a, b), root(a, c)
        old = self.Z[mixed]
        odd = np.where(s[i, k], zone, old)
        rest = np.where(s[i, k], old, zone)
        self._swap(mixed, np.concatenate([np.stack([a, p, q], 1), np.stack([p, b, c], 1), np.stack([p, c, q], 1)]), list(odd) + list(rest) + list(rest))

    def sink(self, zone, stages, floor=None, edge=None):
        """
        Press a zone into the body. stages: (where points go, zone of the wall on the way), one after another;
        floor: what the pressed piece becomes, nothing if it is a hole; edge: only here does it get walls.
        Returns the new pieces.
        """
        pick = self.Z == zone
        T = self.T[pick]
        self.T, self.Z = self.T[~pick], self.Z[~pick]
        P = T.reshape(-1, 3)
        tree = kdtree.KDTree(len(P))
        for i, p in enumerate(P):
            tree.insert(p, i)
        tree.balance()
        ids = np.array([min(j for _, j, _ in tree.find_range(p, 3e-5)) for p in P]).reshape(-1, 3)
        E = [(a, b) for a, b in rim([t for t in ids if len(set(t)) == 3]).items() if edge is None or edge(P[[a, b]].mean(0))]
        A, B, out = P[[a for a, _ in E]], P[[b for _, b in E]], []
        for move, wall in stages:
            A2, B2 = move(A), move(B)
            v = np.concatenate([A, B, B2, A2])
            m = len(A)
            out.append(welded(wall, v, [[k, m + k, 2 * m + k, 3 * m + k] for k in range(m)], wall))
            A, B, P = A2, B2, move(P)
        if floor:
            out.append(welded(floor, P, np.arange(len(P)).reshape(-1, 3).tolist(), floor))
        return out

    def drop(self, P, d, off=0.0):
        """Points moved along d until they meet the uncut surface, then `off` metres out of it; and which of them do."""
        d, out, ok = np.asarray(d, float) / np.linalg.norm(d), np.array(P, float), np.ones(len(P), bool)
        for i, p in enumerate(P):
            h = self.tree.ray_cast(Vector(p), Vector(d))[0]
            ok[i] = h is not None
            if ok[i]:
                out[i] = h
        out[ok] = settle(self.f, out[ok], 2)
        return out + outward(self.f, out) * off, ok

    def pieces(self, smooth=3e-3):
        """zone -> corners, triangles, normals."""
        out = {}
        for z in sorted(set(self.Z)):
            P = self.T[self.Z == z].reshape(-1, 3)
            _, first, back = np.unique(np.round(P * 2e4).astype(np.int64), axis=0, return_index=True, return_inverse=True)
            K = back.reshape(-1, 3)
            V = P[first]
            out[z] = (V, K[(K[:, 0] != K[:, 1]) & (K[:, 1] != K[:, 2]) & (K[:, 2] != K[:, 0])], outward(self.f, V, smooth))
        return out


def welded(name, v, f, zone, near=3e-5, **k):
    """A part whose corners at the same place are one corner."""
    tree = kdtree.KDTree(len(v))
    for i, p in enumerate(v):
        tree.insert(p, i)
    tree.balance()
    to = [min(j for _, j, _ in tree.find_range(p, near)) for p in v]
    used = sorted(set(to))
    at = {i: n for n, i in enumerate(used)}
    F = []
    for q in f:
        q = [at[to[c]] for c in q]
        q = [c for n, c in enumerate(q) if c != q[n - 1]]
        if len(set(q)) > 2:
            F.append(q)
    return Part(name, v[used], F, zone, **k)


def split(p):
    """Corners, triangles and normals of a part; corners are doubled where the surface has an edge."""
    from lib import mesh_of
    me = mesh_of(p)
    me.calc_loop_triangles()
    nl, nt = len(me.loops), len(me.loop_triangles)
    lv, ln, tl = np.zeros(nl, np.int32), np.zeros(nl * 3), np.zeros(nt * 3, np.int32)
    me.loops.foreach_get("vertex_index", lv)
    me.corner_normals.foreach_get("vector", ln)
    me.loop_triangles.foreach_get("loops", tl)
    ln = ln.reshape(-1, 3)
    n = np.stack([ln[:, 0], ln[:, 2], -ln[:, 1]], 1)
    key = np.concatenate([lv[:, None], np.round(n * 60).astype(np.int32)], 1)
    _, first, back = np.unique(key, axis=0, return_index=True, return_inverse=True)
    bpy.data.meshes.remove(me)
    v, k = p.v[lv[first]], back.reshape(-1)[tl].reshape(-1, 3)
    big = np.linalg.norm(np.cross(v[k[:, 1]] - v[k[:, 0]], v[k[:, 2]] - v[k[:, 0]]), axis=1) > 1e-10
    return v, k[big], n[first]
