# Development log: racing game

Newest first. The plan and the list of finished and unfinished features are in
[GAME_ROADMAP.md](GAME_ROADMAP.md).

## 28 December 2026: phase 4, the car's physics

- New folder `frontend/lib/game`: the simulation, without any drawing or browser code, so the same
  files will run on the game server. `track.ts` (height, slope, surface and walls under any point,
  from the same circuit model the scene uses), `line.ts` (racing line and kerbs), `tyres.ts`,
  `car.ts`, `collide.ts`, `driver.ts` (a computer driver using the player's controls), `loop.ts`.
- The car: four tyres with one grip curve for braking and cornering together, load sensitivity,
  temperature (surface and inside), wear, water; springs, dampers and anti-roll bars; downforce and
  drag that depend on wing level, DRS and damage; engine with eight gears, limited-slip
  differential, battery; brakes with heat; traction control, ABS, stability and steering help.
  60 ticks a second, four steps each, whatever the picture does.
- `scripts/game/circuit_facts.ts` reads grid slots, timing lines, DRS zones and pit speed limit
  lines out of the recorded races.
- Checked by `node server/build.mjs test physics`: 0 to 100 km/h in 2.8 s, 0 to 200 in 5.1 s, 200 to
  0 in 62 m; laps on soft tyres without DRS of 91.0 s at Sakhir, 105.0 s at Spa and 70.9 s at
  Interlagos (pole positions of 2025 with DRS: 89.8, 100.6 and 69.5 s); 10 kg of fuel cost 0.28 s a
  lap; identical results at 20, 37, 60, 144 and 240 frames a second.
- Each circuit has one grip figure set so that lap times come out right (Sakhir 0.935, Spa 1,
  Interlagos 0.96). Tyre data is not public, so tyre numbers are fitted, not measured.

## 28 December 2026: phase 2, scenery

- Large buildings beside the road are now built floor by floor (`houses.ts`): set-back windows,
  terraces, columns, balustrades, people. The plain grey block at Interlagos was one mapped building
  drawn as a box.
- Spectators are modelled figures baked into two small sheets by `scripts/bake_people.py` (0.4 MB),
  lit by the scene's own light, standing in groups along the fences, with shadows.
- Grass shows clumps, mown strips, long tufts at the foot of the barriers, and a field pattern
  beyond the circuit.
- Barrier tracing moved to `lib/replay/barriers.ts`, free of drawing code, so the game's collision
  walls and the barriers on screen come from the same place.
- The supplied 2026 car file is moved to the garage phase.
- Next: a car that can be driven.

## 28 December 2026: phase 1, audit

- Read the whole project and wrote the roadmap: what stays, what is extended, how the game and the
  replay stay apart.
- Wrote `scripts/car/inspect_glb.mjs` and measured the six supplied car files. One can be published;
  five cannot, because they come from commercial games.
- Next: phase 2, the weakest looking parts of the scenery.
