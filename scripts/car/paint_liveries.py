"""Paint the cars.

    python scripts/car/paint_liveries.py        (needs numpy and Pillow)

Each livery is an approximation of a team's colours for the season, drawn here
from plain shapes: no sponsor marks, logos or artwork. A shape is described in car
coordinates (metres: x forward, y up, z out) and lands on the unwrapped skin.

One 2048 x 768 sheet per car, mirrored left to right by the replay:
  rows 0-511    bodywork, x from -2.5 to 3.0, spine at the top, underside at the bottom
  rows 512-767  front wing (z, x) | rear wing: main plane over flap (z, chord) | rear endplate (x, y) | front endplate (x, y)
Alpha 1 is paint, 0 is bare carbon.
"""
import gzip
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).parent
OUT = HERE.parent.parent / "frontend" / "public" / "replay" / "car"
W, H = 2048, 512


def skin():
    d = np.frombuffer(gzip.decompress((HERE / "skin.bin.gz").read_bytes()), np.int16).reshape(2, 160, 550)
    t = np.moveaxis(np.cumsum(d, axis=2, dtype=np.int32).astype(np.float32) / 5000, 0, 2)
    c = np.clip((np.arange(W) + 0.5) / W * 550 - 0.5, 0, 548.999)
    r = np.clip((1 - (np.arange(H) + 0.5) / H) * 160 - 0.5, 0, 158.999)
    c0, r0 = c.astype(int), r.astype(int)
    fc, fr = (c - c0)[None, :, None], (r - r0)[:, None, None]
    a = t[r0][:, c0] * (1 - fc) + t[r0][:, c0 + 1] * fc
    b = t[r0 + 1][:, c0] * (1 - fc) + t[r0 + 1][:, c0 + 1] * fc
    p = a * (1 - fr) + b * fr
    x = np.broadcast_to((-2.5 + 5.5 * (np.arange(W) + 0.5) / W)[None, :], (H, W))
    return x.astype(np.float32), p[..., 0], p[..., 1]


def climb(y, z):
    """Height for drawing lines along the car: like y, but it goes on rising gently across the flat top of the sidepod."""
    dy, dz = np.diff(y[::-1], axis=0), np.diff(z[::-1], axis=0)  # from the underside up
    wide = np.cumsum(np.abs(dy) + np.abs(dz), axis=0) > 0.45
    up = np.where((dz < 0) & wide, np.maximum(dy, 0.13 * np.hypot(dy, dz)), dy)
    h = np.concatenate([y[-1:], y[-1:] + np.cumsum(up, axis=0)])[::-1]
    k = np.exp(-0.5 * (np.arange(-24, 25) / 9.0) ** 2)  # folds in the skin must not make a line jagged
    k /= k.sum()
    p = np.pad(h, ((0, 0), (24, 24)), "edge")
    return np.stack([np.convolve(r, k, "valid") for r in p]).astype(np.float32)


def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def lin(h):
    c = np.array([int(h[i : i + 2], 16) for i in (1, 3, 5)], np.float32) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4) * 0.84  # painted panels are never as bright as a screen colour


def curve(pts, x):
    """Smooth curve through (x, value) points."""
    p = np.array(sorted(pts), np.float32)
    k, v = p[:, 0], p[:, 1]
    m = np.gradient(v, k)
    i = np.clip(np.searchsorted(k, x) - 1, 0, len(k) - 2)
    h = k[i + 1] - k[i]
    u = np.clip((x - k[i]) / h, 0, 1)
    return (2 * u**3 - 3 * u**2 + 1) * v[i] + (u**3 - 2 * u**2 + u) * h * m[i] + (3 * u**2 - 2 * u**3) * v[i + 1] + (u**3 - u**2) * h * m[i + 1]


