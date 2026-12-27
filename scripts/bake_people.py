"""Bake the crowd: small human figures, modelled from simple solids and drawn once.

Writes two sheets to frontend/public/replay/people:
  people_c.webp  R shirt, G skin, B dark (hair, trousers, shoes), each already shaded in its folds; A outline
  people_n.webp  which way every point faces, so the game's own light falls on them

Top half: 16 seated figures (0.5 x 1.25 m each). Bottom half: 16 standing ones (0.8 x 2 m).

    python scripts/bake_people.py
"""
from multiprocessing import Pool
from pathlib import Path

import numpy as np
from PIL import Image

CELL, TALL = 128, 320
OUT = Path(__file__).parents[1] / "frontend/public/replay/people"
SHIRT, SKIN, DARK = 0, 1, 2


def v(*a):
    return np.array(a, dtype=np.float32)


def joint(a, b, l1, l2, hint):
    """Elbow or knee between two ends, bent towards `hint`."""
    d = b - a
    n = np.linalg.norm(d)
    if n > (l1 + l2) * 0.999:
        b = a + d / n * (l1 + l2) * 0.999
        d = b - a
        n = np.linalg.norm(d)
    x = (l1 * l1 - l2 * l2 + n * n) / (2 * n)
    h = np.sqrt(max(l1 * l1 - x * x, 0))
    u = d / n
    p = hint - u * np.dot(hint, u)
    return a + u * x + p / (np.linalg.norm(p) + 1e-6) * h, b


class Body:
    def __init__(self):
        self.parts = []  # kind, a, b, ra, rb, squash, region, shade, group

    def limb(self, a, b, ra, rb, region, shade=1.0, group=0, squash=1.0):
        self.parts.append((np.asarray(a, np.float32), np.asarray(b, np.float32), ra, rb, squash, region, shade, group))

    def ball(self, c, r, region, shade=1.0, group=0, squash=1.0):
        self.limb(c, c + v(0, 1e-3, 0), r, r, region, shade, group, squash)

    def dist(self, p):
        """Distance to the body, and which part is nearest."""
        best = np.full(len(p), 9.0, np.float32)
        who = np.zeros(len(p), np.int16)
        groups = {}
        for i, (a, b, ra, rb, sq, _, _, g) in enumerate(self.parts):
            q = p - a
            ab = b - a
            if sq != 1.0:  # flattened front to back
                q = q * v(1, 1, 1 / sq)
                ab = ab * v(1, 1, 1 / sq)
            t = np.clip((q @ ab) / (ab @ ab), 0, 1)
            d = np.linalg.norm(q - t[:, None] * ab, axis=1) - (ra + (rb - ra) * t)
            if sq < 1:
                d = d * (sq * 0.5 + 0.5)
            near = d < best
            best = np.where(near, d, best)
            who[near] = i
            k = 0.035
            if g in groups:
                e = np.clip(0.5 + 0.5 * (groups[g] - d) / k, 0, 1)
                groups[g] = groups[g] * (1 - e) + d * e - k * e * (1 - e)
            else:
                groups[g] = d
        out = np.min(np.stack(list(groups.values())), axis=0)
        return out, who


def turn(p, yaw):
    c, s = np.cos(yaw), np.sin(yaw)
    return v(p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c)


