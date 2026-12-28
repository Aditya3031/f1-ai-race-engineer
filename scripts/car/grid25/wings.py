"""Front and rear wing: the RB20's layout (the rules fix most of it) with each car's own edges, measured on photographs."""
import importlib
import os

from mathutils import Matrix

import base
from kit import *

CAR = importlib.import_module(os.environ["CAR"])
W = base.rb20("wings")


def shifted(rows, moves):
    """moves: which edge ("lead", "trail") -> [(y, dx, dz)] in centimetres"""
    out = [list(r) for r in rows]
    for edge, m in moves.items():
        m = np.array(m, float)
        c = 1 if edge == "lead" else 3
        for r in out:
            r[c] += float(np.interp(r[0], m[:, 0], m[:, 1]))
            r[c + 1] += float(np.interp(r[0], m[:, 0], m[:, 2]))
    return [tuple(r) for r in out]


for i, m in getattr(CAR, "FRONT_WING", {}).items():
    W.FW[i] = shifted(W.FW[i], m)
for n in ("RW_MAIN", "RW_FLAP", "RW_SIDE"):
    if hasattr(CAR, n):
        setattr(W, n, getattr(CAR, n))
if hasattr(CAR, "RW_SIDE_POINTS"):
    W.RW_SIDE = Curve(CAR.RW_SIDE_POINTS)
RW_SIDE = W.RW_SIDE


def build():
    old = set(bpy.data.objects)
    W.build()
    dx, dz = getattr(CAR, "BEAM", (0, 0))  # the small wings over the diffuser
    for o in set(bpy.data.objects) - old:
        if o.name.startswith("Beam wing"):
            o.data.transform(Matrix.Translation((dx, 0, dz)))
