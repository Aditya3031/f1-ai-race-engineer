# Progress checkpoint

Read this first to continue the work. Kept up to date after every milestone.

- **Branch:** `race-replay-3d` (all work is committed there; nothing newer than `504d806` is published)
- **Live site:** `504d806`. Pushing to `main` publishes, so it needs the owner's yes.
- **Waits for the owner, do not start alone** (decided 28 Dec 2026): publishing, hosting the race server, anything with accounts or payment. Building and testing on this computer goes on.
- **Design and phases:** [docs/GAME_ROADMAP.md](docs/GAME_ROADMAP.md). **History and measurements:** [docs/DEVLOG.md](docs/DEVLOG.md).

## Works now (checked by running it)

| Part | State |
| --- | --- |
| Race replays (`/replay`) | Works; three real races. Needs one more look after the hairpin levelling (see open points) |
| Driving (`/play`) | Own physics at a fixed 60 steps a second, keyboard, controller, wheel, driving help in three levels |
| Main menu, garage view, settings | Works |
| Your own car files | Garage → Car → "Open a car file": a .glb stays on the computer; wheels, steering wheel, driver, cameras and shading are worked out from its shape. Six different files tried |
| Opponents | 19 computer drivers that race, overtake, defend, stop for tyres and react to rain |
| Race rules | Start lights, track limits, penalties, DRS, pit lane, tyre strategy, qualifying, sprint, points |
| Crashes | Damage by part (each half of the front wing, nose, rear wing, four suspensions, floor, engine), parts that break off and lie on the road, punctures from debris, cars thrown into the air and over, a crash camera, retirements. Computer drivers steer around debris and wrecks; badly bent cars retire in their garage. The same crash on every screen online. Your own car files break apart too |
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
- Tests (28 Dec 2026): online 8 of 8, fair play 6 of 6, championship 2 of 2, physics 6 of 6.

## Next, in this order

1. The generic 2026 car (CC-BY, may be published with credit) reduced and added to the garage; drivers' names on the cars.
2. Mechanics still missing: rewinding a mistake, tyre marks on the road, a ghost of the best lap, jump starts.
3. Career for one player on the same season books (`frontend/lib/game/season.ts`), sound sliders wired to the engine, crash sounds.
4. Checks: replay after `levelHairpins` and the moved pit boxes, weak graphics (Low, Intel), phone size, controller, memory, production frame rates.
5. Documents: DEVLOG, ROADMAP status table, hand-over note.

## Known bugs and gaps

- Races under 15 laps: when the leader is not close to the pit exit, the safety car stays virtual.
- Computer cars do not always avoid a car that is slowing down with a dead engine (6 contacts at Spa with 3.5 times the usual breakdowns).
- A car with a dead engine often stops half on the road instead of clear of it.
- Sound sliders in Settings are saved but do not change anything yet.
- Online play needs the race server to be reachable. It runs on this computer; a public one needs a hosting account from the owner (`NEXT_PUBLIC_GAME_SERVER` then points to it).

## Commands

```powershell
# website for development, then open http://localhost:3011/play
cd frontend; npm run dev -- -p 3011
# race server for online play on this computer (port 3020)
cd server; npm install; npm run dev
# tests: physics, online, fair play, championship
node server/build.mjs test physics
node server/build.mjs test online
node server/build.mjs test fair
node server/build.mjs test season
# a race without pictures: circuit (7, 14, 63), laps, cars, level, seed, rain
node server/build.mjs run scripts/game/race.ts 63 5 20
# what different crashes do to a car
node server/build.mjs run scripts/game/crash.ts 63
# server load with 20 people in one race and four races for two
node server/build.mjs run server/test/crowd.ts 20 4 15
# types and production build
cd frontend; npx tsc --noEmit; npm run build
```