def figure(seed, seated):
    r = np.random.default_rng(seed * 101 + (7 if seated else 3))
    B = Body()
    k = seed
    hipy = 0.5 if seated else 0.93
    lean = r.uniform(-0.04, 0.1) if seated else r.uniform(-0.03, 0.03)
    sway = r.uniform(-0.03, 0.03)
    girth = r.choice([0.92, 1.0, 1.0, 1.12, 1.25])
    hip = v(sway, hipy, 0)
    chest = hip + v(-sway * 0.7, 0.4, lean)
    neck = chest + v(0, 0.15, 0.005 + lean * 0.4)
    head = neck + v(r.uniform(-0.02, 0.02), 0.135, 0.02)
    sh = [chest + v(s * 0.165 * (0.9 + 0.1 * girth), 0.075, -0.005) for s in (-1, 1)]
    # trunk
    B.limb(hip + v(0, 0.02, 0), hip + v(0, 0.16, 0.01), 0.135 * girth, 0.135 * girth, SHIRT, 0.92, 0, 0.8)
    B.limb(hip + v(0, 0.16, 0.005), chest + v(0, 0.02, 0), 0.138 * girth, 0.158, SHIRT, 1.0, 0, 0.72)
    B.limb(sh[0] + v(0.035, -0.01, 0), sh[1] - v(0.035, 0.01, 0), 0.062, 0.062, SHIRT, 1.0, 0)
    B.limb(neck - v(0, 0.05, 0), head - v(0, 0.03, 0.01), 0.052, 0.05, SKIN, 0.85, 1)
    # head, ears, hair or cap
    B.limb(head + v(0, 0.025, 0), head - v(0, 0.045, -0.012), 0.089, 0.067, SKIN, 1.0, 1)
    B.ball(head + v(0, -0.002, 0.085), 0.017, SKIN, 0.95, 1)
    style = k % 5
    if style == 0 or style == 3:  # cap
        B.ball(head + v(0, 0.05, -0.006), 0.098, SHIRT, 0.95, 3)
        B.limb(head + v(-0.03, 0.05, 0.1), head + v(0.03, 0.05, 0.1), 0.014, 0.014, SHIRT, 0.7, 3)
        B.limb(head + v(-0.035, 0.045, 0.14), head + v(0.035, 0.045, 0.14), 0.01, 0.01, SHIRT, 0.65, 3)
    else:
        B.ball(head + v(0, 0.038, -0.022), 0.101, DARK, 0.9, 3)
        if style == 2:  # longer hair
            B.limb(head + v(0, 0.0, -0.05), neck + v(0, 0.0, -0.05), 0.092, 0.07, DARK, 0.75, 3, 0.7)
    if k % 4 == 1:  # sunglasses
        for s in (-1, 1):
            B.ball(head + v(s * 0.034, 0.014, 0.078), 0.02, DARK, 0.15, 4)
    # arms: where the hands are decides the pose
    up, fore = 0.285, 0.25
    rest = [v(-0.25, hipy - 0.07, 0.06), v(0.25, hipy - 0.07, 0.06)]
    hint = [v(-0.6, -0.2, -0.7), v(0.6, -0.2, -0.7)]
    hands = list(rest)
    prop = None
    if seated:
        lap = [v(-0.1, 0.6, 0.33), v(0.1, 0.6, 0.33)]
        pose = [lap, [v(-0.13, 1.35, 0.12), v(0.15, 1.34, 0.1)], lap, [v(-0.05, 0.86, 0.3), v(0.05, 0.86, 0.3)],
                [v(-0.05, 1.06, 0.3), v(0.05, 1.06, 0.3)], [lap[0], v(0.12, 0.86, 0.26)], lap, [v(-0.17, 1.36, 0.1), lap[1]]][k % 8]
        hands = list(pose)
        prop = {4: "phone", 5: "cup"}.get(k % 8)
        for s in (0, 1):
            if hands[s][1] > 1.2:
                hint[s] = v((-1, 1)[s] * 1.0, 0.1, 0.2)
    else:
        if k == 1:
            hands = [v(-0.17, 0.99, 0.06), v(0.17, 0.99, 0.06)]
            hint = [v(-1, 0, -0.3), v(1, 0, -0.3)]
        elif k == 2:
            hands = [v(-0.05, 1.5, 0.27), v(0.05, 1.5, 0.27)]
            prop = "phone"
        elif k == 3:
            hands = [v(0.11, 1.2, 0.2), v(-0.11, 1.24, 0.19)]
            hint = [v(-0.8, -0.6, 0.1), v(0.8, -0.6, 0.1)]
        elif k == 4:
            hands = [rest[0], v(0.37, 1.42, 0.3)]
            hint[1] = v(0.3, -1, 0)
        elif k == 5:
            hands = [v(-0.24, 1.78, 0.05), v(0.24, 1.8, 0.05)]
            hint = [v(-1, 0, 0.2), v(1, 0, 0.2)]
        elif k == 6:
            hands = [rest[0], v(0.075, 1.66, 0.17)]
            hint[1] = v(1, -0.1, 0.1)
        elif k in (7, 12):
            hands = [rest[0], v(0.13, 1.18, 0.27)]
            prop = "cup"
        elif k in (8, 13):
            hands = [v(-0.17, 0.86, 0.09), v(0.17, 0.86, 0.09)]
            hint = [v(-1, 0, -0.5), v(1, 0, -0.5)]
        elif k in (9, 14):
            hands = [v(-0.14, 1.13, 0.34), v(0.14, 1.13, 0.34)]
        elif k == 11:
            hands = [v(-0.03, 1.3, 0.27), v(0.05, 1.27, 0.28)]
    for s in (0, 1):
        elbow, hand = joint(sh[s], hands[s], up, fore, hint[s])
        B.limb(sh[s], sh[s] + (elbow - sh[s]) * 0.72, 0.058, 0.054, SHIRT, 0.93, 2 + s * 4)
        B.limb(sh[s] + (elbow - sh[s]) * 0.7, elbow, 0.043, 0.037, SKIN, 0.95, 5 + s * 4)
        B.limb(elbow, hand, 0.037, 0.026, SKIN, 0.98, 5 + s * 4)
        B.ball(hand + (hand - elbow) / fore * 0.05, 0.037, SKIN, 0.95, 5 + s * 4)
    if prop == "phone":
        c = (hands[0] + hands[1]) / 2 + v(0, 0.06, 0.03)
        B.limb(c - v(0.05, 0, 0), c + v(0.05, 0, 0), 0.032, 0.032, DARK, 0.2, 12, 0.35)
    if prop == "cup":
        c = hands[1] + v(0, 0.02, 0.05)
        B.limb(c, c + v(0, 0.09, 0), 0.03, 0.036, SHIRT, 1.0, 12)
    # legs: the last six wear shorts
    shorts = k >= 10
    if seated:
        for s, x in enumerate((-0.1, 0.1)):
            knee = v(x * (1.0 + 0.5 * r.random()), 0.53, 0.45)
            foot = v(knee[0], 0.05, 0.42)
            B.limb(hip + v(x * 0.8, -0.02, 0.05), knee, 0.085 * girth, 0.062, DARK, 0.9, 20 + s)
            B.limb(knee, foot, 0.056, 0.042, SKIN if shorts else DARK, 0.85, 20 + s if not shorts else 24 + s)
            B.limb(foot + v(0, -0.01, -0.02), foot + v(0, -0.02, 0.15), 0.042, 0.036, DARK, 0.35, 28 + s)
    else:
        stride = 0.26 if k in (10, 15) else 0.0
        for s, x in enumerate((-0.095, 0.095)):
            f = v(x * r.uniform(1.0, 1.7), 0.09, (1 if s else -1) * stride + r.uniform(-0.05, 0.08))
            hp = hip + v(x * 0.92, -0.03, 0)
            knee, foot = joint(hp, f, 0.435, 0.42, v(0.1 * np.sign(x), 0, 1))
            B.limb(hp, knee, 0.088 * min(girth, 1.1), 0.062 if not shorts else 0.075, DARK, 0.9, 20 + s)
            B.limb(knee, foot, 0.057 if not shorts else 0.05, 0.047 if not shorts else 0.036, SKIN if shorts else DARK, 0.85, 20 + s if not shorts else 24 + s)
            B.limb(foot - v(0, 0.045, 0.03), foot + v(np.sign(x) * 0.03, -0.055, 0.14), 0.04, 0.034, DARK if k % 3 else SHIRT, 0.4 if k % 3 else 0.9, 28 + s)
        B.limb(hip - v(0.05, 0.03, 0), hip + v(0.05, -0.03, 0), 0.115 * girth, 0.115 * girth, DARK, 0.9, 19, 0.85)
    if k in (6, 12):  # backpack straps and bag
        B.limb(chest + v(0, 0.02, -0.17), chest + v(0, -0.2, -0.17), 0.12, 0.13, DARK, 0.5, 13, 0.6)
    yaw = r.uniform(-0.75, 0.75) if not seated else r.uniform(-0.3, 0.3)
    if not seated and k in (4, 9, 13):
        yaw += np.pi * 0.86  # seen from behind
    B.parts = [(turn(a, yaw), turn(b, yaw), ra, rb, sq, c, sd, g) for a, b, ra, rb, sq, c, sd, g in B.parts]
    return B