class Sheet:
    """One area of the sheet, painted from the bottom layer up."""

    def __init__(self, x, y, z, soft=0.0022):
        self.x, self.y, self.z, self.soft = x, y, z, soft
        self.rgb = np.zeros(x.shape + (3,), np.float32) + 0.02
        self.a = np.zeros(x.shape, np.float32)

    def fill(self, colour, where=1.0, paint=1.0):
        w = np.clip(np.broadcast_to(where, self.x.shape), 0, 1)[..., None]
        self.rgb = self.rgb * (1 - w) + lin(colour) * w if isinstance(colour, str) else self.rgb * (1 - w) + colour * w
        self.a = self.a * (1 - w[..., 0]) + paint * w[..., 0]
        return self

    def on(self, d):
        """1 where the signed distance d is positive."""
        return ss(-self.soft, self.soft, d)

    def band(self, d, half):
        return self.on(half - np.abs(d))

    def carbon(self, where):
        return self.fill("#1a1b1d", where, 0.0)


# ---------------------------------------------------------------- liveries

LIVERIES = {}


def livery(name, wing, flap, plate_r, plate_f, main=None, **look):
    """wing/flap/plates: (base, trailing colour) of the smaller parts. main: the first front-wing element, bare carbon if not given."""

    def add(f):
        LIVERIES[name] = (f, wing, flap, plate_r, plate_f, main, look)
        return f

    return add


def under(s, k=0.0):
    """Bare carbon along the bottom of the car, rising towards the back."""
    s.carbon(s.on(curve([(-2.5, 0.42), (-1.9, 0.30 + k), (-1.5, 0.205 + k), (-0.8, 0.165 + k), (0.4, 0.17 + k), (0.9, 0.20), (1.6, 0.262), (3.0, 0.12)], s.x) - s.y))


@livery("mclaren", ["#ff7a00", "#16181b"], ["#16181b", "#ff7a00"], ["#16181b", "#ff7a00"], ["#ff7a00", "#16181b"])
def mclaren(s):
    s.fill("#ff7a00")
    lo = curve([(-2.2, 0.62), (-1.7, 0.50), (-1.0, 0.36), (-0.3, 0.30), (0.4, 0.34), (0.75, 0.40), (1.5, 0.30), (3, 0.1)], s.x)
    s.fill("#16181b", s.on(lo - s.y))
    s.fill("#16181b", s.on(s.y - curve([(-2.1, 0.60), (-1.6, 0.665), (-1.1, 0.80), (-0.7, 0.93), (-0.3, 1.02)], s.x)) * s.on(-0.3 - s.x))
    s.fill("#16181b", s.on(0.050 + 0.018 * (2.6 - s.x) - s.z) * s.on(s.x - 0.95) * s.on(s.y - 0.27) * s.on(2.62 - s.x))
    s.fill("#5cc3ee", s.band(s.y - lo - 0.012, 0.006) * s.on(0.7 - s.x) * s.on(s.x + 1.7))
    under(s)


@livery("ferrari", ["#d20a14", "#1a1b1d"], ["#1a1b1d", "#d20a14"], ["#1a1b1d", "#d20a14"], ["#d20a14", "#1a1b1d"])
def ferrari(s):
    s.fill("#d20a14")
    e = 0.105 + 0.022 * (2.6 - s.x)
    s.fill("#f4f1ea", s.band(s.z - e, 0.0085) * s.on(s.x - 0.9) * s.on(s.y - 0.30) * s.on(2.75 - s.x))
    s.fill("#ffd21c", s.band(s.z - e - 0.017, 0.0045) * s.on(s.x - 0.9) * s.on(s.y - 0.30) * s.on(2.75 - s.x))
    t = curve([(-2.1, 0.44), (-1.5, 0.565), (-0.9, 0.70), (-0.35, 0.80), (-0.1, 0.83)], s.x)
    s.fill("#f4f1ea", s.band(s.y - t, 0.012) * s.on(-0.22 - s.x) * s.on(s.x + 1.95))
    s.fill("#7d0409", s.on(curve([(-2, 0.38), (-1.2, 0.27), (-0.4, 0.24), (0.5, 0.29), (0.8, 0.3), (1.6, 0.31), (3, 0.15)], s.x) - s.y))
    under(s, 0.01)


