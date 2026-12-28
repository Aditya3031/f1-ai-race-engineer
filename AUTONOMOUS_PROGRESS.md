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
| Race rules | Start lights, track limits, penalties, DRS, pit lane, tyre strategy, damage, qualifying, sprint, points |
| Online | Race server in `server/`; lobbies with codes, public lobbies, two in one team, up to 20 people, championship for two with standings, reconnection, team radio, team-mate telemetry, lap comparison |

## Measured

- Online, two players: own car predicted to within 1 cm; the other car shown within 4 cm (30 ms ping), 7 cm (100 ms), 19 cm (227 ms).
- 20 people in one race: 3.8% of one processor core, 36 KB/s to each player, 0.7 KB/s back.
- 125 to 145 pictures a second with 20 cars (High, 1600x900, RTX 3050 laptop).

## Next, in this order

1. Real crashes (asked for on 28 Dec 2026): damage by part, wings and wheels that break off, loose parts on the road, cars thrown into the air and over, damage felt in steering and speed, retirements.
2. Safety car and virtual safety car for stranded cars, pit crew at the box.
3. More detail on the car model; the generic 2026 car (CC-BY, may be published with credit) reduced and added.
4. Career for one player on the same season books (`frontend/lib/game/season.ts`), sound sliders wired to the engine, crash sounds.
5. Checks: replay after `levelHairpins`, weak graphics (Low, Intel), phone size, controller, memory, production frame rates.
6. Documents: DEVLOG, ROADMAP status table, hand-over note.

## Known bugs and gaps

- No crew is drawn at the car during a pit stop.
- No safety car.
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
# server load with 20 people in one race and four races for two
node server/build.mjs run server/test/crowd.ts 20 4 15
# types and production build
cd frontend; npx tsc --noEmit; npm run build
```
