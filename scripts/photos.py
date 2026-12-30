"""Official aerial photographs with a free licence, turned to a circuit's own axes.

    python scripts/photos.py 22 15 ...        fetches what is missing and writes data/cache/photos/<key>/ground.png + ground.json

Sharp (0.4 m a pixel) within 130 m of the road, coarse further out. Everything fetched is kept, so a second run costs
nothing. Only the measurements and a small ground picture go into the game, with the credit named in SOURCES.
"""
import io, json, math, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import requests
from PIL import Image
from scipy import ndimage as nd
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).parent))
from aerial import Place

OUT = Path(__file__).parents[1] / "data/cache/photos"
HEAD = {"User-Agent": "race-replay/1.0"}
NEAR, S, FAR = 130.0, 0.4, 1.6          # metres beside the road, metres a pixel, and further out


def wms(url, layer):
    def get(s, w, n, e, px, py):
        return requests.get(url, params=dict(SERVICE="WMS", REQUEST="GetMap", VERSION="1.3.0", LAYERS=layer, STYLES="", FORMAT="image/jpeg", CRS="EPSG:4326", WIDTH=px, HEIGHT=py, BBOX=f"{s:.7f},{w:.7f},{n:.7f},{e:.7f}"), headers=HEAD, timeout=90)
    return get


def usgs(s, w, n, e, px, py):
    return requests.get("https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage", params=dict(bbox=f"{w},{s},{e},{n}", bboxSR=4326, imageSR=4326, size=f"{px},{py}", format="jpg", f="image"), headers=HEAD, timeout=90)


def xyz(url, top):
    """Ready-made map tiles, put together to the asked piece."""
    def get(s, w, n, e, px, py):
        z = min(top, round(math.log2(px / 256 / ((e - w) / 360))))
        X = lambda lo: (lo + 180) / 360 * 2 ** z
        Y = lambda la: (1 - math.asinh(math.tan(math.radians(la))) / math.pi) / 2 * 2 ** z
        x0, x1, y0, y1 = X(w), X(e), Y(n), Y(s); im = Image.new("RGB", ((int(x1) - int(x0) + 1) * 256, (int(y1) - int(y0) + 1) * 256)); r = None
        for x in range(int(x0), int(x1) + 1):
            for y in range(int(y0), int(y1) + 1):
                r = requests.get(url.format(z=z, x=x, y=y), headers=HEAD, timeout=60); r.raise_for_status(); im.paste(Image.open(io.BytesIO(r.content)).convert("RGB"), ((x - int(x0)) * 256, (y - int(y0)) * 256))
        im = im.transform((px, py), Image.EXTENT, ((x0 - int(x0)) * 256, (y0 - int(y0)) * 256, (x1 - int(x0)) * 256, (y1 - int(y0)) * 256), Image.BICUBIC); b = io.BytesIO(); im.save(b, "JPEG", quality=92); r._content = b.getvalue(); r.headers["content-type"] = "image/jpeg"
        return r
    return get


SOURCES = {
    "es": (wms("https://www.ign.es/wms-inspire/pnoa-ma", "OI.OrthoimageCoverage"), "PNOA aerial photographs © Instituto Geográfico Nacional de España (CC BY 4.0)"),
    "fr": (wms("https://data.geopf.fr/wms-r/wms", "ORTHOIMAGERY.ORTHOPHOTOS"), "BD ORTHO © IGN France (Licence Ouverte 2.0)"),
    "nl": (wms("https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0", "Actueel_orthoHR"), "Luchtfoto Beeldmateriaal Nederland, PDOK (CC BY 4.0)"),
    "vl": (wms("https://geo.api.vlaanderen.be/OMWRGBMRVL/wms", "Ortho"), "Orthophoto © Digitaal Vlaanderen (free reuse licence)"),
    "rp": (wms("https://geo4.service24.rlp.de/wms/rp_dop20.fcgi", "rp_dop20"), "© GeoBasis-DE / LVermGeoRP, dl-de/by-2-0"),
    "bw": (wms("https://owsproxy.lgl-bw.de/owsproxy/ows/WMS_LGL-BW_ATKIS_DOP_20_C", "IMAGES_DOP_20_RGB"), "© LGL Baden-Württemberg, dl-de/by-2-0"),
    "be": (wms("https://gdi.berlin.de/services/wms/truedop_2024", "truedop_2024"), "Geoportal Berlin, TrueDOP 2024 (dl-de/zero-2-0)"),
    "er": (wms("https://servizigis.regione.emilia-romagna.it/wms/agea2020_rgb", "Agea2020_RGB"), "AGEA 2020 orthophoto, Regione Emilia-Romagna"),
    "to": (wms("http://www502.regione.toscana.it/ows_ofc/com.rt.wms.RTmap/wms?map=owsofc", "rt_ofc.5k22.32bit"), "Orthophoto, Regione Toscana - Geoscopio (CC BY)"),
    "us": (usgs, "Aerial photograph: USGS National Agriculture Imagery Program (public domain)"),
    "at": (xyz("https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg", 19), "Orthophoto: basemap.at (CC BY 4.0)"),
    "jp": (xyz("https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg", 18), "Seamless photographs, Geospatial Information Authority of Japan"),
}
# circuits whose site still is what it was when it was raced on
WHERE = {22: "fr", 15: "es", 153: "es", 9: "us", 152: "us", 151: "us", 55: "nl", 19: "at", 6: "er", 46: "jp", 1052: "rp", 1005: "rp", 1025: "bw", 1027: "fr", 1042: "fr", 1029: "vl", 1050: "to", 1003: "us", 1017: "us", 1014: "us",
         1040: "es", 1024: "es", 1031: "fr", 1020: "fr", 1018: "fr", 1034: "jp", 1043: "jp", 1026: "es", 1046: "es", 1033: "us"}


