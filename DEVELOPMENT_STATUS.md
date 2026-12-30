# Development status: Formula 1 simulation overhaul

Last updated: 30 December 2026. Branch `race-replay-3d`. Online play on the live site still needs a hosted race server.

"Done" means tested, by an automatic test or by measuring it, and where it can be seen also looked at in the running game.
Everything else is listed as unfinished.

## Circuits (30 December 2026)

77 circuits: today's calendar and every place that has held a world championship race since 1950. Each was driven for two laps
and raced for ten laps by eight cars with pit stops; the Nordschleife and Pescara, five and six minutes a lap, were driven one lap and not raced.
`scripts/game/pitway.ts` looks for walls in the way through the pits, `scripts/game/ledges.ts` for steps in the ground.

Second pass the same day. Done: roads on their mapped or photographed place, edges and widths measured on aerial photographs for
22 circuits, ground colours, run-off paint and trees from them, water, woods and buildings from the map, houses with windows in
the towns, landmarks for 19 circuits. Grid, sector lines and DRS zones were moved onto the new roads.
What remains assumed is listed circuit by circuit in [CIRCUIT_ACCURACY_REPORT.md](CIRCUIT_ACCURACY_REPORT.md): 45 circuits have an
assumed width, circuits of the past are traced from maps, no road has banking.

Old faults these checks found, in circuits already published as well:

| Fault | State |
|---|---|
| Monaco: a wall across the pit lane, and a drop of 60 cm in it; a car stuck there held up everybody for good | Fixed |
| Ledges up to a metre high beside pit lanes, which threw cars into the air | Fixed at the lanes; steep banks beside some roads remain |
| Barriers on the map that cross the road left their ends pointing at the cars (Sochi) | Fixed: a gate, open on race days |
| Cars left the pits at full speed into the next corner | Fixed |
| Boxes so close together that one car hit the next | Fixed on the circuits of the past |

Less exact than the rest:

- Traced along today's roads or today's layout: Reims, Boavista, the south of Bremgarten, Sebring, Kyalami, Jarama, Le Mans, Hockenheim, Pescara; the Nordschleife without its old south turn.
- From old drawings, because the road is gone: the far half of Aintree, Riverside, Caesars Palace, Dallas, part of Detroit. AVUS has no banking. Monsanto is 8 % short.
- Modelled: many pit lanes and roadside trees of the past circuits.

Open: computer drivers still touch now and then in hairpins and chicanes (Montreal: 5 contacts in five races).
Rarely, a player who comes back into an online race sees the own car almost a metre off for a moment; the version before does the same.

## Steering and cameras (30 December 2026)

| Change | Measured |
|---|---|
| Tyres answer the steering sooner, steering help reworked (medium help, simulated keyboard driver) | Distance from the line 1.37 to 0.87 m, time off the road 3.57 to 1.76 s a lap, laps with a wall hit 6 to 3 of 32, lap 103.8 to 100.7 s |
| Calmer on-board cameras (T-cam, cockpit, nose) | Shaking in pitch and roll less than half as strong at Sakhir and Pescara |
| Chase cameras | About as calm as before |

Not checked: how it feels to a person, with keys, controller or wheel.

## Why computer drivers crashed (30 December 2026)

| Fault | State |
|---|---|
| Baku: the two directions of the shore avenue lay on top of each other for 350 m, cars met head on | Fixed: side by side with a barrier between |
| A step of 5 to 13 cm in the road just after the finish line at Spielberg, Austin, Sakhir, Monaco and three past circuits, which threw cars into a spin | Fixed |
| The line passed 65 cm from walls, and did not know about pit walls | Fixed: 70 cm more room; Monaco 0.6 s a lap slower for computer drivers, others less |
| Suzuka: a dip of 1.5 m on the bridge | Fixed |
| Cliffs of 6 to 18 cm (up to 36 cm for a wheel) on the inside of hairpins at Spielberg, Austin, Spa-Francorchamps and Pedralbes, which threw cars into the air (`scripts/game/ramps.ts`) | Fixed: contacts at Spielberg 51 before, 3 now, in five races |

