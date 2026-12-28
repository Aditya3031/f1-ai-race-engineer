"""Suspension: the RB20's corners with each car's own arms."""
import importlib
import os

import base

CAR = importlib.import_module(os.environ["CAR"])
W = base.rb20("suspension")
for n in ("FRONT", "REAR"):
    d = getattr(W, n)
    for k, v in getattr(CAR, "ARMS_" + n, {}).items():
        d.pop(k, None) if v is None else d.update({k: v})


def build():
    W.build()
