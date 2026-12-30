# Progress checkpoint

Read this first to continue the work. Kept up to date after every milestone.

- **Branch:** `race-replay-3d`. State of every part: [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md).
- **Live site:** the branch `main`. Pushing to it publishes. The owner wants finished, tested game changes published without being asked (30 December 2026).
- **Waits for the owner:** accounts, paid hosting (the race server), payment.
- **Design and phases:** [docs/GAME_ROADMAP.md](docs/GAME_ROADMAP.md). **History and measurements:** [docs/DEVLOG.md](docs/DEVLOG.md).

## Circuits

All 77 went through a second pass on 30 December 2026: the road measured on official aerial photographs where a free one exists (22), otherwise set on the mapped road; ground, paint and trees from the photograph; water, woods and buildings from the map; landmarks built in Blender for 19. What is measured and what is not, circuit by circuit: [CIRCUIT_ACCURACY_REPORT.md](CIRCUIT_ACCURACY_REPORT.md); sources: [CIRCUIT_REFERENCE_DATA.md](CIRCUIT_REFERENCE_DATA.md).

Order of the scripts for one circuit:

1. `scripts/build_circuit.py` or, for the past, `scripts/build_historic.py`: the raw circuit.
2. `scripts/photos.py KEY`, then `scripts/photo_place.py KEY`; without a photograph `scripts/parts.py KEY`. `photo_place.py KEY --dry --edges out.npz` only measures the road's edges.
3. `scripts/refit_facts.py COMMIT`: carries grid, sector lines and DRS zones over from the roads of that commit, and writes the table of the game.
4. `node server/build.mjs run scripts/game/outlines.ts`: the little maps of the menu.
5. `pitway.ts`, `ledges.ts` and `race.ts` in `scripts/game` for the changed circuits.

The Blender scenes and the photographs are kept outside the repository. Miami was approved by the owner and stays as it is; the others wait for a look by a person.

## Works now (checked by running it)