def draw(job):
    seed, seated = job
    B = figure(seed, seated)
    w, h = (0.5, 1.25) if seated else (0.8, 2.0)
    base = 0.28 if seated else 0.0  # the row in front hides feet
    x = (np.arange(CELL) + 0.5) / CELL * w - w / 2
    y = h - (np.arange(TALL) + 0.5) / TALL * h + base
    X, Y = np.meshgrid(x, y)
    tilt = 0.2 if seated else 0.1  # looking slightly down
    d = v(0, -np.sin(tilt), -np.cos(tilt))
    u = v(0, np.cos(tilt), -np.sin(tilt))
    mid = 0.9
    o = np.stack([X.ravel(), np.zeros(X.size), np.zeros(X.size)], 1).astype(np.float32) + (Y.ravel()[:, None] - mid) * u + v(0, mid, 0) - d * 1.4
    t = np.zeros(len(o), np.float32)
    least = np.full(len(o), 9.0, np.float32)
    live = np.arange(len(o))
    for _ in range(46):
        q, _w = B.dist(o[live] + t[live, None] * d)
        least[live] = np.minimum(least[live], q)
        t[live] += np.maximum(q * 0.9, 0.0006)
        live = live[(q > 0.0008) & (t[live] < 2.6)]
        if not len(live):
            break
    px = w / CELL
    a = np.where(least < 0.001, 1.0, np.clip(0.8 - least / px, 0, 1))
    p = o + t[:, None] * d
    _, who = B.dist(p)
    e = 0.004
    n = np.stack([B.dist(p + v(*[e if j == i else 0 for j in range(3)]))[0] - B.dist(p - v(*[e if j == i else 0 for j in range(3)]))[0] for i in range(3)], 1)
    # creases in cloth
    cloth = np.isin(np.array([B.parts[i][5] for i in who]), (SHIRT, DARK)) & (p[:, 1] < 1.5)
    wob = np.sin(p[:, 1] * 74 + np.sin(p[:, 0] * 21 + seed) * 2.4) * np.sin(p[:, 0] * 37 + seed * 2 + p[:, 1] * 19)
    n[:, 1] += cloth * wob * 0.0021
    n[:, 0] += cloth * np.sin(p[:, 0] * 61 + p[:, 1] * 33 + seed) * 0.0011
    n /= np.linalg.norm(n, axis=1)[:, None] + 1e-9
    shade = np.ones(len(p), np.float32)
    for s in (0.035, 0.09, 0.2):  # darker where the body closes in on itself
        shade *= 0.62 + 0.38 * np.clip(B.dist(p + n * s)[0] / (s * 0.72), 0, 1)
    shade = np.clip(shade * (0.8 + 0.2 * np.clip((n @ u) * 0.5 + 0.75, 0, 1)), 0.2, 1) * np.array([B.parts[i][6] for i in who])
    region = np.array([B.parts[i][5] for i in who])
    c = np.zeros((len(p), 4), np.float32)
    for k in range(3):
        c[:, k] = np.where(region == k, shade, 0)
    c[:, 3] = a
    m = np.stack([n[:, 0], n @ u, n @ -d], 1) * 0.5 + 0.5
    return seed, seated, c.reshape(TALL, CELL, 4), m.reshape(TALL, CELL, 3)


