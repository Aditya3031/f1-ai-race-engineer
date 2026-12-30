"""Writes the circuits of frontend/lib/game/circuits.ts from what scripts/circuit_facts.py read.

    python scripts/circuit_table.py

scripts/circuits/<key>.json holds what was measured. The table below holds what no feed says:
names, wing level, how often it rains, how hard the road is on tyres. `grip` is set by
scripts/game/grip.ts so that lap times agree with the recorded ones.
"""
from __future__ import annotations

import gzip
import json
import math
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
    # no longer on the calendar: scripts/build_historic.py
    1001: ("Circuit de Reims-Gueux", "French Grand Prix", "France", 8, 0.1, False, 0.2, 0.9),
    1002: ("Circuit Bremgarten", "Swiss Grand Prix", "Switzerland", 13, 0.4, False, 0.3, 0.9),
    1003: ("Indianapolis Motor Speedway", "United States Grand Prix", "United States", 13, 0.35, False, 0.15, 1.0),
    1004: ("Circuit de Pedralbes", "Spanish Grand Prix", "Spain", 9, 0.3, False, 0.1, 0.9),
    1005: ("Nürburgring Nordschleife", "German Grand Prix", "Germany", 73, 0.5, False, 0.35, 1.0),
    1006: ("Rouen-Les-Essarts", "French Grand Prix", "France", 12, 0.35, False, 0.25, 0.9),
    1007: ("Autódromo Oscar y Juan Gálvez", "Argentine Grand Prix", "Argentina", 18, 0.45, False, 0.15, 1.0),
    1008: ("Aintree Motor Racing Circuit", "British Grand Prix", "Great Britain", 8, 0.4, False, 0.3, 0.9),
    1009: ("Circuito di Pescara", "Pescara Grand Prix", "Italy", 28, 0.2, False, 0.1, 0.9),
    1010: ("Circuito da Boavista", "Portuguese Grand Prix", "Portugal", 13, 0.3, False, 0.2, 0.8),
    1011: ("Circuit d'Ain-Diab", "Moroccan Grand Prix", "Morocco", 18, 0.15, False, 0.05, 0.8),
    1012: ("Circuito de Monsanto", "Portuguese Grand Prix", "Portugal", 13, 0.45, False, 0.1, 0.9),
    1013: ("Automobil-Verkehrs- und Übungs-Straße", "German Grand Prix", "Germany", 4, 0.0, False, 0.2, 0.8),
    1014: ("Sebring International Raceway", "United States Grand Prix", "United States", 17, 0.45, False, 0.15, 1.2),
    1015: ("Riverside International Raceway", "United States Grand Prix", "United States", 9, 0.45, False, 0.05, 1.1),
    1016: ("Prince George Circuit", "South African Grand Prix", "South Africa", 8, 0.4, False, 0.15, 1.0),
    1017: ("Watkins Glen International", "United States Grand Prix", "United States", 11, 0.55, False, 0.25, 1.0),
    1018: ("Circuit de Charade", "French Grand Prix", "France", 51, 0.6, False, 0.25, 1.0),
    1019: ("Kyalami Grand Prix Circuit", "South African Grand Prix", "South Africa", 16, 0.65, False, 0.2, 1.0),
    1020: ("Circuit Bugatti", "French Grand Prix", "France", 14, 0.6, False, 0.25, 1.0),
    1021: ("Brands Hatch Circuit", "British Grand Prix", "Great Britain", 9, 0.6, False, 0.3, 1.05),
    1022: ("Mosport Park", "Canadian Grand Prix", "Canada", 10, 0.5, False, 0.25, 1.05),
    1023: ("Circuit Mont-Tremblant", "Canadian Grand Prix", "Canada", 15, 0.6, False, 0.3, 1.0),
    1024: ("Circuito del Jarama", "Spanish Grand Prix", "Spain", 14, 0.8, False, 0.1, 1.0),
    1025: ("Hockenheimring", "German Grand Prix", "Germany", 17, 0.6, False, 0.25, 0.95),
    1026: ("Circuit de Montjuïc", "Spanish Grand Prix", "Spain", 12, 0.6, False, 0.1, 0.9),
    1027: ("Circuit Paul Ricard", "French Grand Prix", "France", 15, 0.45, False, 0.08, 1.1),
    1028: ("Nivelles-Baulers", "Belgian Grand Prix", "Belgium", 7, 0.5, False, 0.3, 1.0),
    1029: ("Circuit Zolder", "Belgian Grand Prix", "Belgium", 10, 0.75, False, 0.3, 0.95),
    1030: ("Scandinavian Raceway", "Swedish Grand Prix", "Sweden", 8, 0.7, False, 0.25, 1.0),
    1031: ("Dijon-Prenois", "French Grand Prix", "France", 12, 0.6, False, 0.2, 1.1),
    1033: ("Long Beach Street Circuit", "United States Grand Prix West", "United States", 12, 0.8, False, 0.05, 0.85),
    1034: ("Fuji Speedway", "Japanese Grand Prix", "Japan", 16, 0.5, False, 0.35, 1.0),
    1035: ("Autódromo do Estoril", "Portuguese Grand Prix", "Portugal", 13, 0.75, False, 0.15, 1.05),
    1036: ("Detroit Street Circuit", "Detroit Grand Prix", "United States", 17, 0.95, False, 0.2, 0.85),
    1037: ("Caesars Palace Circuit", "Caesars Palace Grand Prix", "United States", 14, 0.8, False, 0.02, 0.8),
    1038: ("Fair Park Circuit", "Dallas Grand Prix", "United States", 16, 0.9, False, 0.1, 0.9),
    1039: ("Adelaide Street Circuit", "Australian Grand Prix", "Australia", 16, 0.8, False, 0.15, 0.9),
    1040: ("Circuito de Jerez", "European Grand Prix", "Spain", 13, 0.85, False, 0.1, 1.0),
    1041: ("Phoenix Street Circuit", "United States Grand Prix", "United States", 15, 0.95, False, 0.02, 0.85),
    1042: ("Circuit de Nevers Magny-Cours", "French Grand Prix", "France", 17, 0.75, False, 0.2, 1.0),
    1043: ("TI Circuit Aida", "Pacific Grand Prix", "Japan", 13, 0.85, False, 0.25, 1.0),
    1044: ("Donington Park", "European Grand Prix", "Great Britain", 12, 0.75, False, 0.35, 1.0),
    1045: ("Istanbul Park", "Turkish Grand Prix", "Turkey", 14, 0.6, False, 0.2, 1.15),
    1046: ("Valencia Street Circuit", "European Grand Prix", "Spain", 25, 0.6, False, 0.05, 0.95),
    1047: ("Korea International Circuit", "Korean Grand Prix", "South Korea", 18, 0.6, False, 0.2, 1.05),
    1048: ("Buddh International Circuit", "Indian Grand Prix", "India", 16, 0.5, False, 0.02, 0.95),
    1049: ("Sochi Autodrom", "Russian Grand Prix", "Russia", 18, 0.55, False, 0.2, 0.8),
    1050: ("Autodromo Internazionale del Mugello", "Tuscan Grand Prix", "Italy", 15, 0.75, False, 0.12, 1.15),
    1051: ("Autódromo Internacional do Algarve", "Portuguese Grand Prix", "Portugal", 15, 0.6, False, 0.1, 0.85),
    1052: ("Nürburgring GP-Strecke", "European Grand Prix", "Germany", 15, 0.75, False, 0.35, 1.0),
}
SHOWN = {22: "Monaco", 15: "Barcelona", 12: "Sepang", 70: "Yas Marina", 10: "Albert Park",
         1001: "Reims", 1002: "Bremgarten", 1003: "Indianapolis", 1004: "Pedralbes", 1005: "Nordschleife", 1006: "Rouen", 1007: "Buenos Aires", 1008: "Aintree", 1009: "Pescara", 1010: "Boavista", 1011: "Ain-Diab", 1012: "Monsanto", 1013: "AVUS", 1014: "Sebring", 1015: "Riverside", 1016: "East London", 1017: "Watkins Glen", 1018: "Clermont-Ferrand", 1019: "Kyalami", 1020: "Le Mans Bugatti", 1021: "Brands Hatch", 1022: "Mosport", 1023: "Mont-Tremblant", 1024: "Jarama", 1025: "Hockenheim", 1026: "Montjuïc", 1027: "Paul Ricard", 1028: "Nivelles", 1029: "Zolder", 1030: "Anderstorp", 1031: "Dijon", 1033: "Long Beach", 1034: "Fuji", 1035: "Estoril", 1036: "Detroit", 1037: "Caesars Palace", 1038: "Dallas", 1039: "Adelaide", 1040: "Jerez", 1041: "Phoenix", 1042: "Magny-Cours", 1043: "Aida", 1044: "Donington", 1045: "Istanbul", 1046: "Valencia", 1047: "Yeongam", 1048: "Buddh", 1049: "Sochi", 1050: "Mugello", 1051: "Portimão", 1052: "Nürburgring"}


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
    if "poleSide" in f:                                                 # settled: the line can pass right over the middle
        return f["poleSide"]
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
    # ten boxes have to fit between the speed limit lines; in a short lane of the past at least the four teams of the game,
    # each with room to turn in behind the car that stands in the box before
    slots = 9
    if f["key"] >= 1000:
        gap = 22
        if (b - a - 90) / 9.6 < 20:
            slots = 3
    gap = min(gap, round((b - a - 90) / (slots + 0.6), 1))
    box = f["box"] if f["box"] is not None else round((a + b) / 2 - gap * slots / 2)
    box = round(max(a + 45, min(b - 35 - gap * slots, box)))
    # today's cars carry fuel for 305 km, the races of the past were up to 500 km long
    if f["key"] >= 1000:
        f["laps"] = min(f["laps"], math.ceil(305000 / f["length"]))
    return (f"  {{ key: {f['key']}, name: {q(SHOWN.get(f['key'], f['name']))}, place: {q(place)}, event: {q(event)}, country: {q(country)}, laps: {f['laps']}, gridS: {f['gridS']}, poleSide: {pole(f)}, "
            f"sectors: [{f['sectors'][0]}, {f['sectors'][1]}], drs: [{drs}], pitLimit: [{a}, {b}], box: {box}, boxGap: {gap}, wing: {wing}, start: {f['start']:g}, lights: {'true' if lights else 'false'}, "
            f"air: {f['air']}, track: {f['track']}, rain: {rain}, abrasion: {abrasion}, grip: {grip} }},")


def main() -> None:
    s = OUT.read_text(encoding="utf-8")
    grips = json.loads((DATA / "grip.json").read_text()) if (DATA / "grip.json").is_file() else {}
    rows = [row(json.loads((DATA / f"{k}.json").read_text(encoding="utf-8")), t, grips.get(str(k), 0.92 if k >= 1000 else 0.96)) for k, t in T.items() if (DATA / f"{k}.json").is_file() and "pitLength" in (DATA / f"{k}.json").read_text(encoding="utf-8")]
    head, rest = s.split("  // --- written by scripts/circuit_table.py\n")[0], "];"
    if head == s:
        head = s[: s.index("\n];\n") + 1]
    tail = s[s.index("\n];\n") + 1:]
    OUT.write_text(head + "  // --- written by scripts/circuit_table.py\n" + "\n".join(rows) + "\n" + tail, encoding="utf-8", newline="\n")
    print(len(rows), "circuits written;", "missing", [k for k in T if k < 1000 and not (DATA / f"{k}.json").is_file()])
    assert rest in tail and re.search(r"export const circuitFacts", tail)


if __name__ == "__main__":
    main()