@livery("redbull", ["#10193a", "#d3142b"], ["#10193a", "#d3142b"], ["#10193a", "#d3142b"], ["#10193a", "#f8c412"], gloss=0.35, main="#10193a")
def redbull(s):
    s.fill("#10193a")
    s.fill("#f8c412", s.on(s.x - 2.47 - 0.35 * (s.z**2) * 10))
    s.fill("#d3142b", s.band(s.x - 2.44 - 0.35 * (s.z**2) * 10, 0.030))
    d = curve([(-2.1, 0.36), (-1.5, 0.47), (-0.8, 0.66), (-0.3, 0.80)], s.x)
    s.fill("#d3142b", s.on(s.y - d) * s.on(d + 0.115 - s.y) * s.on(-0.25 - s.x) * s.on(s.x + 2.05))
    s.fill("#f8c412", s.band(s.y - d - 0.128, 0.0075) * s.on(-0.25 - s.x) * s.on(s.x + 1.9))
    s.fill("#d3142b", s.band(s.y - curve([(-1.6, 0.215), (-0.5, 0.245), (0.5, 0.325), (0.75, 0.33)], s.x), 0.008) * s.on(0.62 - s.x) * s.on(s.x + 1.6))
    under(s)


@livery("mercedes", ["#c3c8cc", "#121416"], ["#121416", "#00c7b1"], ["#121416", "#00c7b1"], ["#c3c8cc", "#121416"], metal=0.55)
def mercedes(s):
    s.fill("#121416")
    d = s.x - curve([(0.15, 0.95), (0.3, 0.80), (0.45, 0.62), (0.6, 0.30), (0.75, -0.05), (0.9, -0.2)], s.y)
    s.fill("#c3c8cc", ss(-0.55, 0.42, d))
    for k in range(4):
        c = curve([(-2.0, 0.40 + 0.030 * k), (-1.2, 0.42 + 0.045 * k), (-0.5, 0.50 + 0.05 * k), (0.2, 0.585 + 0.028 * k), (0.8, 0.60 + 0.012 * k)], s.x)
        s.fill("#00c7b1", s.band(s.y - c, 0.0062 - 0.0009 * k) * s.on(0.35 - 0.12 * k - s.x) * ss(-2.0, -1.3 + 0.1 * k, s.x))
    s.fill("#c4161c", s.on(s.y - 0.925) * s.on(-0.2 - s.x) * s.on(s.x + 0.62))
    under(s)


@livery("aston", ["#00594f", "#c9e01c"], ["#00594f", "#00594f"], ["#00594f", "#c9e01c"], ["#00594f", "#c9e01c"], metal=0.5, main="#00594f")
def aston(s):
    s.fill("#00594f")
    lo = curve([(-2, 0.36), (-1.2, 0.235), (-0.4, 0.215), (0.45, 0.27), (0.8, 0.28), (1.5, 0.29), (3, 0.15)], s.x)
    s.fill("#0a2522", s.on(lo - s.y))
    s.fill("#c9e01c", s.band(s.y - lo, 0.007) * s.on(0.6 - s.x) * s.on(s.x + 1.9))
    s.fill("#c9e01c", s.band(s.z - 0.125 - 0.02 * (2.6 - s.x), 0.006) * s.on(s.x - 1.0) * s.on(s.y - 0.3) * s.on(2.7 - s.x))
    under(s)