def fetch(key):
    d = OUT / str(key); d.mkdir(parents=True, exist_ok=True)
    get, credit = SOURCES[WHERE[key]]; pl = Place(str(key)); c = np.array(pl.d["centre_cm"], float).reshape(-1, 2) / 100
    line = np.vstack([c, np.array(pl.d["pit_cm"], float).reshape(-1, 2) / 100]) if pl.d.get("pit_cm") else c
    la, lo = pl.ll(line); m = 111320.0; a = d / "anchor.json"          # where the pieces were cut: a better fit later must not move them
    if not a.exists(): a.write_text(json.dumps([float(la.min()), float(lo.min()), m * math.cos(math.radians(la.mean()))]))
    la0, lo0, k = json.loads(a.read_text())
    E, N = (lo - lo0) * k, (la - la0) * m; tree = cKDTree(np.column_stack([E, N])); jobs = []
    def grid(size, px, reach, tag):
        for i in range(math.floor((E.min() - 420) / size), math.ceil((E.max() + 420) / size)):
            for j in range(math.floor((N.min() - 420) / size), math.ceil((N.max() + 420) / size)):
                if reach and tree.query([(i + 0.5) * size, (j + 0.5) * size])[0] > reach + size * 0.71: continue
                jobs.append((d / f"{tag}_{i}_{j}.jpg", la0 + j * size / m, lo0 + i * size / k, la0 + (j + 1) * size / m, lo0 + (i + 1) * size / k, px))
    grid(1000, round(1000 / FAR), 0, "far"); grid(240, round(240 / S), NEAR - 40, "near")
    def one(q):
        f, s, w, n, e, px = q
        if f.exists(): return 0
        for go in range(5):
            try:
                r = get(s, w, n, e, px, px)
                if r.ok and "image" in r.headers.get("content-type", ""): Image.open(io.BytesIO(r.content)).load(); f.write_bytes(r.content); return len(r.content)
                why = f"{r.status_code} {r.text[:120]}"
            except Exception as x: why = str(x)[:120]
            time.sleep(2 + 3 * go)
        print("  not had:", f.name, why, flush=True); return -1
    t = time.time()
    with ThreadPoolExecutor(3) as ex: got = list(ex.map(one, jobs))
    print(key, pl.d["name"], len(jobs), "pieces,", round(sum(g for g in got if g > 0) / 1e6, 1), "MB in", round(time.time() - t), "s, missing", sum(g < 0 for g in got), flush=True)
    if any(g < 0 for g in got): return
    # one picture along the circuit's own axes
    x0, y0 = np.floor(line.min(0) - 300); x1, y1 = np.ceil(line.max(0) + 300); W, H = round((x1 - x0) / S), round((y1 - y0) / S); out = np.zeros((H, W, 3), np.uint8); pics = {}
    def pic(tag, i, j):
        if (tag, i, j) not in pics:
            f = d / f"{tag}_{i}_{j}.jpg"; pics[tag, i, j] = np.asarray(Image.open(f).convert("RGB"), np.float32) if f.exists() else None
        return pics[tag, i, j]
    tall = k / m if WHERE[key] == "us" else 1          # that server makes the piece as many degrees high as it is wide
    B = 500
    for a in range(0, H, B):
        for b in range(0, W, B):
            yy, xx = np.mgrid[a:min(H, a + B), b:min(W, b + B)]; p = np.column_stack([(x0 + (xx.ravel() + 0.5) * S), (y1 - (yy.ravel() + 0.5) * S)]); u, v = pl.ll(p); e, n = (v - lo0) * k, (u - la0) * m; res = np.zeros((len(p), 3), np.float32)
            for tag, size in (("far", 1000), ("near", 240)):
                I, J = np.floor(e / size).astype(int), np.floor(n / size).astype(int)
                for i, j in set(zip(I.tolist(), J.tolist())):
                    im = pic(tag, i, j)
                    if im is None: continue
                    q = (I == i) & (J == j); px = im.shape[0]; at = [px / 2 - (n[q] / size - j - 0.5) * px * tall - 0.5, (e[q] / size - i) * px - 0.5]
                    for ch in range(3): res[q, ch] = nd.map_coordinates(im[..., ch], at, order=1, mode="nearest")
            out[a:a + B, b:b + B] = res.reshape(*yy.shape, 3).round().astype(np.uint8)
    Image.fromarray(out).save(d / "ground.png", compress_level=1); (d / "ground.json").write_text(json.dumps({"box": [x0, y0, x1, y1], "m": S, "w": W, "h": H, "credit": credit, "turn_deg": round(math.degrees(math.atan2(pl.M[0, 1], pl.M[0, 0])), 3), "scale": round(math.hypot(*pl.M[0]), 5), "shift_m": pl.shift.round(2).tolist()}))
    print("  picture", W, "x", H, flush=True)


if __name__ == "__main__":
    for key in map(int, sys.argv[1:]):
        if (OUT / str(key) / "ground.png").exists(): print(key, "is there"); continue
        try: fetch(key)
        except Exception as x: print(key, "failed:", repr(x)[:300], flush=True)
