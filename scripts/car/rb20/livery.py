"""
Paint, numbers and sponsor marks: outlines from livery.json laid onto the finished bodywork.

livery.json holds one entry per colour area:
    name, paint (material), group ("paint": the team's colours and numbers, "marks": sponsor names), lift (mm above the body), side (1 left, -1 right, 0 across the middle),
    on (objects it lies on; a star at the end stands for any ending), space and rings (outlines in mm in that space, even-odd rule)
Spaces: parameters (a, b) of a point on the car
    wrap   a = x, b = arc around the body's own axis: angle from the top times 150 mm
    side   a = x, b = z, seen from the side
    top    a = x, b = y, seen from above
    front  a = y, b = z, seen from the front;  rear: the same from behind
    under  a = x, b = y, seen from below
    plane  a, b along two directions from a point, all given in "frame": [origin, a, b, looking direction]
    view   as seen from a point, the way a photograph shows it: a to the right, b down, measured at a distance in front of that point;
           "frame": [point, right, down, ahead, distance]
"screws" are lists of fasteners seen from such a point.
Every area becomes a thin mesh of its own in the collection "Decals" that follows the body and takes over its normals, so it
reflects like the paint beneath and stays sharp at any distance.
"""
import json
import os

from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt
from mathutils.interpolate import poly_3d_calc

from kit import *

HERE = os.path.dirname(os.path.abspath(__file__))
R0 = 0.150
# the axis inside the body around which "wrap" is measured: x, z
AXIS = A((-1.90, 0.60), (-1.76, 0.60), (-1.55, 0.665), (-1.35, 0.705), (-0.95, 0.775), (-0.50, 0.80), (0.0, 0.80), (0.25, 0.46), (0.50, 0.46), (0.90, 0.48), (1.20, 0.48), (1.50, 0.47),
         (1.80, 0.41), (2.02, 0.385), (2.32, 0.35), (2.62, 0.295), (2.82, 0.245), (2.97, 0.195), (3.135, 0.165), (3.40, 0.165))


class Body:
    """the outer surface of some objects, both halves, for ray casts"""

    kept = {}

    def __init__(self, names):
        V, F, N, own, n = [], [], [], [], 0
        for o in bpy.data.objects:
            if o.type != "MESH" or not any(o.name == k or (k.endswith("*") and o.name.startswith(k[:-1])) for k in names):
                continue
            me = o.data
            v = np.empty(len(me.vertices) * 3, np.float32)
            me.vertices.foreach_get("co", v)
            v = v.reshape(-1, 3).astype(float) @ np.array(o.matrix_world.to_3x3()).T + np.array(o.matrix_world.translation)
            c = np.empty(len(me.loops) * 3, np.float32)
            me.corner_normals.foreach_get("vector", c)
            c = c.reshape(-1, 3).astype(float)
            f = [tuple(p.vertices) for p in me.polygons]
            s = [p.loop_start for p in me.polygons]
            for sign in (1, -1) if any(m.type == "MIRROR" for m in o.modifiers) else (1,):
                m = A(1, sign, 1)
                V.append(v * m)
                if sign > 0:
                    F += [tuple(i + n for i in q) for q in f]
                    N += [c[a:a + len(q)] for q, a in zip(f, s)]
                else:
                    F += [tuple(i + n for i in q[::-1]) for q in f]
                    N += [(c[a:a + len(q)] * m)[::-1] for q, a in zip(f, s)]
                own += [len(own) and own[-1] + 1] * len(f)
                n += len(v)
        assert V, names
        self.own = own
        self.V, self.F, self.N = np.concatenate(V), F, N
        self.tree = BVHTree.FromPolygons(self.V.tolist(), F)

    @classmethod
    def of(cls, names):
        k = tuple(names)
        if k not in cls.kept:
            cls.kept[k] = cls(names)
        return cls.kept[k]

    def cast(self, o, d, far=30.0):
        p, _, i, _ = self.tree.ray_cast(Vector(o), Vector(d), far)
        if p is None:
            return None
        w = np.array(poly_3d_calc([Vector(self.V[k]) for k in self.F[i]], p))
        n = w @ self.N[i]
        q = np.linalg.norm(n)
        return np.array(p), (n / q if q > 1e-9 else -A(*d)), self.own[i]


