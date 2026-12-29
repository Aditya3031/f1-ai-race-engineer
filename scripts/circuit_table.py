"""Writes the circuits of frontend/lib/game/circuits.ts from what scripts/circuit_facts.py read.

    python scripts/circuit_table.py

scripts/circuits/<key>.json holds what was measured. The table below holds what no feed says:
names, wing level, how often it rains, how hard the road is on tyres. `grip` is set by
scripts/game/grip.ts so that lap times agree with the recorded ones.
"""
from __future__ import annotations

import gzip
import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
DATA, OUT = REPO / "scripts" / "circuits", REPO / "frontend" / "lib" / "game" / "circuits.ts"

# key: place, event, country, turns, wing 0 (Monza) .. 1 (Monaco), run under lights, rain, abrasion
T = {
    10: ("Albert Park Circuit", "Australian Grand Prix", "Australia", 14, 0.65, False, 0.2, 0.95),
    49: ("Shanghai International Circuit", "Chinese Grand Prix", "China", 16, 0.6, False, 0.2, 1.1),
    46: ("Suzuka International Racing Course", "Japanese Grand Prix", "Japan", 18, 0.7, False, 0.25, 1.3),
    149: ("Jeddah Corniche Circuit", "Saudi Arabian Grand Prix", "Saudi Arabia", 27, 0.3, True, 0.0, 0.85),
    151: ("Miami International Autodrome", "Miami Grand Prix", "Miami", 19, 0.4, False, 0.2, 0.9),
    6: ("Autodromo Enzo e Dino Ferrari", "Emilia-Romagna Grand Prix", "Imola", 19, 0.65, False, 0.2, 0.95),
    22: ("Circuit de Monaco", "Monaco Grand Prix", "Monaco", 19, 1.0, False, 0.2, 0.7),
    15: ("Circuit de Barcelona-Catalunya", "Spanish Grand Prix", "Spain", 14, 0.75, False, 0.1, 1.25),
    23: ("Circuit Gilles Villeneuve", "Canadian Grand Prix", "Canada", 14, 0.3, False, 0.3, 0.8),
    19: ("Red Bull Ring", "Austrian Grand Prix", "Austria", 10, 0.5, False, 0.25, 0.95),
    2: ("Silverstone Circuit", "British Grand Prix", "Great Britain", 18, 0.6, False, 0.3, 1.2),
    4: ("Hungaroring", "Hungarian Grand Prix", "Hungary", 14, 0.95, False, 0.2, 1.0),
    55: ("Circuit Zandvoort", "Dutch Grand Prix", "Netherlands", 14, 0.9, False, 0.3, 1.1),
    39: ("Autodromo Nazionale Monza", "Italian Grand Prix", "Italy", 11, 0.0, False, 0.12, 0.9),
    144: ("Baku City Circuit", "Azerbaijan Grand Prix", "Azerbaijan", 20, 0.15, False, 0.05, 0.75),
    61: ("Marina Bay Street Circuit", "Singapore Grand Prix", "Singapore", 19, 0.95, True, 0.3, 0.9),
    12: ("Sepang International Circuit", "Malaysian Grand Prix", "Malaysia", 15, 0.6, False, 0.45, 1.2),
    9: ("Circuit of the Americas", "United States Grand Prix", "Austin", 20, 0.65, False, 0.15, 1.1),
    65: ("Autódromo Hermanos Rodríguez", "Mexico City Grand Prix", "Mexico", 17, 0.9, False, 0.1, 0.8),
    152: ("Las Vegas Strip Circuit", "Las Vegas Grand Prix", "Las Vegas", 17, 0.05, True, 0.02, 0.7),
    150: ("Lusail International Circuit", "Qatar Grand Prix", "Qatar", 16, 0.7, True, 0.0, 1.25),
    70: ("Yas Marina Circuit", "Abu Dhabi Grand Prix", "Abu Dhabi", 16, 0.6, True, 0.0, 0.9),
    153: ("Madring", "Spanish Grand Prix", "Madrid", 22, 0.6, False, 0.08, 0.9),
}
SHOWN = {22: "Monaco", 15: "Barcelona", 12: "Sepang", 70: "Yas Marina", 10: "Albert Park"}


def detect(f: dict, at: float) -> int:
    """The detection point: the braking zone of the corner before the straight."""
    v, n, L = f["fast"], len(f["fast"]), f["length"]
    i = int(at / L * n)
    k, low = i, 999
    for j in range(8, 90):                                  # back to the slowest point of the last corner
        q = v[(i - j) % n]
        if q < low:
            k, low = i - j, q
        elif q > low + 25:
            break
    return round((k * L / n - 90) % L)


