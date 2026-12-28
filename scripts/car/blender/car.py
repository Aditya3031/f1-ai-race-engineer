"""The whole car, at one level of detail."""
import json
import os
from lib import *
from bodywork import bodywork
from cockpit import cockpit
from detail import details
from floor import floor, tail
from running import AF, AR, R, TF, TR, duct, suspension, wheel
from wings import HINGE, flap, front_wing, rear_wing

KEEP = os.environ.get("CAR_KEEP", "")


def keep(car):
    """The helmet of the first model: see ../keep.mjs."""
    o = json.load(open(KEEP))[car.L]
    v, n = np.array(o["pos"]).reshape(-1, 3), np.array(o["nor"]).reshape(-1, 3)
    zone, kind, weight, f = np.array(o["zone"]), np.array(o["kind"]), np.array(o["weight"]), np.array(o["idx"]).reshape(-1, 3)
    for z, k in sorted(set(zip(zone.tolist(), kind.tolist()))):
        if z != Z["helmet"]:
            continue
        q = f[(zone[f[:, 0]] == z) & (kind[f[:, 0]] == k)]
        ids = np.unique(q)
        at = -np.ones(len(v), int)
        at[ids] = np.arange(len(ids))
        p = car.add(f"keep{z}_{k}", v[ids], at[q].tolist(), z, kind=k, weight=weight[ids])
        p.normals = n[ids]


def build(level):
    car = Car(level)
    bodywork(car)
    floor(car)
    tail(car)
    front_wing(car)
    rear_wing(car)
    suspension(car)
    duct(car, True)
    duct(car, False)
    details(car)
    cockpit(car)
    if KEEP:
        keep(car)
    car.turned = outside(car.parts)
    # drawn on their own because they move: the flap opens, the wheels turn
    car.flap = Car(level)
    flap(car.flap)
    car.wheels = {"F": dict(parts=wheel(level, 0.305).parts, at=(AF, R, TF)), "R": dict(parts=wheel(level, 0.405).parts, at=(AR, R, TR))}
    return car
