"""The RB20's way of laying paint and marks on a car, plus parts painted by face: a wing white on top and bare carbon below."""
import json

import base
import bmesh
from kit import *

W = base.rb20("livery")


def faces(e):
    """e: on, paint, y (from, to: cut across there), x and z (from, to), up (only faces looking upwards),
    outward (only faces that look away from the side of the car: outward share of the normal below this)"""
    for o in list(bpy.data.objects):
        if o.type != "MESH" or not any(o.name == k or (k.endswith("*") and o.name.startswith(k[:-1])) for k in e["on"]):
            continue
        b = bmesh.new()
        b.from_mesh(o.data)
        M = np.array(o.matrix_world)
        for a in e.get("y", ()):
            bmesh.ops.bisect_plane(b, geom=b.verts[:] + b.edges[:] + b.faces[:], plane_co=(0, a - M[1, 3], 0), plane_no=(0, 1, 0), dist=1e-6)
        for a in e.get("x", ()):
            bmesh.ops.bisect_plane(b, geom=b.verts[:] + b.edges[:] + b.faces[:], plane_co=(a - M[0, 3], 0, 0), plane_no=(1, 0, 0), dist=1e-6)
        b.normal_update()
        k = len(o.data.materials)
        o.data.materials.append(mat(e["paint"]))
        y0, y1 = e.get("y", (-9, 9))
        x0, x1 = e.get("x", (-9, 9))
        z0, z1 = e.get("z", (-9, 9))
        for f in b.faces:
            c = f.calc_center_median()
            if not (x0 <= c.x + M[0, 3] <= x1 and z0 <= c.z + M[2, 3] <= z1) or ("outward" in e and f.normal.y * (1 if c.y + M[1, 3] > 0 else -1) >= e["outward"]):
                continue
            if y0 <= c.y + M[1, 3] <= y1 and (not e.get("up") or f.normal.z > e.get("least", 0.02)):
                f.material_index = k
        b.to_mesh(o.data)
        b.free()


def build(path, groups=("paint", "marks", "number")):
    d = json.load(open(path, encoding="utf-8"))
    W.build(path, groups)  # also gives each part its base paint, so the faces come after it
    for e in d.get("faces", []):
        faces(e)
