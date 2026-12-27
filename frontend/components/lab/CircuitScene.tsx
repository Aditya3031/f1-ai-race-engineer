"use client";

/**
 * The 3D circuit: measured centreline and elevation, modelled surroundings,
 * each selected driver's fastest lap as a car and a throttle/brake coloured line, and a
 * camera rig with six modes. Everything time-dependent runs in useFrame off
 * the shared Playback clock.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Line, OrbitControls, Sky } from "@react-three/drei";
import { EffectComposer, N8AO, SMAA, Vignette } from "@react-three/postprocessing";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import type { Line2 } from "three-stdlib";
import {
  TRACK_HALF_WIDTH,
  buildFrame,
  channelAt,
  driverPath,
  frameIndex,
  positionAt,
  stepAt,
  trackPoint,
  type LabDriver,
  type LabPayload,
  type Track3D,
  type TrackFrame,
} from "@/lib/lab";
import type { Playback } from "./playback";
import {
  KERB_W,
  RUNOFF_W,
  TrackIndex,
  asphaltTexture,
  barrierGeometry,
  checkerTexture,
  crowdTexture,
  grassTexture,
  kerbGeometry,
  planKerbs,
  ribbon,
  runoffColor,
  terrainGeometry,
} from "./trackGeometry";

export type CameraMode = "bird" | "pov" | "chase" | "trackside" | "corner" | "free";
export type LineMode = "team" | "phase" | "off";

export interface SceneProps {
  lab: LabPayload;
  colors: Record<string, string>;
  playback: Playback;
  mode: CameraMode;
  follow: string;
  cornerIdx: number;
  lineMode: LineMode;
  revealLines: boolean;
  quality: "high" | "low";
}

interface CarState {
  pos: THREE.Vector3;
  dir: THREE.Vector3;
}

// --- track ------------------------------------------------------------------------

function Track({ lab, frame }: { lab: LabPayload; frame: TrackFrame }) {
  const geo = useMemo(() => {
    const index = new TrackIndex(frame);
    const kerbs = planKerbs(frame, lab.track.corners);
    const edge = TRACK_HALF_WIDTH + KERB_W;
    const paved = edge + 3;
    const outer = edge + RUNOFF_W;
    const runoffL = runoffColor(frame, "L");
    const runoffR = runoffColor(frame, "R");
    const white = new THREE.Color("#ededed");
    return {
      asphalt: ribbon(frame, TRACK_HALF_WIDTH, -TRACK_HALF_WIDTH, 0.02, 14),
      lines: ribbon(frame, TRACK_HALF_WIDTH - 0.35, TRACK_HALF_WIDTH - 0.6, 0.035, 8, () => white).clone(),
      linesR: ribbon(frame, -TRACK_HALF_WIDTH + 0.6, -TRACK_HALF_WIDTH + 0.35, 0.035, 8, () => white),
      kerbs: kerbGeometry(frame, kerbs),
      pavedL: ribbon(frame, paved, edge - 0.05, (_i, side) => (side === 0 ? -0.08 : 0.0), 10),
      pavedR: ribbon(frame, -edge + 0.05, -paved, (_i, side) => (side === 0 ? 0.0 : -0.08), 10),
      runL: ribbon(frame, outer, paved - 0.05, (_i, side) => (side === 0 ? -0.35 : -0.08), 10, (i) => runoffL(i)),
      runR: ribbon(frame, -paved + 0.05, -outer, (_i, side) => (side === 0 ? -0.08 : -0.35), 10, (i) => runoffR(i)),
      barrierL: barrierGeometry(frame, index, outer - 1),
      barrierR: barrierGeometry(frame, index, -(outer - 1)),
      terrain: terrainGeometry(frame, 1800, 200),
      lowest: Math.min(...frame.pos.map((p) => p.y)),
      index,
    };
  }, [frame, lab.track.corners]);

  const tex = useMemo(() => {
    const a = asphaltTexture();
    a.repeat.set(1, 1);
    const g = grassTexture();
    g.repeat.set(24, 24);
    return { asphalt: a, grass: g, checker: checkerTexture() };
  }, []);

  useEffect(
    () => () => {
      Object.values(geo).forEach((g) => g instanceof THREE.BufferGeometry && g.dispose());
      Object.values(tex).forEach((t) => t.dispose());
    },
    [geo, tex],
  );

  const sectorMarks = lab.track.sector_ends_m;
  return (
    <group>
      <mesh geometry={geo.terrain} receiveShadow>
        <meshStandardMaterial map={tex.grass} color="#6f9a5c" roughness={1} />
      </mesh>
      {/* distant ground that the fog fades into */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, geo.lowest - 2.7, 0]}>
        <circleGeometry args={[60000, 48]} />
        <meshStandardMaterial color="#5d7d4c" roughness={1} />
      </mesh>
      <mesh geometry={geo.runL} receiveShadow>
        <meshStandardMaterial vertexColors roughness={1} polygonOffset polygonOffsetFactor={2} />
      </mesh>
      <mesh geometry={geo.runR} receiveShadow>
        <meshStandardMaterial vertexColors roughness={1} polygonOffset polygonOffsetFactor={2} />
      </mesh>
      <mesh geometry={geo.pavedL} receiveShadow>
        <meshStandardMaterial color="#3d4352" roughness={0.9} polygonOffset polygonOffsetFactor={1} />
      </mesh>
      <mesh geometry={geo.pavedR} receiveShadow>
        <meshStandardMaterial color="#3d4352" roughness={0.9} polygonOffset polygonOffsetFactor={1} />
      </mesh>
      <mesh geometry={geo.asphalt} receiveShadow>
        <meshStandardMaterial map={tex.asphalt} roughness={0.82} metalness={0.05} />
      </mesh>
      <mesh geometry={geo.lines} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.6} />
      </mesh>
      <mesh geometry={geo.linesR} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.6} />
      </mesh>
      <mesh geometry={geo.kerbs} receiveShadow castShadow>
        <meshStandardMaterial vertexColors roughness={0.55} />
      </mesh>
      <mesh geometry={geo.barrierL} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.7} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={geo.barrierR} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.7} side={THREE.DoubleSide} />
      </mesh>
      <StartLine frame={frame} checker={tex.checker} />
      {sectorMarks.map((s, i) => (
        <SectorLine key={i} frame={frame} s={s} color={i === 0 ? "#f5c518" : "#2ee6d6"} />
      ))}
      <Venue frame={frame} lab={lab} index={geo.index} />
      <CornerLabels frame={frame} lab={lab} />
    </group>
  );
}