Parts lost in short races of eight cars: Baku 17 before, 0 now; Monaco 7 before, 0 now. A lap on each of the 77 circuits: nobody off the road, no wall touched.

## Audit

The physics underneath is real, not animation. Each of the four wheels has its own rotation, spring, damper, load, slip,
temperature and wear (`frontend/lib/game/car.ts`, 60 ticks a second with 4 steps each). The same code runs in the browser
and on the race server, and gives the same result at 20 to 240 pictures a second.

Added on 30 December 2026: downforce by ride height, a wake that costs the front more than the rear, two-stage dampers,
different angles for the two front wheels, adjustable differential and engine braking, engine temperature, a dirtier road
off the racing line. Checked with the test suite, computer laps and eight-car races; not yet judged by a person driving.
Second round: wind, tyre pressure, camber, brake wear, gearbox damage, rubber building up (`server/test/mechanics.test.ts`).

Third round (30 December 2026), what acts on the car now, each with a test in `server/test/mechanics.test.ts` or measured with the tools in `scripts/game`:

| Part | Simulated |
|---|---|
| Wheels | Every wheel with tyre, brake and upright is a mass of its own (23 and 27 kg) on the spring of the tyre, under spring, damper (compression, rebound, softer on fast blows), anti-roll bar and bump stop. A wheel can leave the road while the body stays calm. Soft ground gives way under it |
| Suspension geometry | Roll centres, anti-dive and anti-squat, camber by roll and steering, caster that lifts and lowers the front corners, toe, links that bend under load, the plank under the floor |
| Tyres | Side force builds up over a stretch of road; inner shoulder, middle and outer shoulder heat separately; heat from the brake disc; dirt picked up beside the road; rolling resistance by pressure and speed; self-aligning pull; growth with speed; drag of standing water |
| Engine | Fuel-flow limit by revs, turbo pressure with lag, weight of the crankshaft through the gears, upshift without a gap in drive and the push of the revs it sheds, blip on the way down, oil temperature |
| Hybrid | Braking with the electric motor takes work off the rear discs until the battery is full; it also slows the car off the throttle; battery temperature limits its power |
| Brakes | Pressure builds up and falls in hundredths of a second |
| Air | Front wing, floor with diffuser, and rear wing apart: each with its own height, damage, wake and DRS effect. The floor follows changes of height with a delay. Density by temperature and height above the sea (Mexico City: less downforce, less drag, hotter brakes) |

Still simplified: one temperature per zone of a tyre rather than a full carcass model; no flexing wings; clutch only when setting off; one water, one oil and one battery temperature; damper, spring and aerodynamic figures are chosen so that lap times, cornering force, braking and acceleration agree with published ones, since the teams do not publish theirs. Nobody has yet judged the feel on a controller or a wheel.
Still missing: choosing pressures and camber in the garage, red flags, formation lap.

| Fault found | State |
|---|---|
| Wheel blur followed the speed of the car, so locked and spinning wheels looked the same as rolling ones | Fixed |
| Tyre squash came from a formula, not from the load on the wheel | Fixed |
| A wheel in the air stayed glued to the road | Fixed |
| The road was perfectly smooth, so the suspension had nothing to do on a straight | Fixed |
| Brake discs only reached about 460 °C, so brake fade could never happen | Fixed: 400 to 1100 °C at Sakhir |
| Brake fade was read from the front left disc for all four wheels | Fixed: each disc has its own |
| No brake balance control | Fixed |
| Locked wheels did no lasting damage to a tyre | Fixed: flat spots |
| Leaders drove flat out all race, so the field spread out | Fixed: they save tyres when nobody is near |
| "Medium" help let the rear wheels spin past their grip, which four keys cannot control | Fixed |
| The edges of the picture smeared while driving (motion blur, worst at the sides), and tarmac lost its grain at speed | Fixed in the game, measured in six cameras; race replays keep their blur |
| A square patch and two dark smudges on the road behind a fast car | Fixed |
| Lettering on the McLaren's halo and mirrors sinks partly into the surface | Open |
| A dropped connection while a detailed car was downloading silently gave the standard car | Fixed: two more tries |
| No Ackermann steering geometry (both front wheels turn by the same angle) | Open |
| Locking and spinning wheels of *other people's* cars are not sent online | Open |

