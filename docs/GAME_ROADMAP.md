# Racing game: audit, architecture and roadmap

The goal: two friends open the website, invite each other, pick a team and drive a race
weekend together, then carry the result into a shared championship. No download.

The existing site (forecasts, telemetry, strategy, race replays) keeps working throughout.
Progress by date is in [DEVLOG.md](DEVLOG.md). What is finished, unfinished and blocked is
[at the end of this file](#feature-status).

## 1. Audit of what exists

| Part | State (December 2026) | Verdict |
|---|---|---|
| **Site** Next.js 15, React 19, Tailwind | Landing page, dashboard, telemetry, model page, circuit lab, replay. 103 to 218 kB first load; 3D loads only when opened | Keep. The game is a new route, `/play`, loaded the same lazy way |
| **Backend** FastAPI on Vercel, SQLite/Postgres store | Forecasts, telemetry, strategy, championship model. Serverless: requests end, nothing stays in memory | Keep as it is. It cannot host a race (see section 4) |
| **3D engine** three.js, WebGL 2, own shaders | Sun and sky by date and place, floodlights, shadows near and far, ambient occlusion, reflections in the road, motion blur, depth of field, wet road, four quality levels, automatic resolution | Extend. The game shares it with the replay |
| **Circuits** Spa, Interlagos, Sakhir from map, satellite and timing data | Centre line every 2 m with height and width, pit lane, buildings, barriers, land cover, terrain | Extend: needs surfaces with grip, solid walls, a racing line, DRS zones, start and pit lines |
| **Replay motion** `lib/replay/motion.ts` | Every position is a function of recorded race time | Keep untouched. The game never feeds it, and it never feeds the game |
| **Car** built by script (`scripts/car`), three detail levels, liveries per team | Wheels, steering, suspension travel, DRS flap, brake glow, driver's hands and head move | Keep as the main car |
| **Cameras** TV director, trackside, onboard | Built around recorded action | Keep for replays; the game gets driving cameras |
| **Audio** synthesised engine, wind, tyres, crowd, rain | Driven by recorded revs and throttle | Extend with the physics' own values, plus collisions and pit sounds |
| **AI models** lap pace, tyre wear, race forecast | Trained on real races, served by the API | Used as a source for tyre behaviour and field strength in the game |
| **Tests** | 145 backend tests; no frontend unit tests; browser scripts for the replay | Add tests for physics, race rules and networking that run in Node |

### The six car files supplied for the project

Measured with `node scripts/car/inspect_glb.mjs <files>`. None contains animations, a skeleton or
named parts, and all are drawn in metres with the nose along z.

| File | Triangles | Parts | Textures | Wheels separate? | Licence and origin | Use |
|---|---|---|---|---|---|---|
| `2026_formula_1_car` | 2,169,985 | 112 | none | yes, by shape | CC-BY 4.0, Abu Saif; the author's own CAD work | **Can be published** with credit, after reduction |
| `2024_redbull_rb20` | 365,130 | 174 | 55, up to 4096 px | yes, by shape | Labelled CC-BY, but part names (`Mesh_1750.rip`, `ACFL_CAMERA`) show it was taken from a commercial game | Blocked |
| `2026_audi_r26` | 265,092 | 31 | 34 | no, fused | Same uploader; shares parts with the Ferrari below | Blocked |
| `2026_mercedes_w17` | 267,690 | 29 | 32 | no, fused | as above | Blocked |
| `2026_redbull_rb22` | 280,939 | 26 | 26 | no, fused | as above | Blocked |
| `f1-ferrari_sf26` | 272,038 | 286 | 34 | partly | CC-BY-**NC-SA**; part names in another game's file format | Blocked |

"Blocked" means the file may not go into this public repository or onto the site: the person who
uploaded it had no right to give it away. They stay on the owner's computer.

## 2. Decisions

| Question | Decision | Why |
|---|---|---|
| Renderer | WebGL 2 with three.js, no React layer in the frame loop | It is in place and measured: 66 to 97 fps at 1080p High on an RTX 3050 laptop |
| WebGPU | Not now | Every custom shader and the whole lens chain would have to be written twice, and nothing on the list needs compute shaders |
| Cascaded shadows | Two maps, as now: a sharp one around the action, a wide one for the landscape | A full cascade redraws the scene three or four times; two maps cover the same range |
| Screen-space reflections | No; the road mirrors the real scene | A mirrored view is steadier and also shows what is off screen |
| Temporal anti-aliasing | No; 4x multisampling or SMAA | It smears cars at 300 km/h |
| Physics | Own vehicle model in plain TypeScript, 240 steps a second, no physics library | A race car is four tyres and a wing. General physics engines model neither |
| Where physics runs | The same code in the browser and on the server | Needed for prediction and correction online |
| Networking | WebSocket with a small binary protocol, server decides everything | Works through every home router. Socket.IO and Colyseus add layers without removing work; WebRTC data channels are an option later if packet loss turns out to matter |
| Database for championships | Season files signed by the server and kept by both players, plus a copy on the server | Free hosts lose their disk on restart. A signature stops anybody editing results |
| Teams, drivers | The names and approximate colours the replays already use, no sponsor marks | A fan project; a commercial release would need licences. The four detailed garage cars (RB20, SF-25, MCL39, W16) do carry the real sponsor marks, traced from photographs |

## 3. Architecture

```
frontend/
  app/play/                   the game's one route
  components/game/            menus, HUD, garage, lobby (React)
  components/game/engine/     game stage: drives the shared 3D engine from simulated cars
  components/replay/engine/   shared 3D engine (world, cars, light, lens, effects, sound)
  lib/game/                   the simulation: no DOM, no three.js
    surface.ts                height, grip and walls under any point of the circuit
    car.ts  tyres.ts          vehicle, tyres, engine, aero, suspension, brakes
    collide.ts                car to wall, car to car
    line.ts  driver.ts        racing line, computer drivers
    race.ts  rules.ts         sessions, laps, penalties, pit stops, safety car, points
    weather.ts                rain, water on the road, drying line
    season.ts                 championships, points, objectives
    net.ts                    messages between browser and server
  lib/replay/                 recorded races (unchanged)
server/                       always-on game server (Node), imports lib/game
scripts/                      builders for circuits, racing lines, cars
```

**Two simulations that never mix.** A replay asks "where was car 4 at 1:02:03?" and gets a recorded
answer. The game asks "where is car 4 now, given what its driver did?" Both hand the same kind of
car description to the same renderer. Nothing in `lib/game` is imported by the replay.

**Time.** The simulation advances in fixed steps of 1/60 s, each split into four for the tyres and
springs. The screen draws between the last two steps, so 30 or 165 frames a second drive the same.

**Online.** Each player's browser runs its own car at once and sends its controls. The server runs the
whole race, sends every car's state about 30 times a second, and is the only one that counts laps,
penalties and results. The browser compares, rewinds and replays its own car when it was wrong, and
shows the others slightly in the past, between two known positions.

## 4. Hosting

Vercel cannot hold a race: its functions end after each request. The game server needs a small
machine that stays on. It runs locally for development; which provider hosts it publicly is the
owner's decision, because it needs an account in their name. Everything except online play works
without it.

## 5. Phases

Each phase ends with something to see or measure, a commit, and an entry in the log.

| Phase | Contents | Finished when |
|---|---|---|
| 1 | Audit, this document | written |
| 2 | Trackside buildings, distant ground, spectators; car files through a pipeline | before and after pictures |
| 3 | Lighting profiles for any circuit: clear, overcast, sunset, night, wet | one picture of each |
| 4 | Vehicle model | lap time, top speed, braking and cornering within a few percent of real figures; same result at any frame rate |
| 5 | Driving: controls, cameras, HUD, practice and time trial | a lap driven from the keyboard in a browser |
| 6 | Computer drivers | a full grid races without piling up; overtakes happen |
| 7 | Race rules, pit stops, penalties, strategy, safety car | a race runs from lights to results |
| 8 | Game server, protocol, prediction, reconnection | two browsers see the same race; measured error |
| 9 | Two-player team racing: lobby, invite code, ready check, teammate telemetry | a weekend finished by two clients |
| 10 | Shared championship | progress survives a restart |
| 11 | Larger grids | measured server load and bandwidth |
| 12 | Weather, audio | wet and dry lap times differ as they should |
| 13 | Career, garage, records, menus | playable from the main menu |
| 14 | Speed, loading, browsers, final checks | measured table |

## Feature status

Updated with every milestone. *Done* means it was run and checked in a browser, not that it compiles.

| Feature | Status | Notes |
|---|---|---|
| Historical race replay | Done | live since 28 December 2026 |
| Audit and roadmap | Done | |
| Trackside buildings, distant grass, spectators | Done | terraces, columns, balconies; modelled figures; clumped grass, tufts at the barriers, field pattern beyond the circuit |
| Generic 2026 car from the supplied file | Not started | moved to phase 13, with the garage: driving matters first |
| Real team cars from the supplied files | **Blocked** | licence; see the table in section 1 |
| Lighting profiles | Not started | phase 3 |
| Vehicle physics | Done | tyres, springs, wings, engine, gears, battery, brakes, driver aids; within about 1 to 4 % of real lap times; see DEVLOG |
| Driving, controls, cameras, HUD | Not started | phase 5 |
| Computer drivers | Not started | phase 6 |
| Race rules, pit stops, strategy | Not started | phase 7 |
| Online racing, co-op | Not started | phases 8 to 11 |
| Public game server | **Blocked** | needs a hosting account from the owner |
| Weather with grip, audio | Not started | phase 12 |
| Career, garage, records | Not started | phase 13 |
