"""Compact binary encoding of reconstructed car motion.

A chunk is gzip(header-length u32 | JSON header | streams). Every stream is
zigzag varints: positions as second differences in 2 cm steps (a car's position
changes predictably, so almost every value fits one byte), other channels as
first differences. Five minutes of a 20-car race is ~150 KB instead of the
~6.5 MB of JSON the feeds deliver. ``frontend/lib/replay/codec.ts`` reads it.
"""
from __future__ import annotations

import gzip
import json
import struct

import numpy as np

FORMAT = 1
POS_STEP_M = 0.02
RPM_STEP = 25
FLAG_BRAKE, FLAG_DRS, FLAG_MEASURED, FLAG_LOST = 16, 32, 64, 128   # low 4 bits: gear


def _varints(values: np.ndarray) -> bytes:
    v = np.asarray(values, np.int64)
    z = np.where(v >= 0, v * 2, -v * 2 - 1).astype(np.uint64)
    parts, more = [], z
    live = np.ones(len(z), bool)
    cols = []
    while live.any():
        byte = (more & np.uint64(0x7F)).astype(np.uint8)
        more = more >> np.uint64(7)
        cont = more > 0
        parts.append(np.where(cont, byte | 0x80, byte))
        cols.append(live.copy())
        live = live & cont
    if not parts:
        return b""
    m, keep = np.stack(parts, 1), np.stack(cols, 1)
    return m[keep].tobytes()


def _read_varints(buf: memoryview, pos: int, n: int) -> tuple[np.ndarray, int]:
    out = np.empty(n, np.int64)
    for i in range(n):
        shift = value = 0
        while True:
            b = buf[pos]
            pos += 1
            value |= (b & 0x7F) << shift
            if b < 0x80:
                break
            shift += 7
        out[i] = value >> 1 if not value & 1 else -((value + 1) >> 1)
    return out, pos


def _diff(q: np.ndarray, order: int) -> np.ndarray:
    for _ in range(order):
        q = np.diff(q, prepend=0)
    return q


STREAMS = (("x", 2), ("y", 2), ("speed", 1), ("throttle", 1), ("rpm", 1), ("flags", 1))


def encode(t0: float, dt: float, cars: dict[int, dict[str, np.ndarray]]) -> bytes:
    """``cars[number]`` holds x, y (m), speed (km/h), throttle (%), rpm, flags."""
    n = len(next(iter(cars.values()))["x"]) if cars else 0
    header = {"format": FORMAT, "t0": round(t0, 3), "dt": dt, "n": n, "cars": list(cars), "pos_step": POS_STEP_M, "rpm_step": RPM_STEP}
    body = []
    for car in cars.values():
        ints = {
            "x": np.round(car["x"] / POS_STEP_M),
            "y": np.round(car["y"] / POS_STEP_M),
            "speed": np.round(car["speed"]),
            "throttle": np.round(car["throttle"]),
            "rpm": np.round(car["rpm"] / RPM_STEP),
            "flags": car["flags"],
        }
        for key, order in STREAMS:
            body.append(_varints(_diff(ints[key].astype(np.int64), order)))
    head = json.dumps(header, separators=(",", ":")).encode()
    return gzip.compress(struct.pack("<I", len(head)) + head + b"".join(body), 9, mtime=0)


def decode(blob: bytes) -> tuple[dict, dict[int, dict[str, np.ndarray]]]:
    raw = memoryview(gzip.decompress(blob))
    size = struct.unpack("<I", raw[:4])[0]
    header = json.loads(bytes(raw[4 : 4 + size]))
    pos, cars = 4 + size, {}
    for number in header["cars"]:
        car = {}
        for key, order in STREAMS:
            v, pos = _read_varints(raw, pos, header["n"])
            for _ in range(order):
                v = np.cumsum(v)
            car[key] = v
        car["x"], car["y"] = car["x"] * header["pos_step"], car["y"] * header["pos_step"]
        car["rpm"] = car["rpm"] * header["rpm_step"]
        cars[number] = car
    return header, cars
