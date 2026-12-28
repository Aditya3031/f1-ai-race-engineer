"""Halo: titanium hoop in its carbon fairing, centre pillar, rear mounts, all as one smooth surface."""
from kit import *

# measured on four photographs at once (Austria 2024 from the left and from the front, Spa 2024 from the right and above); lengths and heights
# below are real ones, the drawing's are worked out from them because the rear end is joined to the body before fit.py runs
# middle line of the hoop from the shoulder to the front: x, y, z, half width, half height
HOOP = [
    (-0.0680, 0.3165, 0.7020, 0.0270, 0.0230), (0.0400, 0.3200, 0.7480, 0.0275, 0.0270), (0.1610, 0.3250, 0.7820, 0.0272, 0.0285), (0.2660, 0.3100, 0.8000, 0.0272, 0.0270), (0.3570, 0.2835, 0.8170, 0.0280, 0.0255), (0.4330, 0.2420, 0.8345, 0.0298, 0.0252),
    (0.4990, 0.1835, 0.8495, 0.0312, 0.0280), (0.5520, 0.1190, 0.8585, 0.0318, 0.0335), (0.5870, 0.0600, 0.8615, 0.0315, 0.0355), (0.5985, 0.0000, 0.8625, 0.0310, 0.0360),
]
# edges of the pillar: height, rear edge x, front edge x, half thickness, roundness of its ends
PILLAR = [(0.615, 0.795, 0.990, 0.0400, 0.42), (0.640, 0.790, 0.975, 0.0290, 0.42), (0.660, 0.786, 0.964, 0.0200, 0.42), (0.674, 0.781, 0.9545, 0.0155, 0.42), (0.695, 0.777, 0.9425, 0.0138, 0.42), (0.727, 0.7765, 0.9180, 0.0132, 0.42), (0.745, 0.7630, 0.8990, 0.0132, 0.42), (0.764, 0.7370, 0.8780, 0.0136, 0.45),
          (0.782, 0.7060, 0.8560, 0.0150, 0.50), (0.800, 0.6700, 0.8320, 0.0180, 0.55), (0.816, 0.6350, 0.8110, 0.0220, 0.62), (0.832, 0.6050, 0.7890, 0.0265, 0.70), (0.849, 0.5760, 0.7620, 0.0300, 0.78), (0.867, 0.5500, 0.7300, 0.0310, 0.85), (0.880, 0.5370, 0.7010, 0.0290, 0.90),
          (0.8895, 0.5340, 0.6750, 0.0240, 0.90), (0.8955, 0.5420, 0.6480, 0.0150, 0.90), (0.8980, 0.5700, 0.6250, 0.0060, 0.90)]


def drawn(P):
    """real place -> place in the drawing"""
    import fit
    x = np.linspace(-2.6, 3.2, 4000)
    P = np.asarray(P, float).copy()
    r = P[..., 0].copy()
    P[..., 0] = np.interp(r, fit.x_real(x), x)
    P[..., 2] -= fit.droop(r)
    return P


def hoop(nu=240, nv=88):
    q = np.array(HOOP)
    t = np.linspace(0, 1, 34)
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q[:, :3], axis=0), axis=1))])
    m = np.concatenate([q, q[-2:-5:-1] * A(1, -1, 1, 1, 1)])  # over the middle, so that it is crossed level
    k = np.concatenate([s, 2 * s[-1] - s[-2:-5:-1]]) / s[-1]
    f = tab([(a, *b) for a, b in zip(k, m)])
    t = np.concatenate([t, [2 - t[-2]]])
    v = f(t)
    C_ = v[:, :3]
    T = f(t + 1e-3)[:, :3] - f(t - 1e-3)[:, :3]
    T /= np.linalg.norm(T, axis=1, keepdims=True)
    side = np.cross(T, (0, 0, 1.0))
    side /= np.linalg.norm(side, axis=1, keepdims=True)
    up = np.cross(side, T)
    g = np.linspace(0, 2 * PI, 16, endpoint=False)
    a, b = np.sign(np.cos(g)) * np.abs(np.cos(g)) ** 0.86, np.sign(np.sin(g)) * np.abs(np.sin(g)) ** 0.86
    rows = C_[:, None] + side[:, None] * (a[None, :, None] * v[:, None, 3:4]) + up[:, None] * (b[None, :, None] * v[:, None, 4:5])
    P = drawn(ring_skin(rows, nu, nv, (2e-6, 2e-6)))
    N = ring_normals(P)
    if np.sum(N * (P - P.mean(1, keepdims=True))) < 0:
        N = -N
    return P, N


def pillar(nu=170, nv=90):
    t = tab(PILLAR)
    z = np.concatenate([np.linspace(PILLAR[0][0], 0.880, nu - 30)[:-1], 0.880 + 0.018 * np.sin(np.linspace(0, PI / 2, 31))])
    q = t(z)
    g = np.linspace(0, PI, nv)  # front, side, rear: only the left half
    c, s = np.cos(g), np.sin(g)
    P = np.zeros((len(z), nv, 3))
    for i in range(len(z)):
        a, b, h, e = q[i]
        P[i] = np.column_stack([(a + b) / 2 + c * (b - a) / 2, np.maximum(0, s) ** e * h, np.full(nv, z[i])])
    # the top closes in a shallow crown
    e, m = P[-1], P[-1] * A(1, 0, 1)
    m[:, 0] = e[:, 0].mean()
    P = np.concatenate([P, [m + (e - m) * s + A(0, 0, 0.0007 * (1 - s * s)) for s in (0.85, 0.7, 0.55, 0.4, 0.27, 0.15, 0.06, 0.004)]])
    P = drawn(P)
    N = normals(P)
    if N[:, nv // 2, 1].mean() < 0:
        N = -N
    N[:, 0, 1] = N[:, -1, 1] = 0
    N /= np.maximum(1e-9, np.linalg.norm(N, axis=2, keepdims=True))
    return P, N


def halves():
    H, HN = hoop()
    Q, QN = pillar()
    both = lambda P, N: (np.concatenate([P.reshape(-1, 3), P.reshape(-1, 3) * A(1, -1, 1)]), np.concatenate([N.reshape(-1, 3), N.reshape(-1, 3) * A(1, -1, 1)]))
    fh, fq = Field(*both(H, HN)), Field(*both(Q, QN))
    return (H, HN, fh), (Q, QN, fq)


def build():
    (H, HN, fh), (Q, QN, fq) = halves()
    k = 0.055
    # the fairing's rear end belongs to the body: see body.py
    P, N = melt(H, HN, fh, fq, k)
    o = 1 if np.sum(normals(P) * N) > 0 else -1
    p = Panel(P, o, N * o)
    p.cut(lambda V: V[:, 1] + 1e-5, rim=False)
    p.edge.clear()
    p.cut(lambda V: fq(V)[0] - fh(V)[0])
    p.edge.clear()
    p.cut(lambda V: V[:, 0] - 0.2562).rim(0.0010, 0.008)
    p.put("Halo hoop", "Halo", "Paint")
    P, N = melt(Q, QN, fq, fh, k)
    o = 1 if np.sum(normals(P) * N) > 0 else -1
    p = Panel(P, o, N * o)
    p.cut(lambda V: fh(V)[0] - fq(V)[0])
    p.edge.clear()
    p.put("Halo pillar", "Halo", "Paint")
