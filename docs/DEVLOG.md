# Development log: racing game

Newest first. The plan and the list of finished and unfinished features are in
[GAME_ROADMAP.md](GAME_ROADMAP.md).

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
