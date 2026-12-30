"""Metres east and north of a place, and back. On its own so tools that only measure need nothing else installed."""
import math

import numpy as np


class Geo:
    def __init__(self, lat: float, lon: float):
        self.lat, self.lon = lat, lon
        self.kx, self.ky = 111412.84 * math.cos(math.radians(lat)) - 93.5 * math.cos(3 * math.radians(lat)), 111132.92 - 559.82 * math.cos(2 * math.radians(lat))

    def enu(self, lat, lon) -> np.ndarray:
        return np.column_stack([(np.asarray(lon) - self.lon) * self.kx, (np.asarray(lat) - self.lat) * self.ky])

    def ll(self, e, n):
        return self.lat + np.asarray(n) / self.ky, self.lon + np.asarray(e) / self.kx