function orientAt(frame: TrackFrame, s: number) {
  const i = frameIndex(frame, s);
  const t = frame.tangent[i];
  return { i, yaw: Math.atan2(-t.z, t.x) };
}

function StartLine({ frame, checker }: { frame: TrackFrame; checker: THREE.Texture }) {
  const { i, yaw } = orientAt(frame, 0);
  const p = frame.pos[i];
  const gantry = trackPoint(frame, 0, 0, 0);
  return (
    <group>
      <mesh position={[p.x, p.y + 0.04, p.z]} rotation={[-Math.PI / 2, 0, yaw]} receiveShadow>
        <planeGeometry args={[1.6, TRACK_HALF_WIDTH * 2]} />
        <meshStandardMaterial map={checker} />
      </mesh>
      {/* start gantry */}
      <group position={[gantry.x, gantry.y, gantry.z]} rotation={[0, yaw, 0]}>
        {[-1, 1].map((side) => (
          <mesh key={side} position={[0, 4, side * (TRACK_HALF_WIDTH + 2)]} castShadow>
            <boxGeometry args={[0.6, 8, 0.6]} />
            <meshStandardMaterial color="#20232b" metalness={0.6} roughness={0.4} />
          </mesh>
        ))}
        <mesh position={[0, 8, 0]} castShadow>
          <boxGeometry args={[1, 1.2, TRACK_HALF_WIDTH * 2 + 5]} />
          <meshStandardMaterial color="#15171d" metalness={0.5} roughness={0.5} />
        </mesh>
        {[-3, -1.5, 0, 1.5, 3].map((z) => (
          <mesh key={z} position={[-0.52, 8, z]}>
            <circleGeometry args={[0.35, 16]} />
            <meshStandardMaterial color="#e10600" emissive="#e10600" emissiveIntensity={0.6} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

function SectorLine({ frame, s, color }: { frame: TrackFrame; s: number; color: string }) {
  const { i, yaw } = orientAt(frame, s);
  const p = frame.pos[i];
  return (
    <mesh position={[p.x, p.y + 0.045, p.z]} rotation={[-Math.PI / 2, 0, yaw]}>
      <planeGeometry args={[0.5, TRACK_HALF_WIDTH * 2]} />
      <meshBasicMaterial color={color} transparent opacity={0.85} />
    </mesh>
  );
}

/** Grandstands at the start straight and the heaviest braking corners, a pit building opposite. */
function Venue({ frame, lab, index }: { frame: TrackFrame; lab: LabPayload; index: TrackIndex }) {
  const crowd = useMemo(() => {
    const t = crowdTexture();
    t.repeat.set(8, 1);
    return t;
  }, []);
  useEffect(() => () => crowd.dispose(), [crowd]);

  const stands = useMemo(() => {
    const out: { s: number; side: 1 | -1; length: number }[] = [{ s: -60, side: -1, length: 220 }];
    const sharp = [...lab.track.corners].sort((a, b) => b.angle_deg - a.angle_deg).slice(0, 4);
    for (const c of sharp) out.push({ s: c.s_m - 70, side: c.direction === "L" ? -1 : 1, length: 110 });
    const back = TRACK_HALF_WIDTH + KERB_W + RUNOFF_W + 8;
    return out
      .map((g) => {
        const { i, yaw } = orientAt(frame, g.s);
        const p = trackPoint(frame, g.s, g.side * back, 0);
        const clear = index.nearest(p.x, p.z, i, 30) > back - 2;
        return { ...g, p, yaw, clear };
      })
      .filter((g) => g.clear);
  }, [frame, lab.track.corners, index]);

  const pit = useMemo(() => {
    const back = TRACK_HALF_WIDTH + KERB_W + 26;
    const { i, yaw } = orientAt(frame, -40);
    const p = trackPoint(frame, -40, back, 0);
    return { p, yaw, clear: index.nearest(p.x, p.z, i, 30) > back - 4 };
  }, [frame, index]);

  return (
    <group>
      {stands.map((g, k) => (
        <group key={k} position={[g.p.x, g.p.y - 0.3, g.p.z]} rotation={[0, g.yaw + (g.side > 0 ? Math.PI : 0), 0]}>
          {Array.from({ length: 7 }).map((_, row) => (
            <mesh key={row} position={[0, (1.8 + row * 1.25) / 2, -(row * 2.2)]} castShadow receiveShadow>
              <boxGeometry args={[g.length, 1.8 + row * 1.25, 2.2]} />
              <meshStandardMaterial map={crowd} color="#cfd3dc" roughness={0.9} />
            </mesh>
          ))}
          <mesh position={[0, 12.5, -7]} castShadow>
            <boxGeometry args={[g.length + 4, 0.4, 18]} />
            <meshStandardMaterial color="#e6e8ee" metalness={0.3} roughness={0.5} />
          </mesh>
          {[-0.5, 0, 0.5].map((f) => (
            <mesh key={f} position={[f * g.length, 6.5, -15]} castShadow>
              <boxGeometry args={[0.6, 13, 0.6]} />
              <meshStandardMaterial color="#9aa0ab" metalness={0.6} roughness={0.4} />
            </mesh>
          ))}
        </group>
      ))}
      {pit.clear && (
        <group position={[pit.p.x, pit.p.y, pit.p.z]} rotation={[0, pit.yaw, 0]}>
          <mesh position={[0, 6, 8]} castShadow receiveShadow>
            <boxGeometry args={[260, 12, 16]} />
            <meshStandardMaterial color="#d9dce3" roughness={0.6} metalness={0.2} />
          </mesh>
          <mesh position={[0, 8.5, -0.05]}>
            <boxGeometry args={[258, 3, 0.2]} />
            <meshStandardMaterial color="#0d1a2b" emissive="#1d3b66" emissiveIntensity={0.35} metalness={0.9} roughness={0.15} />
          </mesh>
          {/* pit lane surface in front of the garages */}
          <mesh position={[0, 0.03, -6]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[300, 12]} />
            <meshStandardMaterial color="#45484f" roughness={0.9} />
          </mesh>
        </group>
      )}
    </group>
  );
}

/** Screen-space text label (constant pixel size, always on top). */
function Label({ text, bg, fg = "#ffffff", position, size = 1 }: { text: string; bg: string; fg?: string; position: THREE.Vector3 | [number, number, number]; size?: number }) {
  const { tex, aspect } = useMemo(() => {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d")!;
    const font = "bold 44px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + 28;
    c.width = w;
    c.height = 64;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, 64);
    ctx.strokeStyle = "rgba(255,255,255,0.25)";
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, w - 3, 61);
    ctx.font = font;
    ctx.fillStyle = fg;
    ctx.textBaseline = "middle";
    ctx.fillText(text, 14, 34);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return { tex: t, aspect: w / 64 };
  }, [text, bg, fg]);
  useEffect(() => () => tex.dispose(), [tex]);
  const sprite = useRef<THREE.Sprite>(null);
  const BASE = Math.tan(THREE.MathUtils.degToRad(25));
  useFrame(({ camera }) => {
    const cam = camera as THREE.PerspectiveCamera;
    const h = 0.028 * size * (Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) / BASE);
    sprite.current?.scale.set(h * aspect, h, 1);
  });
  return (
    <sprite ref={sprite} position={position} renderOrder={10}>
      <spriteMaterial map={tex} sizeAttenuation={false} depthTest={false} depthWrite={false} transparent />
    </sprite>
  );
}

function CornerLabels({ frame, lab }: { frame: TrackFrame; lab: LabPayload }) {
  return (
    <>
      {lab.track.corners.map((c) => {
        const side = c.direction === "L" ? -1 : 1; // label on the outside
        const p = trackPoint(frame, c.s_m, side * (TRACK_HALF_WIDTH + 14), 6);
        return (
          <Label key={`${c.number}${c.letter}`} text={`T${c.number}${c.letter}`} bg="rgba(0,0,0,0.6)" position={p} size={0.8} />
        );
      })}
    </>
  );
}

// --- racing lines -----------------------------------------------------------------

const PHASE = { brake: new THREE.Color("#ff3b30"), full: new THREE.Color("#3ddc84"), part: new THREE.Color("#ffb020") };

function RacingLine({
  driver,
  path,
  color,
  mode,
  lift,
  reveal,
  playback,
}: {
  driver: LabDriver;
  path: Track3D;
  color: string;
  mode: LineMode;
  lift: number;
  reveal: boolean;
  playback: Playback;
}) {
  const ref = useRef<Line2>(null);
  const { points, colors, times } = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    const cols: [number, number, number][] = [];
    const ts: number[] = [];
    const end = path.t[path.t.length - 1];
    for (let t = path.t[0]; t <= end; t += 0.04) {
      pts.push(positionAt(path, t).clone().setY(positionAt(path, t).y + lift));
      ts.push(t);
      const brake = stepAt(driver, "brake", t);
      const thr = channelAt(driver, "throttle", t) ?? 0;
      const c = brake ? PHASE.brake : thr >= 95 ? PHASE.full : PHASE.part;
      cols.push([c.r, c.g, c.b]);
    }
    return { points: pts, colors: cols, times: ts };
  }, [driver, path, lift]);

  useFrame(() => {
    const line = ref.current;
    if (!line) return;
    const geom = line.geometry as THREE.InstancedBufferGeometry;
    if (!reveal) {
      geom.instanceCount = Infinity;
      return;
    }
    let k = 0;
    while (k < times.length && times[k] <= playback.t) k++;
    geom.instanceCount = Math.max(0, k - 1);
  });

  if (mode === "off") return null;
  return (
    <Line
      ref={ref}
      points={points}
      color={mode === "team" ? color : "white"}
      vertexColors={mode === "phase" ? colors : undefined}
      lineWidth={mode === "phase" ? 3.2 : 2.6}
      transparent
      opacity={0.95}
      depthWrite={false}
    />
  );
}

