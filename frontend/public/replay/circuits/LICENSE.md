# Licences for the circuit files

The files in this folder are not covered by the project's MIT licence. Each one
combines, through `scripts/build_circuit.py`:

- **Map data** (roads, pit lanes, barriers, buildings, land use):
  © OpenStreetMap contributors, available under the
  [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
  See <https://www.openstreetmap.org/copyright>. These files are a derived
  database and stay under the ODbL.
- **Track widths** for circuits that have them:
  [TUMFTM racetrack-database](https://github.com/TUMFTM/racetrack-database),
  LGPL-3.0.
- **Terrain heights:**
  [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) on AWS Open Data
  and the sources it lists.
- **Aerial photographs** for 25 circuits: road edges (22 of them), ground colours and trees here, and the pictures of the ground
  in `../places`. Each circuit file names its photograph under `credits`; the list with links is in
  [CIRCUIT_REFERENCE_DATA.md](../../../../CIRCUIT_REFERENCE_DATA.md).
- **Racing line and pit lane:** worked out from car positions published by
  [OpenF1](https://openf1.org).

The replay shows these credits under "What is real?", the game while a circuit loads.