@livery("alpine24", ["#17181b", "#ff6fb5"], ["#0a6fd6", "#ff6fb5"], ["#0a6fd6", "#ff6fb5"], ["#17181b", "#0a6fd6"])
def alpine24(s):
    s.carbon(1.0)
    d = s.x - curve([(0.1, -0.35), (0.35, -0.55), (0.6, -0.40), (0.8, -0.2), (1.0, 0.0)], s.y)
    s.fill("#0a6fd6", s.on(-d))
    s.fill("#ff6fb5", s.on(-d - 0.62 - 0.4 * (s.y - 0.4)) * s.on(s.y - 0.30))
    s.fill("#0a6fd6", s.on(s.x - 2.38))
    s.fill("#ff6fb5", s.band(s.x - 2.36, 0.018))
    s.fill("#0a6fd6", s.band(s.z - 0.15, 0.012) * s.on(s.x - 0.95) * s.on(s.y - 0.3) * s.on(2.36 - s.x))
    under(s)


@livery("alpine25", ["#0b5fc4", "#ff6fb5"], ["#ff6fb5", "#0b5fc4"], ["#ff6fb5", "#0b5fc4"], ["#0b5fc4", "#ff6fb5"], metal=0.35, main="#0b5fc4")
def alpine25(s):
    s.fill("#0b5fc4")
    d = s.x - curve([(0.1, -1.0), (0.4, -1.15), (0.7, -0.95), (1.0, -0.6)], s.y)
    s.fill("#ff6fb5", ss(0.25, -0.25, d))
    s.carbon(s.on(curve([(-2, 0.36), (-1.2, 0.29), (-0.3, 0.30), (0.5, 0.40), (0.8, 0.36), (1.6, 0.32), (3, 0.15)], s.x) - s.y))
    under(s)


@livery("williams", ["#0a2a7a", "#4fb4f0"], ["#0a2a7a", "#4fb4f0"], ["#071a4a", "#4fb4f0"], ["#0a2a7a", "#4fb4f0"], metal=0.45, main="#0a2a7a")
def williams(s):
    s.fill("#0c2f8c")
    s.fill("#07163f", ss(0.62, 0.22, s.y + 0.05 * s.x))
    d = curve([(-2.1, 0.40), (-1.4, 0.50), (-0.7, 0.615), (0.0, 0.66)], s.x)
    s.fill("#4fb4f0", s.on(s.y - d) * s.on(d + 0.05 + 0.05 * ss(-0.4, -1.6, s.x) - s.y) * s.on(-0.2 - s.x) * s.on(s.x + 2.05))
    s.fill("#4fb4f0", s.on(0.03 + 0.03 * (2.5 - s.x) - s.z) * s.on(s.x - 1.3) * s.on(s.y - 0.28) * s.on(2.55 - s.x))
    s.fill("#e4343c", s.band(s.y - d + 0.014, 0.005) * s.on(-0.2 - s.x) * s.on(s.x + 2.05))
    under(s)


@livery("rb24", ["#1c49d0", "#eef1f6"], ["#eef1f6", "#e0202e"], ["#1c49d0", "#e0202e"], ["#1c49d0", "#eef1f6"], metal=0.4, main="#1c49d0")
def rb24(s):
    s.fill("#1c49d0")
    d = curve([(-2.1, 0.36), (-1.3, 0.40), (-0.5, 0.52), (0.1, 0.60), (0.7, 0.60)], s.x)
    s.fill("#eef1f6", s.on(d - s.y) * s.on(s.y - d + 0.055 + 0.03 * ss(0, -1.5, s.x)) * s.on(0.42 - s.x) * s.on(s.x + 2.0))
    s.fill("#e0202e", s.band(s.y - d - 0.016, 0.009) * s.on(0.42 - s.x) * s.on(s.x + 2.0))
    s.fill("#eef1f6", s.on(s.x - 2.5))
    s.fill("#e0202e", s.band(s.x - 2.49, 0.022))
    s.fill("#10193a", s.on(curve([(-2, 0.32), (-1, 0.24), (0, 0.25), (0.6, 0.3), (1.6, 0.31), (3, 0.15)], s.x) - s.y))
    under(s)


