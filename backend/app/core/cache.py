"""Tiny in-process TTL cache for expensive, slowly-changing computations.

The strategy and race-forecast endpoints re-fetch Ergast data and run thousands of Monte Carlo
sims per request; their inputs only change when a session finishes, so a
15-minute cache turns repeat dashboard loads from seconds into milliseconds.
"""
import time
from collections import OrderedDict
from functools import wraps


def ttl_cache(seconds: float = 900.0, maxsize: int = 64):
    def decorator(fn):
        store: OrderedDict = OrderedDict()

        @wraps(fn)
        def wrapper(*args, **kwargs):
            key = (args, tuple(sorted(kwargs.items())))
            now = time.monotonic()
            hit = store.get(key)
            if hit is not None and now - hit[0] < seconds:
                store.move_to_end(key)
                return hit[1]
            value = fn(*args, **kwargs)
            store[key] = (now, value)
            store.move_to_end(key)
            while len(store) > maxsize:
                store.popitem(last=False)
            return value

        wrapper.cache_clear = store.clear
        return wrapper

    return decorator