/** Each driver's slowest point through every corner. */
function ApexMarkers({ lab, drivers, paths, colors, frame }: { lab: LabPayload; drivers: LabDriver[]; paths: Record<string, Track3D>; colors: Record<string, string>; frame: TrackFrame }) {
  const marks = useMemo(() => {
    const out: { key: string; p: THREE.Vector3; color: string }[] = [];
    for (const c of lab.track.corners)
      for (const d of drivers) {
        let best = -1;
        let v = Infinity;
        d.samples.s.forEach((s, i) => {
          if (Math.abs(s - c.s_m) <= 80 && d.samples.speed[i] < v && d.samples.x[i] != null) {
            v = d.samples.speed[i];
            best = i;
          }
        });
        if (best < 0) continue;
        const p = positionAt(paths[d.code], d.samples.t[best]).clone();
        p.y = frame.pos[frameIndex(frame, d.samples.s[best])].y + 0.3;
        out.push({ key: `${c.number}${c.letter}-${d.code}`, p, color: colors[d.code] });
      }
    return out;
  }, [lab.track.corners, drivers, paths, colors, frame]);
  return (
    <>
      {marks.map((m) => (
        <mesh key={m.key} position={m.p}>
          <sphereGeometry args={[0.45, 16, 12]} />
          <meshStandardMaterial color={m.color} emissive={m.color} emissiveIntensity={0.6} />
        </mesh>
      ))}
    </>
  );
}

