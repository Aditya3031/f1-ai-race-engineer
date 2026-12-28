"""Halo: titanium hoop in its carbon fairing, centre pillar, rear mounts, all as one smooth surface."""
from kit import *

# plan view of the hoop: inner edge x,y and outer edge x,y; then heights (cm): inner edge, top at 10/50/90 % of the width, outer edge, underside at 88/60/25 %
HOOP = [
    (-0.020, 0.2900, -0.020, 0.3440, 70.0, 72.2, 73.6, 72.8, 70.6, 69.0, 68.2, 68.8),
    (0.090, 0.2890, 0.090, 0.3440, 75.2, 77.5, 78.9, 78.0, 75.7, 74.1, 73.3, 73.9),
    (0.185, 0.2880, 0.185, 0.3440, 78.7, 81.0, 82.2, 81.2, 79.0, 77.4, 76.6, 77.4),
    (0.255, 0.2865, 0.255, 0.3445, 80.2, 82.2, 83.1, 82.1, 79.9, 78.5, 77.7, 78.6),
    (0.330, 0.2800, 0.332, 0.3447, 81.6, 83.4, 83.8, 82.8, 80.7, 79.2, 78.5, 79.8),
    (0.410, 0.2680, 0.420, 0.3425, 83.0, 84.6, 84.8, 83.8, 81.8, 80.3, 79.5, 80.9),
    (0.490, 0.2500, 0.515, 0.3320, 84.0, 85.7, 86.0, 85.1, 83.2, 81.7, 80.8, 82.0),
    (0.560, 0.2210, 0.600, 0.3000, 84.6, 86.8, 87.4, 86.7, 84.9, 83.2, 82.3, 83.0),
    (0.620, 0.1850, 0.675, 0.2500, 85.3, 87.9, 88.7, 88.1, 86.5, 84.8, 83.8, 84.1),
    (0.660, 0.1420, 0.727, 0.1925, 86.0, 88.8, 89.7, 89.2, 87.6, 85.9, 84.9, 85.0),
    (0.685, 0.0940, 0.762, 0.1330, 86.6, 89.4, 90.5, 90.0, 88.0, 86.1, 85.1, 85.4),
    (0.697, 0.0450, 0.779, 0.0670, 86.9, 89.6, 91.0, 90.6, 87.9, 85.7, 84.7, 85.6),
    (0.6985, 0.0000, 0.785, 0.0000, 87.0, 89.7, 91.2, 90.9, 87.7, 85.4, 84.4, 85.7),
]
ACROSS = [0.0, 0.10, 0.50, 0.90, 1.0, 0.88, 0.60, 0.25]

# pillar: height, rear edge x, front edge x, half thickness (cm)
PILLAR = [(66.0, 86.0, 108.0, 2.10), (67.4, 86.6, 106.9, 1.75), (68.2, 87.6, 106.0, 1.30), (69.0, 89.0, 105.2, 1.05), (70.2, 90.2, 104.4, 0.92), (72.0, 90.8, 103.1, 0.88), (75.0, 90.7, 100.9, 0.88), (77.5, 89.7, 98.9, 0.90),
          (79.5, 87.4, 97.0, 0.95), (81.5, 84.6, 95.2, 1.05), (84.0, 81.0, 92.6, 1.20), (87.0, 77.5, 88.3, 1.30), (88.3, 76.5, 84.8, 1.20), (89.2, 76.0, 81.6, 1.05), (89.8, 75.6, 78.6, 0.80), (90.1, 75.4, 76.2, 0.40)]


def hoop(nu=220, nv=88):
    rows = []
    for h in HOOP:
        a, b = A(*h[:2]), A(*h[2:4])
        rows.append([(*(a + (b - a) * e), z / 100) for e, z in zip(ACROSS, h[4:])])
    # beyond the middle, so that the surface crosses it level
    r = np.array(rows)
    m = r[-2] * A(1, -1, 1)
    P = ring_skin(np.concatenate([r, m[None]]), nu, nv, (2e-6, 2e-6))
    N = ring_normals(P)
    if np.sum(N * (P - P.mean(1, keepdims=True))) < 0:
        N = -N
    return P, N


def pillar(nu=150, nv=80):
    t = tab([(z, a, b, c) for z, a, b, c in PILLAR])
    z = np.linspace(66.0, 90.1, nu)
    q = t(z) / 100
    g = np.linspace(0, PI, nv)  # front, side, rear: only the left half
    c, s = np.cos(g), np.sin(g)
    P = np.zeros((nu, nv, 3))
    for i in range(nu):
        a, b, h = q[i]
        # an ellipse-ended blade: the front rounder than the rear
        l = (b - a) / 2
        x = np.sign(c) * (1 - (1 - np.abs(c)) ** 1.0)
        y = np.maximum(0, s) ** 0.42
        P[i] = np.column_stack([(a + b) / 2 + x * l, y * h, np.full(nv, z[i] / 100)])
    N = normals(P)
    if N[:, nv // 2, 1].mean() < 0:
        N = -N
    N[:, 0, 1] = N[:, -1, 1] = 0
    N /= np.linalg.norm(N, axis=2, keepdims=True)
    return P, N


def halves():
    H, HN = hoop()
    Q, QN = pillar()
    both = lambda P, N: (np.concatenate([P.reshape(-1, 3), P.reshape(-1, 3) * A(1, -1, 1)]), np.concatenate([N.reshape(-1, 3), N.reshape(-1, 3) * A(1, -1, 1)]))
    fh, fq = Field(*both(H, HN)), Field(*both(Q, QN))
    return (H, HN, fh), (Q, QN, fq)


def build():
    (H, HN, fh), (Q, QN, fq) = halves()
    k = 0.045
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
