"""The halo is the same part on every car; where it stands is not."""
import importlib
import os

import base

CAR = importlib.import_module(os.environ["CAR"])
W = base.rb20("halo")
dx, dz = getattr(CAR, "HALO", (0.0, 0.0))
W.HOOP = [(r[0] + dx, r[1], r[2] + dz, *r[3:]) for r in W.HOOP]
W.PILLAR = [(r[0] + dz, r[1] + dx, r[2] + dx, *r[3:]) for r in W.PILLAR]
hoop, pillar, drawn, build = W.hoop, W.pillar, W.drawn, W.build