@livery("rb25", ["#f1f3f6", "#1c49d0"], ["#f1f3f6", "#1c49d0"], ["#1c49d0", "#e0202e"], ["#f1f3f6", "#1c49d0"])
def rb25(s):
    s.fill("#f1f3f6")
    d = curve([(-2.1, 0.30), (-1.3, 0.40), (-0.6, 0.62), (-0.2, 0.86)], s.x)
    s.fill("#1c49d0", s.on(d - s.y) * s.on(-0.15 - s.x))
    s.fill("#e0202e", s.band(s.y - d - 0.016, 0.012) * s.on(-0.2 - s.x))
    s.fill("#1c49d0", s.band(s.z - 0.12 - 0.022 * (2.6 - s.x), 0.014) * s.on(s.x - 0.95) * s.on(s.y - 0.3) * s.on(2.6 - s.x))
    s.fill("#1c49d0", s.on(s.x - 2.62))
    under(s)


@livery("haas24", ["#f0f1f2", "#d81e28"], ["#17181b", "#d81e28"], ["#17181b", "#d81e28"], ["#f0f1f2", "#d81e28"])
def haas24(s):
    s.carbon(1.0)
    d = curve([(-2.1, 0.44), (-1.4, 0.47), (-0.6, 0.54), (0.1, 0.60), (0.8, 0.585), (1.6, 0.46), (3, 0.1)], s.x)
    s.fill("#f0f1f2", s.on(s.y - d))
    s.fill("#d81e28", s.band(s.y - d, 0.014) * s.on(s.x + 2.05))
    s.carbon(s.on(s.y - curve([(-1.9, 0.60), (-1.2, 0.76), (-0.6, 0.90), (-0.2, 0.93)], s.x)) * s.on(-0.15 - s.x))
    s.fill("#d81e28", s.on(s.x - 2.60))
    under(s)


@livery("haas25", ["#f0f1f2", "#17181b"], ["#f0f1f2", "#d81e28"], ["#17181b", "#d81e28"], ["#17181b", "#d81e28"])
def haas25(s):
    s.fill("#f0f1f2")
    d = s.x - curve([(0.1, -0.1), (0.35, -0.35), (0.6, -0.75), (0.8, -0.95), (1.0, -1.05)], s.y)
    s.fill("#17181b", s.on(-d))
    s.fill("#d81e28", s.band(d - 0.02, 0.02))
    s.fill("#17181b", s.on(s.z - 0.10 - 0.05 * (2.7 - s.x)) * s.on(s.x - 0.72) * s.on(s.y - 0.25))
    s.fill("#d81e28", s.on(s.x - 2.66))
    under(s)


@livery("sauber", ["#26e03c", "#111312"], ["#26e03c", "#111312"], ["#111312", "#26e03c"], ["#26e03c", "#111312"], gloss=0.8)
def sauber(s):
    s.fill("#111312")
    d = s.x - curve([(0.1, 1.2), (0.3, 1.05), (0.5, 0.95), (0.62, 0.7), (0.75, 0.3), (0.9, 0.0)], s.y)
    s.fill("#26e03c", s.on(d))
    for k in range(7):  # the edge breaks up into blocks
        h = 0.055
        row = np.floor(s.y / h) % 7 == k
        off = [0.10, 0.02, 0.15, 0.06, 0.18, 0.0, 0.12][k]
        s.fill("#26e03c", row * s.on(d + off))
    lo = curve([(-2, 0.33), (-1.2, 0.225), (-0.4, 0.21), (0.45, 0.27), (0.9, 0.28)], s.x)
    s.fill("#26e03c", s.band(s.y - lo, 0.012) * s.on(0.6 - s.x) * s.on(s.x + 1.9))
    s.fill("#26e03c", s.on(s.y - curve([(-2.0, 0.56), (-1.4, 0.73), (-0.8, 0.90), (-0.3, 1.02)], s.x)) * s.on(-0.7 - s.x))
    under(s)


