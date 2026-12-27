"""Join the tree renders from bake_trees.html into the two sheets the replay loads.

    python scripts/pack_trees.py <folder with <name>_<0|1>_{colour,normal}.png>
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parents[1] / "frontend/public/replay/surfaces"
ROWS = ["oakA_0", "oakA_1", "oakB_0", "oakB_1", "firA_0", "firA_1", "firB_0", "firB_1"]
TILE = 512


def blur(x: np.ndarray, r: int) -> np.ndarray:
    """Box blur of a float image."""
    for ax in (0, 1):
        p = np.pad(x, [(r + 1, r) if a == ax else (0, 0) for a in range(3)], mode="edge").cumsum(ax, dtype=np.float64)
        n = x.shape[ax]
        x = ((np.take(p, range(2 * r + 1, n + 2 * r + 1), ax) - np.take(p, range(n), ax)) / (2 * r + 1)).astype(np.float32)
    return x


def main() -> None:
    src = Path(sys.argv[1])
    W, H = TILE * 8, TILE * len(ROWS)
    col, nor = np.zeros((H, W, 4), np.float32), np.zeros((H, W, 3), np.float32)
    for j, n in enumerate(ROWS):
        a = np.asarray(Image.open(src / f"{n}_colour.png").convert("RGBA"), np.float32) / 255
        b = np.asarray(Image.open(src / f"{n}_normal.png").convert("RGB"), np.float32) / 255
        al = a[..., 3:]
        half = lambda x: x.reshape(TILE, 2, W, 2, -1).mean((1, 3))
        cover = half(al)
        col[j * TILE : (j + 1) * TILE] = np.dstack([half(a[..., :3] * al) / np.maximum(cover, 1e-3), cover])
        nor[j * TILE : (j + 1) * TILE] = half(b * al) / np.maximum(cover, 1e-3)
    # carry leaf colour and normals out past the edge so shrinking the sheet leaves no dark rim
    mask = (col[..., 3:] > 0.05).astype(np.float32)
    for img, k in ((col, 3), (nor, 3)):
        base = img[..., :k] * mask
        for r in (2, 6, 18, 60):
            num, den = blur(base, r), blur(mask, r)
            hole = (mask[..., 0] < 0.5) & (den[..., 0] > 1e-4) & (img[..., :k].sum(-1) < 1e-3 if r > 2 else True)
            img[..., :k][hole] = (num / np.maximum(den, 1e-4))[hole]
    Image.fromarray((np.clip(col, 0, 1) * 255).astype(np.uint8)).save(OUT / "trees_c.webp", quality=74, alpha_quality=70, method=4, exact=True)
    Image.fromarray((np.clip(nor, 0, 1) * 255).astype(np.uint8)).resize((W // 2, H // 2), Image.LANCZOS).save(OUT / "trees_n.webp", quality=72, method=4)
    for x in "cn":
        print(f"trees_{x}.webp {(OUT / f'trees_{x}.webp').stat().st_size / 1e6:.2f} MB")


main()
