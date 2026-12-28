/** What the cars are made of: paint and bare carbon, lettering, tyres, wheel covers, hot brakes. */
import * as THREE from "three";
import { WHEEL_R } from "./car";
import { DASH } from "./dash";
import { TEXT, TEXT_TOP, type CarPaint } from "./paint";
import { lampLight } from "./lamps";
import { lightsBegin, liteTier, NEAR_SHADOW, WORLD_PARS, type WorldUniforms } from "./shared";
import { RIG } from "./rig";
import { SHINE_PARS } from "./shine";

type Shader = { fragmentShader: string; vertexShader: string; uniforms: Record<string, THREE.IUniform> };

/** Cars take the distant shadow map and the floodlight map too, but not ground wetness or land cover. */
export function carLight(s: Shader, W: WorldUniforms, lite: boolean) {
  Object.assign(s.uniforms, W);
  s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace(
    "#include <project_vertex>",
    "#include <project_vertex>\nvW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;",
  );
  s.fragmentShader = s.fragmentShader
    .replace("#include <common>", `#include <common>\n${lite ? "#define LITE\n" : ""}${WORLD_PARS}
      float zone, rgh, mtl, cc, ccr, bumpH, selfAo, px; vec3 pc, glow;
      float selfMirror = 1.0; // 0 where a reflection would see the car itself instead of the world
      float sheen = 1.0; // how much of a highlight the surface gives back: raw carbon weave scatters it
      vec3 bumped(vec3 n, vec3 pos, float h){ vec3 sx = dFdx(pos), sy = dFdy(pos), r1 = cross(sy, n), r2 = cross(n, sx); float d = dot(sx, r1);
        vec3 v = abs(d) * n - sign(d) * (dFdx(h) * r1 + dFdy(h) * r2); float l = dot(v, v); return l > 0.0 ? v * inversesqrt(l) : n; }
      float edge(float v){ return smoothstep(-px * 0.7, px * 0.7, v); }`)
    .replace("#include <envmap_physical_pars_fragment>", `#include <envmap_physical_pars_fragment>${lite ? "" : SHINE_PARS}`)
    .replace("#include <lights_fragment_maps>", lite ? "#include <lights_fragment_maps>" : THREE.ShaderChunk.lights_fragment_maps.replace(/\+= getIBLRadiance\(/g, "+= surroundings("))
    .replace("#include <roughnessmap_fragment>", "float roughnessFactor = clamp(rgh, 0.045, 1.0);")
    .replace("#include <metalnessmap_fragment>", "float metalnessFactor = mtl;")
    .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance += glow;")
    .replace("#include <normal_fragment_maps>", lite ? "" : "normal = bumped(normal, -vViewPosition, bumpH);")
    .replace("#include <clearcoat_normal_fragment_maps>", "#ifdef USE_CLEARCOAT\nclearcoatNormal = normal;\n#endif")
    .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
      #ifdef USE_CLEARCOAT
        material.clearcoat = cc; material.clearcoatRoughness = ccr;
      #endif
      material.specularColor *= sheen;`)
    .replace(
      "#include <lights_fragment_begin>",
      lightsBegin().replace(
        "getDirectionalLightInfo( directionalLight, directLight );",
        `getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= farShadow(vW + vec3(0.0, 0.4, 0.0)) * smoothstep(0.0, 0.45, selfAo); floodLight(vW, directLight.color, directLight.direction);${lite ? "" : " directLight.color *= 1.0 - 0.45 * uFlood;"}`,
      ) + `\nfloat lampShade = smoothstep(0.05, 0.6, selfAo) * selfMirror;\n` + lampLight(true),
    )
    .replace("#include <aomap_fragment>", `{
      float dv = saturate(dot(normal, normalize(vViewPosition)));
      float so = clamp(pow(dv + selfAo, exp2(-16.0 * roughnessFactor - 1.0)) - 1.0 + selfAo, 0.0, 1.0);
      reflectedLight.indirectDiffuse *= selfAo; reflectedLight.indirectSpecular *= so * selfMirror;
      #ifdef USE_CLEARCOAT
        clearcoatSpecularIndirect *= clamp(pow(dv + selfAo, 0.6) - 1.0 + selfAo, 0.0, 1.0) * selfMirror;
      #endif
    }`)
    .replace("#include <shadowmap_pars_fragment>", lite ? NEAR_SHADOW : "#include <shadowmap_pars_fragment>")
    // the 2 marks a car for the image chain: see passes.ts
    .replace("#include <fog_fragment>", "gl_FragColor = vec4(airHaze(gl_FragColor.rgb, vW), 2.0);");
}

const f = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));
const [NW, NH] = TEXT.num, [WW, WH] = TEXT.word, [DW, DH] = TEXT.digit, [RW, RH] = TEXT.ring, [CW, CH] = TEXT.code;
const { word: wordTop, digit: digitTop, ring: ringTop, code: codeTop } = TEXT_TOP;

const make = (lite: boolean, gloss: number) =>
  lite ? new THREE.MeshStandardMaterial({ roughness: gloss }) : new THREE.MeshPhysicalMaterial({ roughness: gloss, clearcoat: 1, clearcoatRoughness: 0.05 });

/** How the sheet and the rig are laid out: see scripts/car. */
/** `breaks`: how parts vanish and bend when cars can be damaged, see breaks.ts. */
export function bodyMaterial(W: WorldUniforms, P: CarPaint, breaks = "") {
  const lite = liteTier(), m = make(lite, 0.4);
  const own = { uSheet: { value: P.sheets }, uDetail: { value: P.detail }, uText: { value: P.text }, uDash: { value: P.dash } };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, own);
    carLight(s, W, lite);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", /* glsl */ `#include <common>
        attribute vec4 aD, iA, iB, iC, iH;
        flat varying vec4 vA, vB, vC, vH, vZ; varying vec3 vP, vNo; varying vec3 vD; flat varying vec3 vEye;${breaks ? `\n#define BREAKS\n${breaks}` : ""}
        ${RIG}`)
      .replace("#include <beginnormal_vertex>", /* glsl */ `#include <beginnormal_vertex>
        vec3 rigged = position; rig(rigged, objectNormal);
        #ifdef BREAKS
          breaks(rigged);
        #endif
        vZ = vec4(mod(aD.x + 0.01, 32.0), 0.0, 0.0, 0.0); vA = iA; vB = iB; vC = iC; vH = iH; vH.w = iH.w; vZ.y = iR.w; vZ.w = floor(aD.x / 32.0 + 0.001);
        #ifdef BREAKS
          vZ.z = hurtOf();
        #endif
        vP = position; vNo = normal;
        vEye = (cameraPosition - (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz) * mat3(instanceMatrix); // in car space
        float yc = 0.42 - 0.165 * smoothstep(1.0, 2.9, position.x) - 0.09 * (1.0 - smoothstep(-2.15, -1.8, position.x));
        vD = vec3(aD.yz / 255.0, 1.0 - atan(abs(position.z), yc - position.y) / 3.14159265);`)
      .replace("#include <begin_vertex>", "vec3 transformed = rigged;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", /* glsl */ `#include <common>
        flat varying vec4 vA, vB, vC, vH, vZ; varying vec3 vP, vNo; varying vec3 vD; flat varying vec3 vEye;
        uniform highp sampler2DArray uSheet; uniform sampler2D uDetail, uText;
        const vec2 ATLAS = vec2(${f(TEXT.w)}, ${f(TEXT.h)});
        const vec3 KNOB[8] = vec3[8](vec3(0.55, 0.012, 0.012), vec3(0.62, 0.40, 0.012), vec3(0.02, 0.33, 0.05), vec3(0.015, 0.10, 0.50), vec3(0.62), vec3(0.60, 0.14, 0.008), vec3(0.13), vec3(0.018));`)
      .replace("void main() {", `${DASH}\nvoid main() {`)
      .replace("#include <color_fragment>", /* glsl */ `
        zone = floor(vZ.x); glow = vec3(0.0); bumpH = 0.0; selfAo = vD.x; cc = 0.0; ccr = 0.05; mtl = 0.0;
        px = max(1e-5, max(length(dFdx(vP)), length(dFdy(vP))));
        if (mod(vC.w, 2.0) > 0.5 && (zone > 3.5 && zone < 4.5 || vZ.w > 3.5 && vZ.w < 4.5)) discard; // the camera is inside this helmet
        float side = vP.z < 0.0 ? -1.0 : 1.0, az = abs(vP.z);
        vec2 bodyUv = vec2((vP.x + 2.5) / 5.5, vD.z * 0.66667);
        vec2 q = bodyUv;
        if (zone > 7.5 && zone < 8.5) q = vec2(clamp(az, 0.002, 0.998) * 0.5, (512.0 + 256.0 * clamp((3.0 - vP.x) / 0.73, 0.01, 0.99)) / 768.0);
        else if (zone > 8.5 && zone < 9.5) q = vec2(0.5 + clamp(az, 0.002, 0.498) * 0.5, vP.x > -2.245 && vP.y < 0.853 ? (512.0 + 128.0 * clamp((-1.96 - vP.x) / 0.3, 0.02, 0.98)) / 768.0 : (640.0 + 128.0 * clamp((-2.23 - vP.x) / 0.185, 0.02, 0.98)) / 768.0);
        else if (zone > 9.5 && zone < 10.5) q = vec2(0.75 + 0.125 * clamp((-1.93 - vP.x) / 0.56, 0.01, 0.99), (512.0 + 256.0 * clamp((0.94 - vP.y) / 0.65, 0.01, 0.99)) / 768.0);
        else if (zone > 13.5 && zone < 14.5) q = vec2(0.875 + 0.125 * clamp((2.81 - vP.x) / 0.55, 0.01, 0.99), (512.0 + 256.0 * clamp((0.335 - vP.y) / 0.3, 0.01, 0.99)) / 768.0);
        else if (zone > 11.5 && zone < 12.5 || zone > 25.5 && zone < 28.5) q = vec2((0.9 + 2.5) / 5.5, 0.1);
        else if (zone > 14.5 && zone < 15.5) q = vec2((-0.55 + 2.5) / 5.5, 0.05);
        vec4 sheet = texture(uSheet, vec3(q, vA.x));
        bool painted = zone < 0.5 || (zone > 7.5 && zone < 10.5) || (zone > 13.5 && zone < 14.5);

        // bare carbon under lacquer, with the weave fading out before it can shimmer
        float weave = 1.0;
        #ifndef LITE
          { vec3 a = abs(vNo); vec2 g = (a.y > max(a.x, a.z) ? vP.xz : a.z > a.x ? vP.xy : vP.zy) / 0.0032; float fade = 1.0 - smoothstep(0.12, 0.38, px / 0.0032);
            if (fade > 0.0) { vec2 k = floor(g), h = fract(g) - 0.5; float tw = step(1.5, mod(k.x + k.y, 4.0)); weave = mix(1.0, (tw > 0.5 ? 1.5 : 0.62) * (1.0 - 1.2 * (tw > 0.5 ? h.x * h.x : h.y * h.y)), fade); } }
        #endif
        vec3 carbon = vec3(0.0185, 0.019, 0.0205) * weave;
        pc = carbon; rgh = 0.5; cc = 0.16; ccr = 0.24; sheen = 0.5;
        #ifndef LITE
          // the floor mirrors the dark flank of the sidepod above it, not the sky behind
          if (vP.y < 0.36 && vNo.y > 0.5 && az > 0.3) selfMirror = 1.0 - 0.92 * smoothstep(0.12, -0.25, reflect(normalize(vP - vEye), vNo).z * side) * smoothstep(-1.75, -1.4, vP.x) * smoothstep(0.85, 0.5, vP.x);
        #endif

        if (painted) {
          float paint = sheet.a;
          pc = mix(carbon, sheet.rgb, paint);
          mtl = vA.z * paint; sheen = mix(0.5, 1.0, paint); rgh = mix(0.5, mix(0.62, mix(0.42, 0.3, vA.z), vA.y), paint); cc = mix(0.16, mix(0.25, 1.0, vA.y), paint); ccr = mix(0.24, mix(0.35, 0.045, vA.y), paint);
          if (zone < 0.5) {
            vec2 d = texture2D(uDetail, vec2(bodyUv.x, vD.z)).rg;
            pc *= d.r; selfAo *= 0.4 + 0.6 * d.r; bumpH = (d.g - 0.5) * 0.007;
            float in0 = smoothstep(0.47, 0.53, vD.y);
            pc = mix(pc, vec3(0.006), in0); rgh = mix(rgh, 0.85, in0); cc *= 1.0 - in0; mtl *= 1.0 - in0;
          }
          // lettering
          float tight = 1050.0; vec2 t = vec2(-1.0), cell = vec2(0.0), size = vec2(${f(WW)}, ${f(WH)}); vec3 ink = vB.rgb;
          vec2 word = vec2(mod(vA.x, 2.0) * ${f(WW)}, ${f(wordTop)} + floor(vA.x * 0.5) * ${f(WH)}), num = vec2(mod(vH.w, 8.0) * ${f(NW)}, floor(vH.w / 8.0) * ${f(NH)});
          if (zone < 0.5) {
            if (az > 0.42 && abs(vNo.z) > 0.2 && vP.x < 0.45) { t = vec2(side * (vP.x + 0.13) / 0.80 + 0.5, 0.5 - (vP.y - 0.468 - 0.165 * (vP.x + 0.13)) / 0.135); cell = word; }
            else if (vP.x < -1.0 && vP.y > 0.55) { t = vec2(side * (vP.x + 1.66) / 0.24 + 0.5, 0.5 - (vP.y - 0.726) / 0.15); cell = num; size = vec2(${f(NW)}, ${f(NH)}); ink = vC.rgb; }
            else if (vNo.y > 0.5 && vP.x > 2.0) { t = vec2(0.5 - vP.z / 0.24, 0.5 + (vP.x - 2.26) / 0.21); cell = num; size = vec2(${f(NW)}, ${f(NH)}); ink = vC.rgb; }
            else if (abs(vNo.z) > 0.5 && vP.x > 0.6) { t = vec2(side * (vP.x - 0.98) / 0.36 + 0.5, 0.5 - (vP.y - 0.5) / 0.135); cell = vec2(mod(vH.w, 8.0) * ${f(CW)}, ${f(codeTop)} + floor(vH.w / 8.0) * ${f(CH)}); size = vec2(${f(CW)}, ${f(CH)}); }
          } else if (zone < 8.5) {
            // on the first element, following its sweep: see sheet() in scripts/car/blender/wings.py
            float w = az / 0.948, nose = 2.988 - 0.205 * pow(w, 1.8);
            if (vNo.y > 0.3) { t = vec2(0.5 - (vP.z - side * 0.52) / 0.62, (0.325 - (nose - vP.x) / (nose - 2.42 + 0.06 * w)) / 0.27); cell = word; }
          } else if (zone < 9.5) {
            if (vP.x < -2.23) { if (vNo.x < 0.0) { t = vec2(0.5 + vP.z / 0.84, 0.5 + (vP.x + 2.326) / 0.118); cell = word; } }
            else if (vNo.y > 0.3) { t = vec2(0.5 - vP.z / 0.84, 0.5 + (vP.x + 2.09) / 0.125); cell = word; }
          } else if (zone < 10.5) {
            // rear end plate: bare carbon round the lamp along its edge, the team's name and the number on both faces
            float aft = vP.x + 2.483 - 0.72 * pow(max(0.0, 0.82 - vP.y), 1.75), k = edge(0.020 - aft); pc = mix(pc, carbon, k); mtl *= 1.0 - k; rgh = mix(rgh, 0.5, k); cc = mix(cc, 0.16, k);
            float f = vNo.z < 0.0 ? -1.0 : 1.0;
            if (abs(vNo.z) > 0.5) {
              if (vP.y > 0.76) { t = vec2(f * (vP.x + 2.205) / 0.41 + 0.5, 0.5 - (vP.y - 0.815) / 0.066); cell = word; tight = 2500.0; }
              else { t = vec2(f * (vP.x + 2.215) / 0.176 + 0.5, 0.5 - (vP.y - 0.675) / 0.11); cell = num; size = vec2(${f(NW)}, ${f(NH)}); ink = vC.rgb; tight = 1450.0; }
            }
          }
          if (t.x > 0.004 && t.x < 0.996 && t.y > 0.01 && t.y < 0.99) {
            vec2 k = textureLod(uText, (cell + t * size) / ATLAS, log2(px * tight)).rg;
            // lettering turns dark or light where its own colour would vanish into the paint
            float lum = dot(ink, vec3(0.3, 0.6, 0.1)), under = dot(pc, vec3(0.3, 0.6, 0.1));
            ink = mix(ink, under > 0.25 ? vec3(0.012) : vec3(0.8), smoothstep(0.3, 0.2, abs(under - lum))); lum = dot(ink, vec3(0.3, 0.6, 0.1));
            pc = mix(pc, lum > 0.3 ? vec3(0.012) : vec3(0.8), k.g * 0.85); pc = mix(pc, ink, k.r); mtl *= 1.0 - k.r;
          }
          // road film on the low rear of the car
          #ifndef LITE
            float film = smoothstep(0.55, 0.12, vP.y) * smoothstep(1.6, -1.6, vP.x) * texture2D(uNoise, vP.xz * vec2(0.5, 1.4) + vP.y).r;
            pc = mix(pc, vec3(0.05, 0.047, 0.043), film * 0.22 * (1.0 - uWet)); ccr = mix(ccr, 0.3, film * 0.6 * (1.0 - uWet));
          #endif
          #ifndef LITE
            // rain leaves a film on the paint, with drops standing on it
            if (uWet > 0.05) {
              float film2 = uWet * (1.0 - step(0.5, vD.y)); vec2 k = (abs(vNo.y) > 0.5 ? vP.xz : abs(vNo.z) > 0.5 ? vP.xy : vP.zy) / 0.011;
              cc = max(cc, film2); ccr = mix(ccr, 0.06, film2 * 0.9); rgh = mix(rgh, rgh * 0.8, film2); sheen = mix(sheen, 1.0, film2); pc *= 1.0 - 0.16 * film2;
              float see = 1.0 - smoothstep(0.10, 0.45, px / 0.011);
              if (see > 0.0) { vec2 c = floor(k), o = fract(k) - 0.5; vec3 h = fract(sin(vec3(dot(c, vec2(12.99, 78.23)), dot(c, vec2(39.35, 11.14)), dot(c, vec2(73.16, 52.24)))) * 43758.55);
                float d = length(o - (h.xy - 0.5) * 0.5) / (0.12 + 0.22 * h.z); bumpH += see * film2 * 0.0011 * (0.3 + h.z) * sqrt(max(0.0, 1.0 - d * d)); }
            }
          #else
            cc = max(cc, uWet * 0.8 * (1.0 - step(0.5, vD.y)));
          #endif
        }
        else if (zone < 1.5) { if (vD.y > 0.5) { pc = vec3(0.006); cc = 0.0; rgh = 0.9; } }
        else if (zone < 2.5) { pc = vec3(0.013); rgh = 0.62; cc = 0.0; }
        else if (zone < 3.5) {
          pc = vec3(0.46, 0.43, 0.4); mtl = 1.0; rgh = 0.34; cc = 0.0; sheen = 1.0;
          if (vP.x < -1.88 && vP.y > 0.40 && vP.y < 0.62 && az < 0.11) {
            // exhaust: heat has coloured the metal, straw and bronze to violet and blue towards the open end; soot inside
            float n = texture2D(uNoise, vP.xz * vec2(1.3, 2.1) + vP.y * 1.7).g, s = clamp((-2.06 - vP.x) / 0.235 + (n - 0.5) * 0.5, 0.0, 1.0);
            pc = mix(vec3(0.36, 0.33, 0.29), vec3(0.42, 0.31, 0.17), smoothstep(0.0, 0.35, s)); pc = mix(pc, vec3(0.31, 0.20, 0.16), smoothstep(0.3, 0.55, s)); pc = mix(pc, vec3(0.21, 0.165, 0.23), smoothstep(0.5, 0.75, s)); pc = mix(pc, vec3(0.17, 0.22, 0.33), smoothstep(0.7, 1.0, s));
            rgh = 0.27 + 0.16 * n;
            float soot = smoothstep(0.02, 0.45, vD.y); pc = mix(pc, vec3(0.013, 0.012, 0.011), soot); mtl = 1.0 - soot; rgh = mix(rgh, 0.8, soot); sheen = 1.0 - 0.6 * soot;
            glow = vec3(0.9, 0.12, 0.012) * smoothstep(0.62, 1.0, vD.y) * vZ.y * vZ.y * vZ.y;
          }
          else if (vD.y > 0.5) { pc = vec3(0.01); mtl = 0.0; }
        }
        else if (zone < 4.5) {
          vec3 h = vec3(vP.x, vP.y - 0.735, az) / 1.05; float eye = h.y - 0.009 - (h.x - 0.1) * 0.12;
          float glass = edge(0.0395 - abs(eye)) * edge(h.x + 0.004), strip = edge(eye - 0.022) * glass;
          float a = fract(vH.w * 0.37), k = h.y - 0.052 + h.x * (0.5 - a) * 0.7;
          pc = vH.rgb;
          pc = mix(pc, a > 0.5 ? vec3(0.78) : vec3(0.02), edge(abs(k) - 0.016) * edge(k) * (a > 0.35 ? 1.0 : 0.0));
          pc = mix(pc, a > 0.5 ? vec3(0.02) : vec3(0.8), edge(0.0055 - abs(k - 0.012)));
          pc = mix(pc, vC.rgb, edge(0.024 - az) * edge(h.y - 0.05) + edge(-0.055 - h.y) * edge(0.03 - h.x) * 0.9);
          pc = mix(pc, vec3(0.05, 0.065, 0.1), glass); pc = mix(pc, vB.rgb * 0.8, strip);
          pc = mix(pc, vec3(0.01), edge(0.0022 - abs(abs(eye) - 0.0405)) * edge(h.x + 0.006));
          mtl = 0.85 * glass * (1.0 - strip); rgh = mix(0.34, 0.09, glass); cc = 1.0; ccr = 0.03;
        }
        else if (zone < 5.5) {
          pc = vec3(0.10, 0.004, 0.003); glow = vec3(8.0, 0.10, 0.04) * vB.w; cc = 1.0; sheen = 1.0; rgh = 0.35;
          if (vP.x < -2.37 && az < 0.045 && vP.y < 0.40) {
            // rain light: rows of lamps behind one glass, see LAMP in scripts/car/blender/floor.py
            float r = length(fract(vec2(vP.z / 0.01825, (vP.y - 0.334) / 0.0184 + 0.5)) - 0.5), fine = 1.0 - smoothstep(0.22, 0.6, px / 0.018), lamp = smoothstep(0.42, 0.33, r), core = smoothstep(0.30, 0.05, r);
            pc = mix(vec3(0.06, 0.003, 0.003), mix(vec3(0.014, 0.002, 0.002), vec3(0.17, 0.012, 0.010) * (0.6 + 0.9 * core), lamp), fine); rgh = 0.25;
            glow = vB.w * mix(vec3(6.2, 0.10, 0.04), mix(vec3(0.9, 0.006, 0.003), vec3(6.5, 0.10, 0.04) + vec3(5.0, 1.1, 0.6) * core, lamp), fine);
          }
        }
        else if (zone < 6.5) { pc = mix(vec3(0.012), vec3(0.72, 0.68, 0.02), mod(vA.w, 2.0)); rgh = 0.4; }
        else if (zone < 7.5) { pc = vec3(0.008); rgh = 0.2; cc = 0.35; ccr = 0.08; glow = screen(onWheel(), vA.w, vZ.y, floor(vC.w * 0.5)); }
        else if (zone < 11.5) { pc = vec3(0.75, 0.78, 0.8); mtl = 1.0; rgh = 0.05; cc = 0.0; }
        else if (zone < 12.5) { // race suit: cloth in the team's colour, a band of the second one round the arms
          float fold = 0.5 * (texture2D(uNoise, vP.xy * 1.9).g + texture2D(uNoise, vP.zy * 1.9 + 0.31).g);
          pc = mix(sheet.rgb * 0.55 + 0.004, vB.rgb * 0.6 + 0.01, step(0.5, vD.y)) * (0.75 + 0.5 * fold); rgh = 0.92; cc = 0.0; sheen = 0.6; bumpH = (fold - 0.5) * 0.008; }
        else if (zone > 14.5 && zone < 15.5) { // halo: painted outside, black towards the driver
          float k = smoothstep(0.4, 0.6, vD.y);
          pc = mix(vec3(0.013), mix(carbon, sheet.rgb, sheet.a), k); mtl = vA.z * k * sheet.a; rgh = mix(0.55, mix(0.62, 0.36, vA.y), k); cc = mix(0.12, mix(0.25, 1.0, vA.y), k); ccr = mix(0.3, mix(0.35, 0.05, vA.y), k); sheen = mix(0.5, 1.0, k); }
        else if (zone > 16.5 && zone < 17.5) { // the steering wheel's face
          pc = mix(vec3(0.0125) * mix(1.0, weave, 0.35), vec3(0.62), printed(onWheel())); rgh = 0.55; cc = 0.1; ccr = 0.4; }
        else if (zone > 17.5 && zone < 18.5) { pc = vec3(0.017); rgh = 0.82; cc = 0.0; sheen = 0.7; }
        else if (zone > 25.5 && zone < 26.5) { // gloves: knitted back in the team's colour, suede inside
          vec2 k = fract((abs(vNo.y) > 0.6 ? vP.xz : vP.xy) / 0.0021) - 0.5; float knit = 1.0 - smoothstep(0.15, 0.5, px / 0.0021);
          vec3 back = sheet.rgb * 0.42 + 0.006, hem = vB.rgb * 0.7 + 0.01;
          pc = vD.y > 0.75 ? hem : vD.y > 0.12 ? back : vec3(0.018); pc *= 1.0 - 0.5 * knit * dot(k, k) * 4.0 * step(0.12, vD.y); rgh = 0.9; cc = 0.0; sheen = 0.5; }
        else if (zone > 26.5 && zone < 27.5) { // belts
          float rib = 1.0 - smoothstep(0.2, 0.6, px / 0.0016), k = mod(vA.x, 3.0);
          pc = (k < 0.5 ? vec3(0.30, 0.012, 0.014) : k < 1.5 ? vec3(0.02, 0.045, 0.20) : vec3(0.035)) * (1.0 - 0.45 * rib * abs(fract(vP.z / 0.0016) - 0.5) * 2.0); rgh = 0.8; cc = 0.0; sheen = 0.6; }
        else if (zone > 27.5 && zone < 28.5) { // cushion: a painted lid on dark foam
          float k = edge((vD.y - 0.5) * 0.012), grain = texture2D(uNoise, vP.xz * 6.0 + vP.y * 5.0).g; pc = mix(vec3(0.011) * (0.7 + 0.6 * grain), sheet.rgb * 0.8, k) * (1.0 - 0.6 * edge(0.0012 - abs((vD.y - 0.5) * 0.012))); rgh = mix(0.85, 0.5, k); cc = 0.3 * k; ccr = 0.3; sheen = mix(0.5, 0.9, k); }
        else if (zone > 28.5 && zone < 29.5) { float i = floor(vD.y * 8.0); pc = KNOB[int(clamp(i < 4.0 && vP.z < 0.0 ? mod(i + 2.0, 6.0) : i, 0.0, 7.0))]; rgh = 0.45; cc = 0.3; ccr = 0.25; }
        else if (zone > 29.5) { pc = vec3(0.0125) * mix(1.0, weave, 0.5); rgh = 0.62; cc = 0.0; sheen = 0.5; }
        else if (zone > 15.5 && zone < 16.5) {
          // a broken end: torn layers of carbon round a honeycomb core
          vec2 h = vP.zy / 0.011; h.x += 0.5 * mod(floor(h.y), 2.0); vec2 c = fract(h) - 0.5; float cell = smoothstep(0.30, 0.46, max(abs(c.x), abs(c.y)));
          float n = texture2D(uNoise, vP.zy * 7.0).g, f = texture2D(uNoise, vec2(vP.z * 31.0, vP.y * 3.0)).r;
          pc = mix(vec3(0.010), mix(vec3(0.055, 0.05, 0.042), vec3(0.03), f), cell * step(0.45, n)); rgh = 0.85; cc = 0.0; bumpH = 0.004 * (n + cell * 0.4);
        }
        else { pc = vec3(0.016); rgh = 0.42; cc = 0.55; }
        #ifdef BREAKS
          if (vZ.z > 0.015 && (painted || zone < 1.5)) {
            // scraped: paint gone down to the carbon, long scratches along the car, dirt
            float a = texture2D(uNoise, vec2(vP.x * 0.55 + vP.z * 0.3, vP.y * 1.3 + abs(vP.z) * 0.8)).r, b = texture2D(uNoise, vec2(vP.x * 0.45, (vP.y + vP.z) * 6.5)).g, d = texture2D(uNoise, vP.xz * 3.1 + vP.y * 2.0).g;
            float s = smoothstep(0.78 - 0.62 * vZ.z, 0.84 - 0.62 * vZ.z, a * 0.7 + b * 0.35), line = smoothstep(0.60, 0.68, b) * smoothstep(0.0, 0.25, vZ.z);
            pc = mix(pc, carbon * (0.8 + 0.9 * d), s); pc = mix(pc, vec3(0.16, 0.155, 0.15), line * (0.25 + 0.5 * s)); rgh = mix(rgh, 0.7, max(s, line)); cc *= 1.0 - 0.9 * s; mtl *= 1.0 - s; bumpH -= 0.002 * s;
          }
        #endif
        diffuseColor.rgb = pc;`);
  };
  m.customProgramCacheKey = () => `car-body-${lite}-${breaks ? 1 : 0}`;
  return m;
}

export function wheelMaterial(W: WorldUniforms, P: CarPaint) {
  const lite = liteTier(), m = new THREE.MeshStandardMaterial({ roughness: 0.85 });
  const own = { uText: { value: P.text }, uInk: { value: ["#d81f28", "#f2c21a", "#e8eaec", "#37a844", "#2272d8"].map((c) => new THREE.Color(c)) } };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, own);
    carLight(s, W, lite);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>${lite ? "\n#define LITE" : ""}
        attribute vec4 aD, iT, iV, iU; flat varying float vZone; flat varying vec4 vT, vV; varying vec3 vL; varying float vAo;`)
      .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>
        // a turning cover is seen as the average of its scoops
        if (abs(mod(aD.x + 0.01, 32.0) - 23.0) < 0.5) { float r = length(position.xy); objectNormal = mix(objectNormal, normalize(vec3(-position.xy / max(r, 0.01) * 0.15, 1.0)), iT.y * smoothstep(0.072, 0.085, r)); }`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vZone = mod(aD.x + 0.01, 32.0);
        vAo = aD.y / 255.0; vT = iT; vV = iV; vL = position;
        #ifndef LITE
        if (vZone > 19.5 && vZone < 21.5) {
          // rubber gives way: flat where it meets the road, bulging just above, dragged sideways in a corner
          mat3 T = mat3(instanceMatrix); vec3 rel = T * transformed, axle = T * vec3(0.0, 0.0, 1.0);
          float h = dot(rel, iU.xyz) + ${f(WHEEL_R)} - iU.w, r = length(position.xy), low = smoothstep(0.10, 0.0, h) * smoothstep(0.24, 0.33, r);
          rel += iU.xyz * max(0.0, 0.001 - h) + axle * low * (iV.w + sign(position.z) * iU.w * 0.7 * smoothstep(0.36, 0.33, r));
          transformed = rel * T;
        }
        #endif`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", /* glsl */ `#include <common>
        flat varying float vZone; flat varying vec4 vT, vV; varying vec3 vL; varying float vAo; uniform sampler2D uText; uniform vec3 uInk[5];`)
      .replace("#include <color_fragment>", /* glsl */ `
        zone = floor(vZone); glow = vec3(0.0); bumpH = 0.0; selfAo = vAo; mtl = 0.0; rgh = 0.8; pc = vec3(0.02);
        px = max(1e-5, max(length(dFdx(vL)), length(dFdy(vL))));
        float r = length(vL.xy), a = atan(vL.y, vL.x + 1e-6), blur = vT.y, comp = vT.x, heat = vT.z;
        vec3 hot = vec3(1.0, 0.20, 0.025) * heat * heat * 7.0 + vec3(0.5, 0.28, 0.08) * pow(heat, 6.0) * 5.0;
        if (zone > 19.5 && zone < 21.5) zone = r > 0.3515 ? 20.0 : 21.0;
        if (zone > 19.5 && zone < 20.5) {
          // tread: a scuffed slick, or the cuts of a wet-weather tyre
          float n = texture2D(uNoise, vec2(a * 0.6366, vL.z * 1.3)).g, fine = texture2D(uNoise, vec2(a * 1.9099, vL.z * 5.0)).r;
          float line = texture2D(uNoise, vec2(a * 0.1592, vL.z * 9.0)).g;
          pc = vec3(0.0165, 0.016, 0.0155) * (0.75 + 0.7 * mix(mix(n, fine, 0.5), line, blur)); rgh = 0.72 + 0.2 * n;
          if (comp > 2.5) {
            float w = abs(vL.z), arc = a * 0.36, full = step(3.5, comp);
            float q = arc * mix(13.0, 9.6, full) * 0.7 + w * mix(4.2, 3.0, full) + 0.6 * sin(w * 24.0) * (1.0 - full);
            float cut = edge((abs(fract(q) - 0.5) - mix(0.40, 0.36, full)) * 0.1) * smoothstep(0.004, 0.012, w);
            float rib = edge(mix(0.0028, 0.0065, full) - abs(w - mix(0.045, 0.04, full))) + full * edge(0.0055 - abs(w - 0.105));
            float g = max(mix(cut, 0.24, blur), rib);
            pc *= 1.0 - 0.75 * g; selfAo *= 1.0 - 0.6 * g; bumpH = -0.004 * g * (1.0 - blur);
          }
          rgh = mix(rgh, 0.35, uWet * 0.7);
        } else if (zone < 21.5) {
          pc = vec3(0.0135); rgh = 0.62;
          if (vL.z > 0.0) {
            // the band is broken by the compound's name; both smear along the turn as a camera shutter would show them
            vec2 t = vec2(fract(-a / 3.14159265 + 0.25), (0.3345 - r) / 0.054); float turn = vT.w / 3.14159265;
            if (t.y > 0.0 && t.y < 1.0) {
              float d = abs(t.x - 0.5), s = max(px / r * 0.25, turn * 0.5);
              float arc = smoothstep(0.285 - s, 0.285 + s, d) * (edge(0.0115 - abs(r - 0.3125)) + 0.9 * edge(0.0016 - abs(r - 0.2945)));
              vec2 cell = vec2(mod(comp, 2.0) * ${f(RW)}, ${f(ringTop)} + floor(comp * 0.5) * ${f(RH)}); float k = 0.0;
              #ifdef LITE
                const int TAPS = 1;
              #else
                const int TAPS = 5;
              #endif
              for (int i = 0; i < TAPS; i++) { float x = t.x + (float(i) + 0.5 - 0.5 * float(TAPS)) / float(TAPS) * turn; if (abs(x - 0.5) < 0.3) k += textureLod(uText, (cell + vec2(x, clamp(t.y, 0.03, 0.97)) * vec2(${f(RW)}, ${f(RH)})) / vec2(${f(TEXT.w)}, ${f(TEXT.h)}), log2(max(px * 970.0, turn * 60.0))).r; }
              pc = mix(pc, uInk[int(comp + 0.5)] * 1.05, max(arc, k / float(TAPS)));
            }
          }
          bumpH = 0.0005 * (smoothstep(0.0012, 0.0, abs(r - 0.3395)) + smoothstep(0.0012, 0.0, abs(r - 0.2475)) + smoothstep(0.0012, 0.0, abs(r - 0.2515)));
          rgh = mix(rgh, 0.3, uWet * 0.6);
        } else if (zone < 22.5) { pc = vec3(0.09, 0.09, 0.095); mtl = 0.9; rgh = 0.36; }
        else if (zone < 23.5) {
          // cover: swept ribs, a ring in the team colour and a row of outlets over the brake
          float f0 = fract(a * 1.27324 + (r - 0.07) * 3.4); // the scoops pressed into it: see wheel() in scripts/car/blender/running.py
          float rib = smoothstep(0.0, 0.10, f0) * (1.0 - f0) * smoothstep(0.078, 0.100, r) * smoothstep(0.204, 0.184, r);
          pc = vec3(0.021, 0.0215, 0.023) * mix(1.0 + 0.5 * rib, 1.1, blur); rgh = 0.32;
          pc = mix(pc, vV.rgb, edge(0.0032 - abs(r - 0.2175)));
          float slot = edge(0.0036 - abs(r - 0.2015)) * mix(edge((0.34 - abs(fract(a * 3.8197) - 0.5)) * 0.05), 0.7, blur);
          pc *= 1.0 - 0.8 * slot; glow = hot * slot * 0.05 * smoothstep(0.5, 0.95, heat);
          pc = mix(pc, vV.rgb * 0.8, edge(0.0025 - abs(r - 0.0785)));
        }
        else if (zone < 24.5) { pc = mix(vec3(0.55), vV.rgb, 0.6); mtl = 0.8; rgh = 0.3; }
        else { pc = vec3(0.03); mtl = 0.5; rgh = 0.5; }
        if (zone < 13.5) { pc = vec3(0.05, 0.045, 0.045); rgh = 0.5; mtl = 0.0; glow = hot; }
        diffuseColor.rgb = pc;`);
  };
  m.customProgramCacheKey = () => `car-wheel-${lite}`;
  return m;
}
