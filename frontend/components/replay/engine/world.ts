/** Builds a circuit ready to draw: ground, road, buildings, trees, lamps, and the cars' models. Used by the replay and by the game. */
import * as THREE from "three";
import type { CircuitModel } from "@/lib/replay/circuit";
import type { Manifest } from "@/lib/replay/types";
import { loadCar, type CarLevel } from "./car";
import { loadCrew, type CrewKit } from "./crew";
import { loadCoupe, type Coupe } from "./safetycar";
import { buildGround, buildWater, classMap, groundMaterial } from "./ground";
import { Lamps } from "./lamps";
import { PLAN } from "./lawn";
import { loadOwn } from "./own";
import { loadPaint, type CarPaint } from "./paint";
import { loadPeople } from "./people";
import type { Quality } from "./quality";
import { buildScenery, type Scenery } from "./scenery";
import { SHINE } from "./shine";
import { setTier, worldUniforms, type WorldUniforms } from "./shared";
import { floodMap, loadSurfaces } from "./surfaces";
import { buildPitLane, buildPitWall, buildRoad, buildVerge, type TrackInfo } from "./track";
import { loadTreeSheets } from "./trees";

export interface World {
  r: THREE.WebGLRenderer;
  circuit: CircuitModel;
  q: Quality;
  W: WorldUniforms;
  group: THREE.Group;
  scenery: Scenery;
  lamps: Lamps | null;
  model: CarLevel[];
  paint: CarPaint;
  coupe: Coupe;
  crew: CrewKit;
}

/** too fine, too small or too bright to be worth drawing into reflections */
const UNSEEN = new Set(["fence", "posts", "crowd", "figures", "tufts", "flags", "panels", "startlights", "lamps", "lawn"]);
function reflect(o: THREE.Object3D) {
  if (UNSEEN.has(o.name)) return;
  o.layers.enable(SHINE);
  o.children.forEach(reflect);
}

export const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

export function openRenderer(canvas: HTMLCanvasElement) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", stencil: false });
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  r.info.autoReset = false;
  return r;
}

/** `cast` says which teams and drivers appear and what the boards around the track read. */
export async function buildWorld(r: THREE.WebGLRenderer, circuit: CircuitModel, cast: Manifest, info: TrackInfo, q: Quality, night: boolean, onStage: (s: string, f: number) => void): Promise<World> {
  const low = q.name === "low";
  setTier(low ? 0 : 1);
  const [surfaces, sheets, model, paint, , coupe, crew, own] = await Promise.all([
    loadSurfaces(circuit.biome, low ? 512 : 1024), loadTreeSheets(q.name === "high" || q.name === "ultra"), loadCar(), loadPaint(cast, low || q.name === "medium"), loadPeople(), loadCoupe(), loadCrew(), loadOwn(circuit.file, q),
  ]);
  const W = worldUniforms(surfaces);
  onStage("Painting the ground", 0.5);
  await breathe();
  classMap(circuit, q.classMap, W);
  const gm = groundMaterial(circuit, W, own);
  const group = new THREE.Group();
  group.add(buildGround(circuit, gm), buildRoad(circuit, info, W, low), buildVerge(circuit, info, gm, W));
  const pit = buildPitLane(circuit, W);
  if (pit) group.add(pit);
  group.traverse((o) => o.layers.enable(PLAN));
  const wall = buildPitWall(circuit, W);
  if (wall) group.add(wall);
  const water = buildWater(circuit, W);
  if (water) group.add(water);
  onStage("Raising grandstands and trees", 0.65);
  await breathe();
  const scenery = buildScenery(circuit, W, q, night, sheets, cast, info, own);
  group.add(scenery.group);
  let lamps: Lamps | null = null;
  if (night) {
    const f = floodMap(circuit, scenery.lamps);
    W.uFloodMap.value = f.map;
    lamps = new Lamps(scenery.lamps, f.gain, W);
  }
  if (wall) scenery.casters.push(wall);
  reflect(group);
  return { r, circuit, q, W, group, scenery, lamps, model, paint, coupe, crew };
}
