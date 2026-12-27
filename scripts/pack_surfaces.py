"""Pack photo surfaces for the 3D race replay.

Takes unpacked CC0 textures (Poly Haven, ambientCG) and writes two small WebP
files per surface into frontend/public/replay/surfaces:

  <name>_c.webp   colour, levelled so no large blotch repeats
  <name>_n.webp   R, G = normal x, y (OpenGL); B = roughness

    python scripts/pack_surfaces.py <folder with the downloads>
"""
import sys
import zipfile
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

OUT = Path(__file__).resolve().parents[1] / "frontend/public/replay/surfaces"
SIZE = 1024
# name: (source, how strongly to even out large light and dark patches)
SURFACES = {
    "asphalt": ("ph/asphalt_track", 0.85),
    "pitlane": ("ph/asphalt_pit_lane", 0.85),
    "gravel": ("ph/gravel_floor", 0.6),
    "sand": ("ph/sandy_gravel", 0.6),
    "concrete": ("ph/concrete_floor_worn_001", 0.35),
    "grass": ("acg/Grass004_2K-JPG.zip", 0.8),
}


def load(root: Path, src: str) -> dict[str, Image.Image]:
    p = root / src
    if p.suffix == ".zip":
        with zipfile.ZipFile(p) as z:
            pick = {k: next(n for n in z.namelist() if n.endswith(f"_{s}.jpg")) for k, s in {"c": "Color", "n": "NormalGL", "r": "Roughness"}.items()}
            return {k: Image.open(BytesIO(z.read(n))) for k, n in pick.items()}
    return {"c": Image.open(p / "Diffuse.jpg"), "n": Image.open(p / "nor_gl.jpg"), "r": Image.open(p / "Rough.jpg")}


def level(img: Image.Image, k: float) -> Image.Image:
    """Divide out slow brightness drift (wrapping at the edges) and keep the average."""
    a = np.asarray(img, np.float32)
    h, w, _ = a.shape
    tiled = Image.fromarray(np.tile(a.astype(np.uint8), (3, 3, 1))).resize((w * 3 // 4, h * 3 // 4)).filter(ImageFilter.GaussianBlur(w / 24))
    low = np.asarray(tiled.resize((w * 3, h * 3), Image.BICUBIC), np.float32)[h : 2 * h, w : 2 * w]
    mean = a.mean((0, 1))
    return Image.fromarray(np.clip(a * (1 - k + k * mean / np.maximum(low, 1)), 0, 255).astype(np.uint8))


def main() -> None:
    root = Path(sys.argv[1])
    OUT.mkdir(parents=True, exist_ok=True)
    for name, (src, k) in SURFACES.items():
        t = load(root, src)
        c = level(t["c"].convert("RGB").resize((SIZE, SIZE), Image.LANCZOS), k)
        n = np.asarray(t["n"].convert("RGB").resize((SIZE, SIZE), Image.LANCZOS))
        r = np.asarray(t["r"].convert("L").resize((SIZE, SIZE), Image.LANCZOS))
        c.save(OUT / f"{name}_c.webp", quality=82, method=6)
        Image.fromarray(np.dstack([n[..., 0], n[..., 1], r])).save(OUT / f"{name}_n.webp", quality=86, method=6)
        lin = (np.asarray(c, np.float32) / 255) ** 2.2
        print(f"{name:9} mean linear colour {lin.mean((0, 1)).round(3)}  roughness {r.mean() / 255:.2f}  {sum((OUT / f'{name}_{x}.webp').stat().st_size for x in 'cn') / 1e6:.2f} MB")


main()