@livery("alphatauri", ["#14233b", "#eceff2"], ["#eceff2", "#14233b"], ["#14233b", "#c8102e"], ["#eceff2", "#14233b"], gloss=0.5)
def alphatauri(s):
    s.fill("#14233b")
    d = curve([(-2.1, 0.50), (-1.2, 0.56), (-0.4, 0.68), (0.3, 0.62), (0.9, 0.60), (3, 0.2)], s.x)
    s.fill("#eceff2", s.on(d - s.y) * s.on(s.y - d + 0.16) * s.on(0.9 - s.x) * s.on(s.x + 2.0))
    s.fill("#eceff2", s.on(s.x - 2.2 + 1.2 * s.z))
    under(s)


@livery("alfa", ["#a50f24", "#14161a"], ["#14161a", "#a50f24"], ["#14161a", "#a50f24"], ["#a50f24", "#14161a"], metal=0.5)
def alfa(s):
    s.fill("#14161a")
    d = s.x - curve([(0.1, 0.6), (0.3, 0.3), (0.5, -0.2), (0.7, -0.9), (0.9, -1.2)], s.y)
    s.fill("#a50f24", s.on(d))
    s.fill("#e9e6e2", s.band(d, 0.008))
    under(s)


def small(name, base, tail, x, y, z, edge):
    """Wings and endplates: one colour with a contrasting trailing strip."""
    s = Sheet(x, y, z, 0.0016)
    carbon = "#17181b"
    s.fill(base, 1.0, 0.0 if base == carbon else 1.0)
    s.fill(tail, s.on(edge), 0.0 if tail == carbon else 1.0)
    return s


def grid(w, h):
    u, v = np.meshgrid((np.arange(w) + 0.5) / w, (np.arange(h) + 0.5) / h)
    return u.astype(np.float32), v.astype(np.float32)


def sheet(name, xyz):
    body, wing, flap, pr, pf, main, _ = LIVERIES[name]
    s = Sheet(xyz[0], climb(*xyz[1:]), xyz[2])
    body(s)
    out = np.zeros((768, W, 4), np.float32)
    out[:H, :, :3], out[:H, :, 3] = s.rgb, s.a
    u, v = grid(1024, 256)
    t = small(name, *wing, u, v, u, v - 0.762 - 0.082 * u)
    # elements sweep back towards the tips, so the first one ends further back there: see sheet() in blender/wings.py
    first = t.on(0.293 + 0.17 * u**1.8 + 0.03 * u - v)
    t.fill(main or "#1a1b1d", first, 1.0 if main else 0.0)
    t.fill(wing[1], first * t.on(0.045 - np.abs(u - 0.955)) * t.on(v - 0.2 * u))
    out[512:, :1024, :3], out[512:, :1024, 3] = t.rgb, t.a
    u, v = grid(512, 128)
    out[512:640, 1024:1536, :3], out[512:640, 1024:1536, 3] = (t := small(name, *wing[:1], wing[0], u, v, u, v - 2)).rgb, t.a
    out[640:, 1024:1536, :3], out[640:, 1024:1536, 3] = (t := small(name, *flap, u, v, u, v - 0.86)).rgb, t.a
    u, v = grid(256, 256)
    out[512:, 1536:1792, :3], out[512:, 1536:1792, 3] = (t := small(name, *pr, u, v, u, 0.24 - v + 0.10 * u)).rgb, t.a
    out[512:, 1792:, :3], out[512:, 1792:, 3] = (t := small(name, *pf, u, v, u, 0.20 - v + 0.25 * u)).rgb, t.a
    c = np.clip(out[..., :3], 0, 1)
    out[..., :3] = np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)
    return Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA")


# ---------------------------------------------------------------- shut lines and fasteners