// --- cars ----------------------------------------------------------------------------

function Car({ color }: { color: string }) {
  const paint = useMemo(() => new THREE.MeshStandardMaterial({ color, metalness: 0.55, roughness: 0.28 }), [color]);
  const carbon = useMemo(() => new THREE.MeshStandardMaterial({ color: "#111216", metalness: 0.4, roughness: 0.5 }), []);
  const tyre = useMemo(() => new THREE.MeshStandardMaterial({ color: "#0b0b0c", roughness: 0.85 }), []);
  useEffect(() => () => [paint, carbon, tyre].forEach((m) => m.dispose()), [paint, carbon, tyre]);
  // modelled after a generic open-wheel car: x = forward, 5.6 m long, 2 m wide
  return (
    <group>
      <mesh material={paint} position={[0.2, 0.42, 0]} castShadow>
        <boxGeometry args={[3.2, 0.45, 0.9]} />
      </mesh>
      <mesh material={paint} position={[2.2, 0.33, 0]} rotation={[0, 0, -0.05]} castShadow>
        <boxGeometry args={[1.6, 0.22, 0.45]} />
      </mesh>
      <mesh material={paint} position={[-0.3, 0.38, 0.62]} castShadow>
        <boxGeometry args={[1.9, 0.38, 0.45]} />
      </mesh>
      <mesh material={paint} position={[-0.3, 0.38, -0.62]} castShadow>
        <boxGeometry args={[1.9, 0.38, 0.45]} />
      </mesh>
      <mesh material={paint} position={[-0.6, 0.8, 0]} castShadow>
        <boxGeometry args={[1.4, 0.45, 0.5]} />
      </mesh>
      <mesh material={carbon} position={[0.55, 0.78, 0]}>
        <torusGeometry args={[0.36, 0.04, 6, 16, Math.PI]} />
      </mesh>
      {/* front wing */}
      <mesh material={carbon} position={[2.85, 0.12, 0]} castShadow>
        <boxGeometry args={[0.5, 0.05, 1.9]} />
      </mesh>
      {/* rear wing */}
      <mesh material={paint} position={[-2.3, 0.95, 0]} castShadow>
        <boxGeometry args={[0.35, 0.06, 1.0]} />
      </mesh>
      <mesh material={carbon} position={[-2.3, 0.62, 0.5]}>
        <boxGeometry args={[0.4, 0.7, 0.04]} />
      </mesh>
      <mesh material={carbon} position={[-2.3, 0.62, -0.5]}>
        <boxGeometry args={[0.4, 0.7, 0.04]} />
      </mesh>
      {[
        [1.75, 0.82],
        [-1.65, 0.8],
      ].map(([x, z]) =>
        [1, -1].map((side) => (
          <mesh key={`${x}${side}`} material={tyre} position={[x, 0.36, side * z]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[0.36, 0.36, x > 0 ? 0.3 : 0.4, 20]} />
          </mesh>
        )),
      )}
    </group>
  );
}

