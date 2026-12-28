"""The looks of the RB20's materials with the colours of each car, taken from its livery file."""
import json
import os

import base

W = base.rb20("materials")


def build():
    d = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), os.environ["CAR"] + ".json"), encoding="utf-8"))
    looks = d.get("looks", {})
    for n, v in looks.items():
        if n not in ("Paint", "Paint carbon", "Belt"):
            W.PLAIN[n] = tuple(tuple(x) if isinstance(x, list) else x for x in v)
    W.build()
    for n in ("Paint", "Paint carbon"):
        if n in looks:
            c, _, rough, coat, cr = looks[n]
            W.satin(n, tuple(c), rough, coat, cr)