def detail(x, y, z):
    """R: shading of gaps (255 = none). G: height (128 = flush)."""
    s = Sheet(x, y, z, 0.0026)
    gap, height = np.ones_like(x), np.zeros_like(x)

    def seam(d, where, w=0.0019):
        nonlocal gap, height
        m = s.band(d, w) * where
        gap *= 1 - 0.78 * m
        height -= 0.3 * ss(0.011, 0.0, np.abs(d)) * where

    def screws(cx, cy, cz, r=0.0052):
        nonlocal gap, height
        d = np.sqrt((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2)
        gap *= 1 - 0.5 * s.band(d - r, 0.0008) - 0.2 * s.on(r * 0.45 - d)

    def at(px, along):  # nearest point of the skin at station px with a given angle row
        c = int((px + 2.5) / 5.5 * W)
        r = int(along * (H - 1))
        return px, y[r, c], z[r, c]

    side, top = s.on(z - 0.12), s.on(y - 0.3)
    seam(x - 1.99, 1.0)
    for a in np.linspace(0.06, 0.94, 11):
        screws(*at(2.012, a))
    seam(np.maximum(np.abs(x - 1.52) - 0.17, np.abs(z) - 0.085), s.on(y - 0.45))
    for cx in (1.37, 1.52, 1.67):
        screws(cx, y[int(0.1 * H), int((cx + 2.5) / 5.5 * W)], 0.07)
    # cockpit surround, engine cover, bodywork splits
    split = [(-2.1, 0.37), (-1.6, 0.425), (-1.1, 0.535), (-0.6, 0.655), (-0.30, 0.735), (-0.2, 0.76)]
    cover = curve(split, x)
    seam(y - cover, s.on(-0.24 - x) * s.on(x + 2.0) * s.on(cover - 0.1))
    for cx in np.arange(-1.85, -0.3, 0.155):
        c = int((cx + 2.5) / 5.5 * W)
        r = int(np.argmin(np.abs(y[: H // 2, c] - curve(split, np.array([cx]))[0] - 0.016)))
        screws(cx, y[r, c], z[r, c])
    lip = 0.43 + 0.34 * (y - 0.5)  # behind the intake, leaning with it
    seam(x - lip + 0.10, s.on(z - 0.36) * s.on(y - 0.2) * s.on(0.72 - y))
    seam(x + 0.90 + 0.35 * (y - 0.4), s.on(z - 0.2) * s.on(cover - y))
    low = curve([(-1.7, 0.13), (-1.2, 0.165), (-0.6, 0.235), (0.0, 0.325), (0.4, 0.395), (0.6, 0.42)], x)
    seam(y - low, s.on(0.32 - x) * s.on(x + 1.7) * side)
    for cx in np.arange(-1.5, 0.3, 0.2):
        c = int((cx + 2.5) / 5.5 * W)
        r = H // 2 + int(np.argmin(np.abs(y[H // 2 :, c] - np.interp(cx, x[0], low[0]) - 0.018)))
        screws(cx, y[r, c], z[r, c])
    # panel over the front suspension
    seam(np.maximum(np.abs(x - 1.20) - 0.115, np.abs(y - 0.455) - 0.075), s.on(z - 0.12))
    out = np.zeros((H, W, 3), np.uint8)
    out[..., 0] = np.clip(gap, 0, 1) * 255
    out[..., 1] = np.clip(0.5 + height * 0.5, 0, 1) * 255
    out[..., 2] = 255
    return Image.fromarray(out, "RGB")


if __name__ == "__main__":
    xyz = skin()
    OUT.mkdir(parents=True, exist_ok=True)
    detail(*xyz).save(OUT / "detail.webp", quality=92, method=6)
    want = sys.argv[1:] or LIVERIES
    with ThreadPoolExecutor(4) as pool:  # numpy and the encoder release the lock
        list(pool.map(lambda n: sheet(n, xyz).save(OUT / f"{n}.webp", quality=90, method=5, alpha_quality=90), want))
    print({k: round((OUT / f"{k}.webp").stat().st_size / 1000) for k in [*want, "detail"]})
    print(json.dumps({k: v[6] for k, v in LIVERIES.items()}))