function Cars({
  drivers,
  paths,
  colors,
  playback,
  cars,
  frame,
  follow,
  closeUp,
  onboard,
}: {
  follow: string;
  closeUp: boolean;
  onboard: boolean;
  drivers: LabDriver[];
  paths: Record<string, Track3D>;
  colors: Record<string, string>;
  playback: Playback;
  cars: React.MutableRefObject<Record<string, CarState>>;
  frame: TrackFrame;
}) {
  const groups = useRef<Record<string, THREE.Group | null>>({});
  const ghosted = useRef<Record<string, boolean>>({});
  const tmp = useMemo(() => ({ a: new THREE.Vector3(), b: new THREE.Vector3() }), []);
  useFrame((_, dt) => {
    playback.advance(Math.min(dt, 0.1));
    const t = Math.min(playback.t, playback.duration);
    for (const d of drivers) {
      const path = paths[d.code];
      const tEnd = path.t[path.t.length - 1];
      const tt = Math.min(t, tEnd);
      const p = positionAt(path, tt, tmp.a);
      const q = positionAt(path, Math.min(tt + 0.12, tEnd + 0.12), tmp.b);
      const dir = q.clone().sub(p);
      if (dir.lengthSq() < 1e-4) dir.copy(cars.current[d.code]?.dir ?? new THREE.Vector3(1, 0, 0));
      dir.normalize();
      // keep the car on the surface; pitch follows the slope
      p.y = frame.pos[frameIndex(frame, channelAt(d, "s", tt) ?? 0)].y + 0.02;
      const st = (cars.current[d.code] ??= { pos: new THREE.Vector3(), dir: new THREE.Vector3(1, 0, 0) });
      st.pos.copy(p);
      st.dir.lerp(dir, 0.35).normalize();
      const g = groups.current[d.code];
      if (g) {
        g.position.copy(st.pos);
        g.rotation.set(0, Math.atan2(-st.dir.z, st.dir.x), Math.asin(THREE.MathUtils.clamp(st.dir.y, -0.3, 0.3)), "YXZ");
        // onboard: the camera sits where this car's cockpit is, so its own body is hidden
        g.visible = t <= tEnd + 1.4 && !(onboard && d.code === follow);
      }
    }
    // In onboard/chase views, a car overlapping the followed one is drawn as a ghost.
    const me = cars.current[follow]?.pos;
    for (const d of drivers) {
      const g = groups.current[d.code];
      const st = cars.current[d.code];
      if (!g || !st || !me) continue;
      const near = d.code !== follow && st.pos.distanceTo(me) < 14;
      // onboard: a car sharing the cockpit's space would fill the screen, so it is hidden
      if (onboard && near) g.visible = false;
      const ghost = closeUp && near;
      if (ghosted.current[d.code] === ghost) continue;
      ghosted.current[d.code] = ghost;
      g.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | undefined;
        if (m && !(m instanceof THREE.SpriteMaterial)) {
          m.transparent = ghost;
          m.opacity = ghost ? 0.22 : 1;
          m.depthWrite = !ghost;
          m.needsUpdate = true;
        }
      });
    }
  });
  return (
    <>
      {drivers.map((d) => (
        <group key={d.code} ref={(g) => void (groups.current[d.code] = g)}>
          <Car color={colors[d.code]} />
          <Label text={d.code} bg={colors[d.code]} fg="#000000" position={[0, 3.2, 0]} />
        </group>
      ))}
    </>
  );
}