def bleed(img, alpha, rounds=6):
    """Spread colour past the outline so smaller mip levels do not pick up black."""
    img = img.copy()
    known = alpha > 0.4
    for _ in range(rounds):
        s = np.zeros_like(img)
        n = np.zeros(alpha.shape)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            k = np.roll(known, (dy, dx), (0, 1))
            s += np.roll(img, (dy, dx), (0, 1)) * k[..., None]
            n += k
        new = ~known & (n > 0)
        img[new] = s[new] / n[new][:, None]
        known |= new
    return img


if __name__ == "__main__":
    C = np.zeros((TALL * 2, CELL * 16, 4), np.float32)
    N = np.full((TALL * 2, CELL * 16, 3), 0.5, np.float32)
    N[..., 2] = 1
    with Pool(8) as pool:
        for seed, seated, c, m in pool.imap_unordered(draw, [(i, s) for i in range(16) for s in (True, False)]):
            y = 0 if seated else TALL
            C[y : y + TALL, seed * CELL : (seed + 1) * CELL] = c
            N[y : y + TALL, seed * CELL : (seed + 1) * CELL] = m
    C[..., :3] = bleed(C[..., :3], C[..., 3])
    N = bleed(N, C[..., 3])
    OUT.mkdir(parents=True, exist_ok=True)
    Image.fromarray((C * 255).round().astype(np.uint8), "RGBA").save(OUT / "people_c.webp", quality=74, alpha_quality=70, method=6, exact=True)
    Image.fromarray((N * 255).round().astype(np.uint8), "RGB").save(OUT / "people_n.webp", quality=72, method=6)
    print({p.name: p.stat().st_size for p in OUT.iterdir()})