## Done

**Wheels and suspension.** All ten required checks are automatic tests (`server/test/wheels.test.ts`): standing, acceleration,
braking, lock-up, reverse, cornering, kerbs, wheelspin, high speed, frame rates. The Red Bull was looked at from the chase
camera, the T-cam and a camera beside the wheels. The approved models and liveries were not changed.

**Tyres and brakes** (`server/test/tyres.test.ts`)
- Flat spots: one second of locked wheels from 252 km/h grinds about 45 % of a full flat spot into the fronts. It thumps once a turn, costs grip and stays until the tyres are changed.
- Graining when a tyre slides while cold inside; it cleans up when warm. Blisters when it is too hot inside; they stay.
- Brake balance from 52 to 60 % front, keys `,` and `.`. It decides which axle locks first.
- Brakes are weak when cold and fade above 1000 °C.
- Shown on the display: disc temperature at each wheel, flat spots, graining, blisters, balance. The engineer speaks about them.

**T-cam.** Higher and closer to the reference video, with gear, speed, revs, battery and DRS on the halo. The steering wheel turns
further. Rain tyres show their grooves on the Red Bull.

**Rivals.** Each driver now has its own values for pace, mistakes, attacking, defending, rain and tyre care. These are game
settings, not measurements of real people.

**Race control.** Blue flags, with 5 seconds for ignoring them (`server/test/flags.test.ts`). Black and white flag as the warning
before a track limits penalty: its display was looked at in the game, but there is no automatic test for it.

**Grid.** Four teams, eight cars.

## Measured

| What | Result |
|---|---|
| Lap without DRS, Sakhir / Spa / Interlagos | 91.27 / 105.32 / 71.12 s |
| Eight computer cars, first to last at the flag, dry | 5.4 to 7.6 s in five races of 4 to 8 laps; before, 8 to 17 s. In a sixth race one car made an extra stop and finished 24 s back |
| Contacts between computer cars | 2 light ones in 7 races |
| 0 to 100, 0 to 200 km/h; 200 to 0 | 2.80 s, 5.13 s; 62.3 m |
| Picture rate at 1280 × 720, high quality, on the development machine | 144 a second alone; 124 with eight cars just after the start (longest single picture 35 ms) |

**Keyboard driving, a correction.** Earlier figures for "medium" were measured with the traction, brake and stability help of "easy".
With the real medium settings a stand-in driver with four keys spent about 149 s beyond the white line in six laps.
After tightening traction help and stability it was about 15 s in the same six laps, with one reset. Easy remains the steadiest.
The stand-in is not a person: this has to be confirmed by somebody driving.

## Known problems

- The online test "the page is closed and opened again in the middle of a race" failed once while nine other test files ran at the same time. It passed in the seven runs after that. Cause not found.
- Without any help ("hard") the car is still very difficult on a keyboard.
- Hard tyres do not reach their working temperature on the front right at Sakhir.

## Unfinished

1. Tyre barriers that give way: begun, switched off, not finished.
2. Red flags. Practice 1 to 3 as separate sessions.
3. Ackermann steering; lock-ups and wheelspin of other people's cars online.
4. Sound of flat spots and lock-ups is in (30 December 2026); vibration still to be tried with a real controller.
5. Rain drops on the lens, arrows for cars alongside.
6. Detailed cars for McLaren, Ferrari and Mercedes, after the mechanics.

## How to check

```
cd server
node build.mjs test            # everything; or: node build.mjs test tyres
```
From the project folder: `node server/build.mjs run scripts/game/heat.ts 63 5 SOFT` (temperatures over a stint),
`race.ts 63 8 8 1 3` (a whole race), and `LEVEL=medium` with `keys.ts 63 0.6` (four keys).