// --- camera rig --------------------------------------------------------------------

function CameraRig({
  mode,
  follow,
  cornerIdx,
  lab,
  frame,
  cars,
}: {
  mode: CameraMode;
  follow: string;
  cornerIdx: number;
  lab: LabPayload;
  frame: TrackFrame;
  cars: React.MutableRefObject<Record<string, CarState>>;
}) {
  const { camera } = useThree() as { camera: THREE.PerspectiveCamera };
  const controls = useRef<OrbitControlsImpl>(null);
  const look = useRef(new THREE.Vector3());
  const anim = useRef<{ fromP: THREE.Vector3; fromL: THREE.Vector3; toP: THREE.Vector3; toL: THREE.Vector3; t: number } | null>(null);
  const tvCam = useRef(-1);

  const bounds = useMemo(() => {
    const box = new THREE.Box3().setFromPoints(frame.pos);
    const size = box.getSize(new THREE.Vector3());
    return { center: box.getCenter(new THREE.Vector3()), span: Math.max(size.x, size.z) };
  }, [frame]);

  // Trackside cameras: on the outside of each corner, raised like TV towers.
  const tv = useMemo(
    () =>
      lab.track.corners.map((c) => {
        const side = c.direction === "L" ? -1 : 1;
        return trackPoint(frame, c.s_m + 20, side * (TRACK_HALF_WIDTH + KERB_W + RUNOFF_W - 4), 7);
      }),
    [lab.track.corners, frame],
  );

  // Preset views animate in, then hand control to the orbit controls.
  useEffect(() => {
    let toP: THREE.Vector3 | null = null;
    let toL: THREE.Vector3 | null = null;
    if (mode === "bird") {
      toL = bounds.center.clone();
      toP = bounds.center.clone().add(new THREE.Vector3(bounds.span * 0.08, bounds.span * 0.85, bounds.span * 0.45));
    } else if (mode === "corner") {
      const c = lab.track.corners[cornerIdx] ?? lab.track.corners[0];
      if (c) {
        const side = c.direction === "L" ? -1 : 1;
        toL = trackPoint(frame, c.s_m, 0, 0);
        const out = trackPoint(frame, c.s_m - 30, side * 70, 55);
        toP = out;
      }
    } else if (mode === "free") {
      const st = cars.current[follow];
      if (st) {
        toL = st.pos.clone();
        toP = st.pos.clone().add(new THREE.Vector3(40, 30, 40));
      }
    }
    if (toP && toL) {
      anim.current = { fromP: camera.position.clone(), fromL: look.current.clone(), toP, toL, t: 0 };
    } else {
      anim.current = null;
    }
    tvCam.current = -1;
    camera.fov = 50;
    camera.updateProjectionMatrix();
  }, [mode, cornerIdx, follow, bounds, frame, lab.track.corners, camera, cars]);

  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1);
    const ctl = controls.current;
    const orbiting = mode === "bird" || mode === "corner" || mode === "free";
    if (ctl) ctl.enabled = orbiting && !anim.current;

    const a = anim.current;
    if (a) {
      a.t = Math.min(1, a.t + dt / 1.3);
      const e = a.t < 0.5 ? 4 * a.t ** 3 : 1 - (-2 * a.t + 2) ** 3 / 2;
      camera.position.lerpVectors(a.fromP, a.toP, e);
      look.current.lerpVectors(a.fromL, a.toL, e);
      camera.lookAt(look.current);
      if (a.t >= 1) {
        anim.current = null;
        if (ctl) {
          ctl.target.copy(a.toL);
          ctl.update();
        }
      }
      return;
    }
    if (orbiting) {
      if (ctl) look.current.copy(ctl.target);
      return;
    }

    const st = cars.current[follow];
    if (!st) return;
    const up = new THREE.Vector3(0, 1, 0);
    let wantP: THREE.Vector3;
    let wantL: THREE.Vector3;
    let k: number;
    if (mode === "pov") {
      wantP = st.pos.clone().addScaledVector(st.dir, 0.4).addScaledVector(up, 0.95);
      wantL = st.pos.clone().addScaledVector(st.dir, 40).addScaledVector(up, 0.4);
      k = 30;
      if (camera.fov !== 72) {
        camera.fov = 72;
        camera.updateProjectionMatrix();
      }
    } else if (mode === "chase") {
      wantP = st.pos.clone().addScaledVector(st.dir, -13).addScaledVector(up, 4.2);
      wantL = st.pos.clone().addScaledVector(st.dir, 10).addScaledVector(up, 1);
      k = 5;
    } else {
      // trackside: the nearest TV tower films the car, cutting when another is closer
      let best = 0;
      let bd = Infinity;
      tv.forEach((p, i) => {
        const d = p.distanceTo(st.pos);
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      const cut = best !== tvCam.current;
      tvCam.current = best;
      wantP = tv[best]?.clone() ?? st.pos.clone().add(new THREE.Vector3(30, 10, 30));
      wantL = st.pos.clone().addScaledVector(up, 0.8);
      const fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(16 / Math.max(bd, 1))), 6, 55);
      camera.fov += (fov - camera.fov) * Math.min(1, dt * 4);
      camera.updateProjectionMatrix();
      if (cut) {
        camera.position.copy(wantP);
        look.current.copy(wantL);
      }
      k = 12;
    }
    const f = 1 - Math.exp(-k * dt);
    camera.position.lerp(wantP, f);
    look.current.lerp(wantL, f);
    camera.lookAt(look.current);
  });

  return <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.08} maxPolarAngle={Math.PI * 0.495} minDistance={8} maxDistance={bounds.span * 2.2} />;
}

