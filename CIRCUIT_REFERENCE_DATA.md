# Circuit reference data

## Miami International Autodrome, 2026 layout

- Length 5.412 km, 19 corners, corner numbers, DRS and speed trap: [FIA circuit map, 30 April 2026](https://www.fia.com/system/files/decision-document/2026_miami_event_-_circuit_map_-_miami_2026.pdf). Used for checking only, not copied.
- Road edges, painted run-off, grip strips, trees, courts: USGS NAIP Plus aerial photograph (public domain), read with `scripts/aerial.py`. Pixel 0.4 m.
- Outlines and heights of buildings, motorway levels: OpenStreetMap contributors (ODbL).
- Stadium: spires 357 ft (109 m) above the ground, 200 ft above the roof: [Hard Rock Stadium modernization](https://media.miamidolphins.com/wp-content/uploads/2016/09/Hard-Rock-Stadium-Modernization.pdf).
- Marina inside Turns 6 to 8 with ten yachts: [Motorsport.com](https://www.motorsport.com/f1/news/why-miami-gp-is-having-the-last-laugh-over-fake-marina-memes/10287584/).

### Approximations
- The photograph was taken outside the race weekend. Grandstands, yachts, yacht club, beach club, wall graphics and boards are placed by description, their exact size and place are not measured.
- Walls stand at a rule distance beyond the road or the paint.
- Where trees, bridges or the pit building hide the road, its width follows the neighbouring stretch.
- Facade details of the stadium and pit building are simplified.

## All circuits, second pass of 30 December 2026

Aerial photographs, read with `scripts/photos.py` and `scripts/photo_place.py`. Only measurements and a small picture of the ground go into the game:

| Circuits | Photograph |
|---|---|
| Austin, Indianapolis, Las Vegas, Miami, Sebring, Watkins Glen | [Aerial photograph: USGS National Agriculture Imagery Program (public domain)](https://imagery.nationalmap.gov) |
| Dijon, Le Mans Bugatti, Magny-Cours, Monte Carlo, Paul Ricard | [BD ORTHO © IGN France (Licence Ouverte 2.0)](https://geoservices.ign.fr) |
| Catalunya, Jarama, Jerez, Madring | [PNOA aerial photographs © Instituto Geográfico Nacional de España (CC BY 4.0)](https://www.ign.es) |
| Aida, Fuji, Suzuka | [Seamless photographs, Geospatial Information Authority of Japan](https://maps.gsi.go.jp) |
| Hockenheim | [© LGL Baden-Württemberg, dl-de/by-2-0](https://www.lgl-bw.de) |
| Zolder | [Orthophoto © Digitaal Vlaanderen (free reuse licence)](https://www.vlaanderen.be/digitaal-vlaanderen) |
| Mugello | [Orthophoto, Regione Toscana - Geoscopio (CC BY)](https://www502.regione.toscana.it/geoscopio) |
| Nürburgring | [© GeoBasis-DE / LVermGeoRP, dl-de/by-2-0](https://lvermgeo.rlp.de) |
| Spielberg | [Orthophoto: basemap.at (CC BY 4.0)](https://basemap.at) |
| Zandvoort | [Luchtfoto Beeldmateriaal Nederland, PDOK (CC BY 4.0)](https://www.pdok.nl) |
| Imola | [AGEA 2020 orthophoto, Regione Emilia-Romagna](https://geoportale.regione.emilia-romagna.it) |

- Mapped roads, buildings with their heights, water, woods, grandstands: OpenStreetMap contributors (ODbL), read with `scripts/aerial.py`, `scripts/parts.py` and `scripts/shapes.py`.
- Positions of the cars: recorded timing data, the same the race replays use. They prove where the road is at least that wide.
- Terrain: as before, from the public height survey named in `scripts/build_circuit.py`.
- Lengths to compare with: the official ones of today's calendar; for the past, `scripts/circuits/historic.json`.
- Heights of single landmarks: Sphere 112 m, High Roller 167.6 m, Singapore Flyer 165 m, Flame Towers 182, 165 and 161 m, Maiden Tower 29.5 m, Biosphere 62 m, tower at Austin 77 m, Pagoda 47 m, arch at Spielberg 17.5 m. Published figures or the map; the rest is listed as estimated in the accuracy report.
- Landmarks were modelled in Blender for this game. No models, pictures or measurements from other games.