def straights(f: dict) -> list[list[int]]:
    """The cars of 2026 have no DRS: the zones go on the two longest straights, from 130 m after the corner to where cars brake."""
    v, n, L = f["fast"], len(f["fast"]), f["length"]
    k0, runs, run = v.index(min(v)), [], None
    for j in range(n + 1):
        q = v[(k0 + j) % n]
        up = j < n and q > 215 and v[(k0 + j + 2) % n] >= q - 9
        if up and run is None:
            run = j
        elif not up and run is not None:
            runs.append((j - run, run, j))
            run = None
    at = lambda j: round((k0 + j) % n * L / n)  # noqa: E731
    return sorted([at(a + 5), at(b)] for _, a, b in sorted(runs)[-2:])


def pole(f: dict) -> int:
    """Pole stands on the racing line: which side of the middle that is, +1 left."""
    c = json.loads(gzip.decompress((REPO / "frontend/public/replay/circuits" / f"{f['key']}.json.gz").read_bytes()))
    p, q = (list(zip(c[k][::2], c[k][1::2])) for k in ("centre_cm", "line_cm"))
    i = int(f["gridS"] / f["length"] * len(p)) % len(p)
    (x, y), (u, w) = p[i], p[(i + 3) % len(p)]
    a, b = min(q, key=lambda r: (r[0] - x) ** 2 + (r[1] - y) ** 2)
    return 1 if (u - x) * (b - y) - (w - y) * (a - x) >= 0 else -1


def row(f: dict, t: tuple, grip: float) -> str:
    place, event, country, _, wing, lights, rain, abrasion = t
    q = lambda s: json.dumps(s, ensure_ascii=False)  # noqa: E731
    f["drs"] = f["drs"] or straights(f)
    drs = ", ".join(f"{{ detect: {detect(f, a)}, from: {a}, to: {b} }}" for a, b in f["drs"])
    gap = f.get("boxGap") or 22
    # nobody stopped in the minutes looked at: the limit lines go round the boxes
    mid = f["pitLength"] / 2
    first = f["box"] if f["box"] is not None else mid - 4.5 * gap
    a, b = f["pitLimit"] or (round(max(10, first - 60)), round(min(f["pitLength"] - 10, first + 9 * gap + 60)))
    a, b = max(a, 5), min(b, round(f["pitLength"] - 40))
    # ten boxes have to fit between the speed limit lines
    gap = min(gap, round((b - a - 90) / 9.6, 1))
    box = f["box"] if f["box"] is not None else round((a + b) / 2 - gap * 4.5)
    box = round(max(a + 45, min(b - 35 - gap * 9, box)))
    return (f"  {{ key: {f['key']}, name: {q(SHOWN.get(f['key'], f['name']))}, place: {q(place)}, event: {q(event)}, country: {q(country)}, laps: {f['laps']}, gridS: {f['gridS']}, poleSide: {pole(f)}, "
            f"sectors: [{f['sectors'][0]}, {f['sectors'][1]}], drs: [{drs}], pitLimit: [{a}, {b}], box: {box}, boxGap: {gap}, wing: {wing}, start: {f['start']:g}, lights: {'true' if lights else 'false'}, "
            f"air: {f['air']}, track: {f['track']}, rain: {rain}, abrasion: {abrasion}, grip: {grip} }},")


def main() -> None:
    s = OUT.read_text(encoding="utf-8")
    grips = json.loads((DATA / "grip.json").read_text()) if (DATA / "grip.json").is_file() else {}
    rows = [row(json.loads((DATA / f"{k}.json").read_text(encoding="utf-8")), t, grips.get(str(k), 0.96)) for k, t in T.items() if (DATA / f"{k}.json").is_file() and "pitLength" in (DATA / f"{k}.json").read_text(encoding="utf-8")]
    head, rest = s.split("  // --- written by scripts/circuit_table.py\n")[0], "];"
    if head == s:
        head = s[: s.index("\n];\n") + 1]
    tail = s[s.index("\n];\n") + 1:]
    OUT.write_text(head + "  // --- written by scripts/circuit_table.py\n" + "\n".join(rows) + "\n" + tail, encoding="utf-8", newline="\n")
    print(len(rows), "circuits written;", "missing", [k for k in T if not (DATA / f"{k}.json").is_file()])
    assert rest in tail and re.search(r"export const circuitFacts", tail)


if __name__ == "__main__":
    main()