/** Sun shadows that follow whatever the camera is looking at. */
function Sun({ cars, follow }: { cars: React.MutableRefObject<Record<string, CarState>>; follow: string }) {
  const light = useRef<THREE.DirectionalLight>(null);
  const { camera } = useThree();
  const offset = useMemo(() => new THREE.Vector3(120, 180, 80), []);
  useFrame(() => {
    const l = light.current;
    if (!l) return;
    const focus = cars.current[follow]?.pos ?? new THREE.Vector3();
    const d = camera.position.distanceTo(focus);
    const target = d < 250 ? focus : camera.position.clone().add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(200));
    l.target.position.copy(target);
    l.position.copy(target).add(offset);
    l.target.updateMatrixWorld();
  });
  return (
    <directionalLight
      ref={light}
      intensity={2.4}
      color="#fff3e0"
      castShadow
      shadow-mapSize={[2048, 2048]}
      shadow-bias={-0.0004}
      shadow-normalBias={0.04}
      shadow-camera-left={-140}
      shadow-camera-right={140}
      shadow-camera-top={140}
      shadow-camera-bottom={-140}
      shadow-camera-near={10}
      shadow-camera-far={600}
    />
  );
}

// --- root ---------------------------------------------------------------------------

function World(props: SceneProps) {
  const { lab, colors, playback, mode, follow, cornerIdx, lineMode, revealLines } = props;
  const frame = useMemo(() => buildFrame(lab.track.points, lab.track.length_m), [lab]);
  const paths = useMemo(() => Object.fromEntries(lab.drivers.map((d) => [d.code, driverPath(d, frame)])), [lab, frame]);
  const cars = useRef<Record<string, CarState>>({});
  useEffect(() => {
    playback.duration = Math.max(...lab.drivers.map((d) => d.best_lap_s));
  }, [lab, playback]);

  return (
    <>
      <Sky distance={450000} sunPosition={[120, 60, 80]} turbidity={6} rayleigh={1.4} mieCoefficient={0.004} mieDirectionalG={0.85} />
      <fog attach="fog" args={["#c9d6e3", 1500, 9000]} />
      <hemisphereLight args={["#dfe9ff", "#4a5a3a", 0.75]} />
      <Sun cars={cars} follow={follow} />
      <Track lab={lab} frame={frame} />
      {lab.drivers.map((d, i) => (
        <RacingLine
          key={d.code}
          driver={d}
          path={paths[d.code]}
          color={colors[d.code]}
          mode={lineMode}
          lift={0.07 + i * 0.015}
          reveal={revealLines}
          playback={playback}
        />
      ))}
      {lineMode !== "off" && <ApexMarkers lab={lab} drivers={lab.drivers} paths={paths} colors={colors} frame={frame} />}
      <Cars drivers={lab.drivers} paths={paths} colors={colors} playback={playback} cars={cars} frame={frame} follow={follow} closeUp={mode === "pov" || mode === "chase"} onboard={mode === "pov"} />
      <CameraRig mode={mode} follow={follow} cornerIdx={cornerIdx} lab={lab} frame={frame} cars={cars} />
    </>
  );
}

export default function CircuitScene(props: SceneProps) {
  return (
    <Canvas
      shadows
      dpr={props.quality === "high" ? [1, 2] : 1}
      camera={{ position: [0, 1500, 1500], fov: 50, near: 0.3, far: 20000 }}
      gl={{ antialias: false, powerPreference: "high-performance" }}
    >
      <World {...props} />
      {props.quality === "high" ? (
        <EffectComposer multisampling={0}>
          <N8AO halfRes aoRadius={4} intensity={2.2} distanceFalloff={0.6} />
          <SMAA />
          <Vignette eskil={false} offset={0.2} darkness={0.55} />
        </EffectComposer>
      ) : (
        <EffectComposer multisampling={0}>
          <SMAA />
        </EffectComposer>
      )}
    </Canvas>
  );
}
