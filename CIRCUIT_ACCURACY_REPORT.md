# Circuit accuracy report

First audit, 30 December 2026. Numbers are read from the circuit files; "off the map" is the typical distance between our line and the OpenStreetMap racing road.

## What is wrong, biggest first

1. **Surroundings are generic.** No circuit has its landmarks modelled: no Hard Rock Stadium, no Sakhir tower, no Monaco casino or harbour front as such. Buildings are plain blocks on mapped outlines.
2. **Run-off paint, gravel and barriers are modelled by rule**, not placed from pictures of the real circuit.
3. **Width is assumed** (one constant width) on 13 of the modern circuits and on 51 historic ones.
4. **Kerbs** follow a rule from the corner shape; their colours are per circuit but positions are not checked.
5. Not audited yet: banking, corner radii one by one, pit entry and exit, grandstand positions, light.

The layout itself is the strong part: it comes from positions of real cars or from maps.

## Circuits

| Circuit | Middle line, m | Off the map, typical m | Width | Width used, m (least / middle / most) |
|---|---|---|---|---|
| Silverstone | 5882 | 2.9 | measured on satellite pictures | 11.3 / 14.1 / 20.0 |
| Hungaroring | 4371 | 2.2 | measured on satellite pictures | 8.0 / 10.3 / 17.4 |
| Imola | 4890 | 2.1 | **assumed** | 12.0 / 12.0 / 12.0 |
| Spa-Francorchamps | 6994 | 1.9 | measured on satellite pictures | 8.0 / 9.6 / 19.5 |
| Austin | 5498 | 2.6 | measured on satellite pictures | 11.5 / 13.2 / 26.3 |
| Albert Park | 5277 | 2.5 | **assumed** | 13.0 / 13.0 / 13.0 |
| Sepang | 5530 | 2.6 | measured on satellite pictures | 13.7 / 14.6 / 18.1 |
| Interlagos | 4300 | 2.3 | measured on satellite pictures | 9.1 / 12.1 / 20.2 |
| Barcelona | 4665 | 2.0 | **assumed** | 13.0 / 13.0 / 13.0 |
| Spielberg | 4312 | 2.5 | measured on satellite pictures | 10.2 / 11.3 / 17.3 |
| Monaco | 3292 | 1.8 | **assumed** | 10.0 / 10.0 / 10.0 |
| Montreal | 4351 | 1.8 | measured on satellite pictures | 8.3 / 9.4 / 19.0 |
| Monza | 5786 | 2.2 | measured on satellite pictures | 7.6 / 9.4 / 12.5 |
| Suzuka | 5798 | 1.6 | measured on satellite pictures | 7.9 / 9.2 / 15.2 |
| Shanghai | 5435 | 2.7 | measured on satellite pictures | 11.7 / 13.4 / 28.1 |
| Zandvoort | 4230 | 2.1 | **assumed** | 11.0 / 11.0 / 11.0 |
| Singapore | 4906 | 2.2 | **assumed** | 12.0 / 12.0 / 12.0 |
| Sakhir | 5398 | 2.5 | measured on satellite pictures | 10.8 / 13.2 / 22.8 |
| Mexico City | 4288 | 2.4 | measured on satellite pictures | 10.6 / 13.0 / 18.6 |
| Yas Marina | 5252 | 2.7 | **assumed** | 13.5 / 13.5 / 13.5 |
| Baku | 5987 | 1.9 | **assumed** | 12.0 / 12.0 / 12.0 |
| Jeddah | 6145 | 2.7 | **assumed** | 12.0 / 12.0 / 12.0 |
| Lusail | 5405 | 2.1 | **assumed** | 12.0 / 12.0 / 12.0 |
| Miami | 5375 | 2.4 | **assumed** | 13.5 / 13.5 / 13.5 |
| Las Vegas | 6190 | 2.1 | **assumed** | 13.0 / 13.0 / 13.0 |
| Madring | 5382 | 2.0 | **assumed** | 12.0 / 12.0 / 12.0 |

The other 51 historic circuits all have an assumed width.

## Miami, checked closely (Blender trial, not in the game yet)

| | Real | Game file | Blender trial |
|---|---|---|---|
| Middle line | 5412 m (FIA, 2026) | 5375 m | 5375 m (0.7 % short) |
| Layout against the FIA map | – | inside the road everywhere | the same |
| Distance to the mapped road | – | 1.0 m typical, 2.0 m at 90 % | the same |
| Width | about 10–17.5 m, middle 13.9 m, read from an aerial photograph | 13.5 m everywhere | from the photograph |
| Painted run-off | turquoise, Turns 1–3, 6–8, 11–12, 15, 18 | none | outlines from the photograph |
| Stadium, motorway bridges, tennis courts | yes | plain blocks or none | modelled |