def ray(space, a, b, side=1, frame=None):
    """start and direction of the look at the point (a, b), metres"""
    if space == "wrap":
        t = b / R0
        d = A(0, math.sin(t), math.cos(t))
        return A(a, 0, np.interp(a, AXIS[:, 0], AXIS[:, 1])) + d * 0.8, -d
    if space == "side":
        return A(a, 3.0 * side, b), A(0, -side, 0)
    if space == "top":
        return A(a, b, 3.0), A(0, 0, -1)
    if space == "under":
        return A(a, b, -1.0), A(0, 0, 1)
    if space == "front":
        return A(6.0, a, b), A(-1, 0, 0)
    if space == "rear":
        return A(-6.0, a, b), A(1, 0, 0)
    if space == "view":
        o, u, v, d = (A(*q) for q in frame[:4])
        d = d * frame[4] + u * a + v * b
        m = A(1, side, 1)
        return o * m, d / np.linalg.norm(d) * m
    o, u, v, d = (A(*q) for q in frame)
    return o + u * a + v * b, d


def inside(P, rings):
    """even-odd test of many points against closed outlines"""
    r = np.zeros(len(P), bool)
    for q in rings:
        a, b = q, np.roll(q, -1, 0)
        for k in range(0, len(q), 512):
            u, v = a[k:k + 512], b[k:k + 512]
            y = P[:, 1:2]
            m = (u[:, 1] > y) != (v[:, 1] > y)
            with np.errstate(divide="ignore", invalid="ignore"):
                x = u[:, 0] + (y - u[:, 1]) * (v[:, 0] - u[:, 0]) / (v[:, 1] - u[:, 1])
            r ^= ((m & (P[:, 0:1] < x)).sum(1) & 1).astype(bool)
    return r


def split(q, step):
    """outline with no edge longer than step"""
    out = []
    for a, b in zip(q, np.roll(q, -1, 0)):
        n = max(1, int(math.ceil(np.linalg.norm(b - a) / step)))
        out.append(a + (b - a) * (np.arange(n) / n)[:, None])
    return np.concatenate(out)


def fill(rings, step):
    """triangles filling the outlines: points, faces"""
    R = [split(q, step) for q in rings]
    P = np.concatenate(R)
    E, n = [], 0
    for q in R:
        k = np.arange(len(q)) + n
        E += list(zip(k.tolist(), np.roll(k, -1).tolist()))
        n += len(q)
    lo, hi = P.min(0), P.max(0)
    h = step * 0.866
    j = np.arange(1, int((hi[1] - lo[1]) / h) + 1)
    i = np.arange(1, int((hi[0] - lo[0]) / step) + 2)
    G = np.stack(np.meshgrid(lo[0] + i * step, lo[1] + j * h, indexing="ij"), -1)
    G[:, ::2, 0] -= step / 2
    G = G.reshape(-1, 2)
    if len(G):
        G = G[inside(G, rings)]
    if len(G):  # not too close to the outline
        from mathutils.kdtree import KDTree
        t = KDTree(len(P))
        for k, p in enumerate(P):
            t.insert((p[0], p[1], 0), k)
        t.balance()
        G = G[[t.find((p[0], p[1], 0))[2] > step * 0.45 for p in G]]
    Q = np.concatenate([P, G])
    v, _, f, _, _, _ = delaunay_2d_cdt([Vector(p) for p in Q.tolist()], E, [], 0, 1e-7)
    v = np.array([(p.x, p.y) for p in v])
    f = np.array([t for t in f if len(t) == 3], int)
    return v, f[inside(v[f].mean(1), rings)]