| Part | State |
| --- | --- |
| Race replays (`/replay`) | Works; three real races. Needs one more look after the hairpin levelling (see open points) |
| Driving (`/play`) | Own physics at a fixed 60 steps a second, keyboard, controller, wheel, driving help in three levels or each kind on its own |
| Car mechanics (30 December 2026) | Downforce changes with ride height and sideways sliding; another car's wake takes more from the front; anti-lock keeps the rear from overtaking the front; dampers softer on fast blows; the inner front wheel turns more; differential and engine braking adjustable while driving; the engine heats up in traffic or with broken side pods and loses power; 3 % less grip off the racing line; vibration from what the car does (not yet tried with a real controller). Second round the same day: wind with gusts (none in time trial; computer drivers plan for it, and it blows the slipstream aside), tyre pressure following tyre heat, camber, brake wear, a gearbox that suffers from rear hits and from changing down too early, rubber on the line and crumbs beside it. Tests: `server/test/mechanics.test.ts`. Not simulated: a choice of tyre pressures or camber, different kinds of concrete and paint, red flags, formation lap |
| Car mechanics, third round (30 December 2026) | Wheels with their own mass, suspension geometry, three heat zones across a tyre, side force that builds up over the road, turbo, crankshaft inertia, seamless upshifts, oil and battery temperature, brake pressure, brake-by-wire, front wing, floor and rear wing apart, air density by height above the sea. List and limits: [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) |
| Sound (30 December 2026) | Made live in the audio thread (`frontend/public/sound/car.js`), no recordings: every firing of a 90 degree V6 with uneven intervals, pipes, turbine, turbo shaft, electric motor, gears, cut at gear changes, crackle off the throttle; the way to the ear with delay (so a passing car's pitch falls), distance and tunnel echo; tyres, wheelspin, kerb teeth, gravel, grass, flat spots, floor, wind, rain, spray, knocks, wheel guns, crowd. Tone compared with free recordings of V6 turbo cars from 1986 and 1988 (Wikimedia Commons); no free recording of a 2025 car was found, so gear teeth, turbo speed and the motor's whine are estimates. Measure with `scripts/sound/render.mjs` |
| Main menu, garage view, settings | Works |
| Your own car files | Garage → Car → "Open a car file": a .glb stays on the computer; wheels, steering wheel, driver, cameras and shading are worked out from its shape. Six different files tried |
| Opponents | 19 computer drivers that race, overtake, defend, stop for tyres and react to rain |
| Race rules | Start lights, track limits, penalties, DRS, pit lane, tyre strategy, qualifying, sprint, points |
| Crashes | Damage by part (each half of the front wing, nose, rear wing, four suspensions, floor, engine), parts that break off and lie on the road, punctures from debris, cars thrown into the air and over, a crash camera, retirements. Computer drivers steer around debris and wrecks; badly bent cars retire in their garage. The same crash on every screen online. Your own car files break apart too |
| Turning back time | Hold F: everything runs backwards for up to 25 seconds, let go and it goes on from there exactly as it was. Unlimited, three times or off; such a lap sets no record; never online |
| Instant replay | Key G after a crash, "See the last seconds again" in the pause menu, "Watch the highlights" on the result screen: the last seconds are driven again with the recorded controls, seen from trackside, close-up and on-board cameras in slow motion; afterwards the race goes on exactly where it was. Not online |
| Tyre marks | Locked, sliding and spinning tyres leave black marks, wheels cut ruts into sand and grass, bare corners scratch the road |
| Ghost car | In time trial and practice a see-through car drives the player's own best lap (kept in the browser, dry and wet apart) or the computer's lap, with the gap to it on the clock |
| Starts | Revs follow the throttle on the grid, computer drivers react after 0.2 to 0.5 s and some spin their wheels. Without help the brake holds the car: letting go before the lights go out costs 5 seconds, and the throttle decides how well one gets away |
| Race control | Yellow flags, virtual safety car, a real safety car that leads the field and lets it go again; breakdowns and driver mistakes; the same on every screen online |
| Pit crew | 22 modelled people with a real skeleton: jacks, wheel guns, old wheels off, new wheels on, a new nose, tape on a torn side, a release light. Wrecked computer cars are rolled into their garage (where they end up has not been checked in a picture yet) |
| Car model | Drawn in Blender by the scripts in `scripts/car/blender`: modelled cockpit with a working display and shift lights, a driver whose arms follow the wheel, exhaust with heat colours, rain light made of single lamps, wings that break off. 264,000 triangles close up, 6,000 far away, 710 kB to load |
| Online | Race server in `server/`; lobbies with codes, public lobbies, two in one team, up to 20 people, championship for two with standings, reconnection, team radio, team-mate telemetry, lap comparison |

## Measured

- Online, two players: own car predicted to within 1 cm; the other car shown within 4 cm (30 ms ping), 7 cm (100 ms), 19 cm (227 ms).
- 20 people in one race: 3.8% of one processor core, 36 KB/s to each player, 0.7 KB/s back.
- 125 to 145 pictures a second with 20 cars (High, 1600x900, RTX 3050 laptop); 143 in a crash with parts flying.
- An online crash: broken parts lie within 0 to 4 cm of where the server has them on both screens, the crashing car itself within 3 cm (middle value while it tumbles).
- 20 computer cars, 4 to 5 laps with full damage: 0 to 3 light touches a race, nothing broken. Seven pieces of debris on the racing line: 30 broken parts over three circuits before the drivers looked out for them, 3 after.
- Safety car with 20 computer cars, 6 laps, one car left on the road: seen leading the field at Sakhir and Interlagos, no contact; at Spa only yellow flags and the virtual safety car came up in the test races. Online: 5 cm from where the server has it.
- Pit crew: ready 4.8 s after the call; hands and feet within 7 cm of what they hold while walking, about 1 cm at work; 145 pictures a second during a stop (High).
- Turning back time: 0.6 to 1 ms for each note of the race (five a second, 20 cars), 0.2 to 0.4 ms to put one back; the next 15 seconds are identical to the first time.
- The computer's ghost lap is worked out in 0.1 to 0.2 s while loading; a saved lap takes 19 to 29 KB.
- Speed four seconds after the lights without help: 124 km/h with 30 % throttle, 153 with 45 %, 119 with 60 %, 102 with full throttle; launch control 149.
- Tests (28 Dec 2026): online 8 of 8, fair play 6 of 6, championship 2 of 2, physics 6 of 6, rewind 2 of 2, start 5 of 5, replay 1 of 1.
- Finished copy, Ultra, 20 cars at Interlagos in the evening, 1600x900: 85 pictures a second on the start straight, longest gap 42 ms.

## Car in Blender (current phase; no game features until it is finished)

- **First car: Red Bull RB20, car 1, Austria 2024.** Code in `scripts/car/rb20`, report in [docs/cars/rb20/QUALITY_REPORT.md](docs/cars/rb20/QUALITY_REPORT.md), audit in [docs/cars/AUDIT.md](docs/cars/AUDIT.md).
- Geometry: complete (3.9 million triangles). Livery: complete apart from the small signs named in the report. Materials: complete, procedural. Ten studio pictures, editable .blend and three game versions: in `cars/rb20` beside the repository.
- Texture status: the far game version has one baked 4096 px sheet; the nearer ones have plain materials and no carbon weave. Next task: the known differences in the report (floor channel, valley floor, chassis width at the front), then bake the weave, then a version of about 10,000 triangles for cars far away.
- After that: the next car.
- The mark placements (`scripts/car/rb20/marks`) need the reference photographs and solved cameras, which are not in the repository; their result, `livery.json`, is.

## Next, in this order

1. What the owner says after the playtest of 28 Dec 2026 (finished copy on port 3012).
2. Tyre barriers that give way. The physics is written (`cushions()` in `frontend/lib/game/collide.ts`, `padsOf()` in `frontend/lib/replay/barriers.ts`) but switched off: a session has to hand every car the same `dents` map, note it for rewind and send it online. The drawing (single stacks and blocks that move) is still to do.
3. The owner's brief of 28 Dec 2026: ten team cars of their own in Blender, one after the other, each with its real shape, livery, sponsors, numbers and driver details, compared with photos before the next one starts. For each: collect references, model, UV, livery, materials, renders from all sides, three levels of detail, .glb, into the game, a progress file. Order: Red Bull RB20 (2024, changed from RB21 because of the better references), then McLaren MCL39, Ferrari SF-25, Mercedes W16, Aston Martin AMR25, Alpine A525, Williams FW47, Racing Bulls VCARB 02, Haas VF-25, Kick Sauber C45. Never call a car exact where it has not been compared with references. Team and sponsor marks belong to their owners: ask before publishing them.
4. Controller vibration tried with a real controller; sound judged by a person.
5. The generic 2026 car (CC-BY, may be published with credit) reduced and added to the garage; career for one player on the same season books (`frontend/lib/game/season.ts`).
6. Checks: replay after `levelHairpins` and the moved pit boxes, weak graphics (Low, Intel), phone size, controller, memory, production frame rates.
7. Documents: DEVLOG, ROADMAP status table, hand-over note.

## Known bugs and gaps

- Races under 15 laps: when the leader is not close to the pit exit, the safety car stays virtual.
- Computer cars do not always avoid a car that is slowing down with a dead engine (6 contacts at Spa with 3.5 times the usual breakdowns).
- A car with a dead engine often stops half on the road instead of clear of it.
- Online play needs the race server to be reachable. It runs on this computer; a public one needs a hosting account from the owner (`NEXT_PUBLIC_GAME_SERVER` then points to it).

## Commands

```powershell
# website for development, then open http://localhost:3011/play
cd frontend; npm run dev -- -p 3011
# race server for online play on this computer (port 3020)
cd server; npm install; npm run dev
# tests: physics, online, fair play, championship, rewind, replay, start
node server/build.mjs test physics
node server/build.mjs test online
node server/build.mjs test fair
node server/build.mjs test season
node server/build.mjs test rewind
node server/build.mjs test replay
node server/build.mjs test start
# a race without pictures: circuit (7, 14, 63), laps, cars, level, seed, rain
node server/build.mjs run scripts/game/race.ts 63 5 20
# what different crashes do to a car
node server/build.mjs run scripts/game/crash.ts 63
# server load with 20 people in one race and four races for two
node server/build.mjs run server/test/crowd.ts 20 4 15
# types and production build
cd frontend; npx tsc --noEmit; npm run build
```