def lay(name, rings, space, on, paint, side=1, lift=0.25, frame=None, mirror=False, step=0.006, far=None, collection="Decals"):
    """one area of colour on the car; rings in metres. Where the body ends or steps, the area ends in a clean line."""
    s = Body.of(on)
    uv, F = fill([np.asarray(q, float) for q in rings], step)

    def look(a, b):
        mid = mirror and abs(b) < 1e-5  # on the ridge: look just beside the joint of the two halves
        o, d = ray(space, a, 2e-4 if mid else b, side, frame)
        h = s.cast(o, d, far or 200.0)
        if h is None:
            return None
        p, n, k = h
        if mid:
            p, n = p * A(1, 0, 1), n * A(1, 0, 1)
            n = n / np.linalg.norm(n)
        return p, (n if n @ d < 0 else -n), k

    def same(h, g, w):
        """two looks w apart in the outline meet the same unbroken surface"""
        return h is not None and g is not None and h[2] == g[2] and np.linalg.norm(h[0] - g[0]) < 6 * w + 1e-4

    H = [look(a, b) for a, b in uv]
    # finer triangles where the body curves away from them by more than 0.05 mm
    uv, F = list(uv), F.tolist()
    for _ in range(3):
        mid, new = {}, []
        for t in F:
            for k in range(3):
                i, j = sorted((t[k], t[k - 2]))
                if (i, j) in mid:
                    continue
                mid[i, j] = None
                w = np.linalg.norm(uv[i] - uv[j])
                if w > 0.0008 and same(H[i], H[j], w):
                    # how far an arc with these normals at its ends rises above its chord
                    if np.linalg.norm(H[i][1] - H[j][1]) * np.linalg.norm(H[i][0] - H[j][0]) / 8 > 5e-5:
                        m = (uv[i] + uv[j]) / 2
                        mid[i, j] = len(uv)
                        uv.append(m), H.append(look(*m))
        if not any(v is not None for v in mid.values()):
            break
        for t in F:
            q = []
            for k in range(3):
                q.append(t[k])
                m = mid[tuple(sorted((t[k], t[k - 2])))]
                if m is not None:
                    q.append(m)
            if len(q) == 3:
                new.append(t)
            elif len(q) == 6:
                new += [[q[0], q[1], q[5]], [q[1], q[2], q[3]], [q[3], q[4], q[5]], [q[1], q[3], q[5]]]
            else:  # start at a divided edge
                n = next(k for k in range(len(q)) if q[k] not in t)
                q = q[n:] + q[:n]
                new += [[q[0], q[k], q[k + 1]] for k in range(1, len(q) - 1)]
        F = new
    UV, out = list(uv), []
    kept = {}

    def edge(i, j):
        """the last point of the surface under i on the way to j"""
        if (i, j) not in kept:
            lo, hi, h = uv[i], uv[j], H[i]
            for _ in range(7):
                m = (lo + hi) / 2
                g = look(*m)
                if same(h, g, np.linalg.norm(m - lo)):
                    lo, h = m, g
                else:
                    hi = m
            kept[i, j] = len(H)
            H.append(h), UV.append(lo)
        return kept[i, j]

    for t in F:
        c = [same(H[t[k]], H[t[k - 2]], np.linalg.norm(uv[t[k]] - uv[t[k - 2]])) for k in range(3)]  # corner k to corner k + 1
        if all(c):
            out.append(t)
            continue
        if sum(c) == 2:
            c = [False] * 3 if H[t[0]] is None else c
        done = set()
        for k in range(3):
            if H[t[k]] is None or k in done:
                continue
            i, j, m = t[k], t[k - 2], t[k - 1]
            if c[k]:  # this corner and the next hang together, the third does not
                done |= {k, (k + 1) % 3}
                q = [i, j, edge(j, m), edge(i, m)]
                out += [q[:3], [q[0], q[2], q[3]]]
            elif c[k - 1]:
                continue
            else:
                out.append([i, edge(i, j), edge(i, m)])
    if not out:
        print("livery: nothing hit by", name)
        return None
    F, uv = np.array(out, int), np.array(UV)
    use = np.unique(F)
    P, N = np.zeros((len(H), 3)), np.zeros((len(H), 3))
    for i in use:
        P[i], N[i] = H[i][:2]
    n = np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]])
    F, n = F[np.linalg.norm(n, axis=1) > 1e-11], n[np.linalg.norm(n, axis=1) > 1e-11]
    P += N * lift / 1000
    # front side outwards
    w = np.sum(n * N[F].sum(1), 1) < 0
    F[w] = F[w][:, ::-1]
    use = np.unique(F)
    to = np.full(len(P), -1)
    to[use] = np.arange(len(use))
    me = mesh(name, P[use], to[F], uv[use], 180)
    me.normals_split_custom_set_from_vertices(N[use].tolist())
    return put(name, me, collection, paint, mirror)


def build(path=None, groups=("paint", "marks")):
    Body.kept.clear()
    bpy.context.view_layer.update()
    d = json.load(open(path or os.path.join(HERE, "livery.json"), encoding="utf-8"))
    for e in d["areas"]:
        if e.get("group", "paint") not in groups:
            continue
        lay(e["name"], [A(*q) / 1000 for q in e["rings"]], e["space"], e["on"], e["paint"], e.get("side", 1), e.get("lift", 0.25), e.get("frame"), e.get("mirror", False), e.get("step", 6) / 1000)
    for e in d.get("screws", []):
        s, P, N = Body.of(e["on"]), [], []
        for a, b in e["at"]:
            o, n = ray("view", a / 1000, b / 1000, e["side"], e["frame"])
            h = s.cast(o, n, 200.0)
            if h:
                m = A(1, e["side"], 1) if e["mirror"] else A(1, 1, 1)
                P.append(h[0] * m), N.append(h[1] * m * (1 if h[1] @ n < 0 else -1))
        screws(e["name"], P, N, "Bodywork", e["r"] / 1000, mirror=e["mirror"])
    for name, paint in d["materials"].items():
        for o in bpy.data.objects:
            if o.type == "MESH" and (o.name == name or (name.endswith("*") and o.name.startswith(name[:-1]))):
                o.data.materials.clear()
                o.data.materials.append(mat(paint))
