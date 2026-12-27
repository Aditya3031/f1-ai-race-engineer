/**
 * The car: a generic 2022-25 ground-effect Formula 1 chassis drawn to the
 * regulation dimensions (3.6 m wheelbase, 2 m wide, 18 inch wheels). It is not a
 * copy of any team's bodywork.
 *
 * Car space in metres: +x forward, +y up, +z right, origin on the ground midway
 * between the axles. Only the right half is built; the replay mirrors it.
 */
import { chain, clamp, cosine, curve, ellipsoid, even, foilT, Loft, Mesh, mix, outline, plateT, plateU, polygonise, reduce, roundBox, settle, smax, smin, smoothPath, step01 } from "./kernel.mjs";

/** Material of each vertex. Keep in step with ZONE in frontend/components/replay/engine/car.ts */
export const Z = { paint: 0, carbon: 1, satin: 2, metal: 3, helmet: 4, light: 5, tcam: 6, screen: 7, wingF: 8, wingR: 9, plateR: 10, glass: 11, suit: 12, glow: 13, plateF: 14, halo: 15, tread: 20, side: 21, rim: 22, cover: 23, nut: 24, barrel: 25 };
/** What moves a vertex besides the car itself. */
export const RIG = { fixed: 0, armF: 1, armR: 2, wheel: 3, head: 4, upF: 5, upR: 6 };

const AF = 1.8, AR = -1.8, TF = 0.835, TR = 0.785, PI = Math.PI;
/** rear edge of the DRS flap, about which it opens */
export const HINGE = [-2.405, 0.925];

// ------------------------------------------------------------- bodywork

// x, underside, top, half width low, half width high, crown
const CHASSIS = [
  [2.925, 0.164, 0.18, 0.03, 0.036, 0.004], [2.912, 0.146, 0.204, 0.07, 0.072, 0.01], [2.84, 0.136, 0.252, 0.092, 0.092, 0.013], [2.68, 0.146, 0.318, 0.1, 0.102, 0.014],
  [2.45, 0.182, 0.396, 0.106, 0.117, 0.014], [2.15, 0.22, 0.469, 0.112, 0.141, 0.014], [1.85, 0.258, 0.528, 0.12, 0.17, 0.014], [1.55, 0.27, 0.574, 0.136, 0.205, 0.014],
  [1.25, 0.254, 0.608, 0.168, 0.244, 0.015], [0.95, 0.206, 0.633, 0.232, 0.286, 0.015], [0.7, 0.136, 0.65, 0.296, 0.32, 0.013], [0.45, 0.082, 0.665, 0.336, 0.346, 0.01],
  [0.15, 0.058, 0.688, 0.36, 0.362, 0.006], [-0.15, 0.055, 0.706, 0.362, 0.352, 0.004], [-0.35, 0.055, 0.69, 0.352, 0.325, 0.012], [-0.6, 0.055, 0.62, 0.325, 0.275, 0.03],
  [-1, 0.06, 0.52, 0.275, 0.21, 0.04], [-1.4, 0.075, 0.44, 0.19, 0.15, 0.04], [-1.8, 0.17, 0.41, 0.112, 0.1, 0.03], [-2.1, 0.255, 0.4, 0.07, 0.064, 0.016], [-2.42, 0.29, 0.375, 0.052, 0.048, 0.008],
];
/** Flat top and floor with tight corners; the sides lean in towards the floor. */
const chassis = new Loft(CHASSIS.map(([x, b, t, wb, wt, c]) => {
  const k = Math.min(1, (t - b) / 0.16);
  return [x, [[b, 0], [b, wb * 0.6], [b, wb * 0.92], [b + 0.022 * k, wb + 0.007 * k], [mix(b, t, 0.36), mix(wb, wt, 0.46) + 0.004], [mix(b, t, 0.66), mix(wb, wt, 0.88) + 0.004], [t - c - 0.04 * k, wt + 0.003], [t - c - 0.01 * k, wt - 0.008 * k], [t - c * 0.45, wt * 0.62], [t, 0]]];
}));

// roll hoop and engine cover: shoulders, the neck under the intake, the intake itself, spine
const FRONT = [[0.5, 0], [0.5, 0.2], [0.6, 0.235], [0.68, 0.205], [0.735, 0.135], [0.775, 0.086], [0.815, 0.076], [0.86, 0.1], [0.912, 0.112], [0.963, 0.092], [0.993, 0.044], [0.997, 0]];
const cover = new Loft([
  [-0.1, FRONT], [-0.24, FRONT],
  [-0.44, [[0.46, 0], [0.46, 0.27], [0.57, 0.262], [0.655, 0.215], [0.715, 0.152], [0.76, 0.11], [0.81, 0.097], [0.862, 0.106], [0.915, 0.107], [0.964, 0.084], [0.99, 0.038], [0.993, 0]]],
  [-0.7, [[0.42, 0], [0.42, 0.3], [0.53, 0.28], [0.62, 0.222], [0.68, 0.17], [0.73, 0.132], [0.785, 0.111], [0.84, 0.098], [0.89, 0.079], [0.935, 0.054], [0.957, 0.025], [0.96, 0]]],
  [-1.0, [[0.38, 0], [0.38, 0.29], [0.47, 0.265], [0.555, 0.208], [0.615, 0.165], [0.665, 0.13], [0.715, 0.103], [0.767, 0.079], [0.815, 0.056], [0.858, 0.035], [0.88, 0.016], [0.883, 0]]],
  [-1.35, [[0.33, 0], [0.33, 0.25], [0.4, 0.222], [0.47, 0.178], [0.525, 0.142], [0.572, 0.112], [0.62, 0.086], [0.667, 0.063], [0.712, 0.043], [0.752, 0.027], [0.773, 0.013], [0.776, 0]]],
  [-1.7, [[0.28, 0], [0.28, 0.18], [0.34, 0.163], [0.4, 0.138], [0.447, 0.113], [0.487, 0.09], [0.525, 0.071], [0.563, 0.053], [0.6, 0.037], [0.635, 0.024], [0.656, 0.012], [0.659, 0]]],
  [-2.06, [[0.3, 0], [0.3, 0.09], [0.335, 0.1], [0.375, 0.096], [0.41, 0.086], [0.44, 0.075], [0.47, 0.062], [0.5, 0.048], [0.525, 0.034], [0.545, 0.022], [0.556, 0.011], [0.558, 0]]],
]);
/** Raised shoulder from the halo mount down to the tail, leaving a channel over the sidepod. */
const shoulder = chain(smoothPath([[0.22, 0.635, 0.312], [-0.1, 0.656, 0.306], [-0.45, 0.654, 0.277], [-0.8, 0.598, 0.236], [-1.2, 0.507, 0.186], [-1.6, 0.42, 0.137], [-1.94, 0.362, 0.096]], 28), (t) => 0.034 + 0.03 * step01(0, 0.3, t) - 0.03 * step01(0.3, 1, t));

// sidepod: foot, undercut (two points), belly, widest point, top edge, channel, root
const pod = new Loft([
  [0.74, 0.1, 0.32, 0.24, 0.322, 0.41, 0.335, 0.478, 0.55, 0.545, 0.742, 0.63, 0.7, 0.646, 0.5, 0.65], [0.48, 0.09, 0.34, 0.23, 0.336, 0.4, 0.355, 0.462, 0.6, 0.54, 0.775, 0.632, 0.722, 0.64, 0.52, 0.65],
  [0.18, 0.075, 0.375, 0.2, 0.362, 0.35, 0.4, 0.41, 0.665, 0.508, 0.796, 0.622, 0.728, 0.612, 0.53, 0.645], [-0.18, 0.07, 0.43, 0.17, 0.425, 0.275, 0.49, 0.325, 0.722, 0.447, 0.797, 0.585, 0.712, 0.562, 0.52, 0.62],
  [-0.52, 0.07, 0.485, 0.14, 0.5, 0.205, 0.58, 0.246, 0.738, 0.372, 0.778, 0.526, 0.672, 0.496, 0.49, 0.57], [-0.86, 0.07, 0.515, 0.12, 0.545, 0.155, 0.612, 0.184, 0.7, 0.296, 0.718, 0.444, 0.606, 0.42, 0.44, 0.5],
  [-1.18, 0.07, 0.49, 0.108, 0.515, 0.132, 0.558, 0.15, 0.608, 0.226, 0.612, 0.35, 0.51, 0.35, 0.37, 0.43], [-1.5, 0.07, 0.4, 0.1, 0.41, 0.118, 0.436, 0.132, 0.462, 0.178, 0.46, 0.266, 0.385, 0.285, 0.29, 0.36],
  [-1.8, 0.09, 0.26, 0.11, 0.265, 0.125, 0.275, 0.14, 0.285, 0.172, 0.28, 0.228, 0.235, 0.25, 0.19, 0.31], [-2.0, 0.11, 0.15, 0.12, 0.155, 0.135, 0.16, 0.15, 0.165, 0.18, 0.16, 0.22, 0.13, 0.24, 0.11, 0.28],
].map(([x, b, f, ...r]) => [x, [[b, 0], [b, f * 0.6], [b, f], [r[0], r[1]], [r[2], r[3]], [r[4], r[5]], [r[6], r[7]], [r[8], r[9]], [r[10], r[11]], [r[12], r[11] * 0.6], [r[12], 0]]]));
/** Front edge of the sidepod: the upper lip leads, the outer end is swept back. */
const lip = (x, y, z) => x - 0.5 - (y - 0.5) * 0.85 + (z - 0.42) * 0.3;

const opening = outline([[-0.285, 0], [-0.285, 0.16], [-0.265, 0.24], [-0.1, 0.262], [0.15, 0.262], [0.4, 0.236], [0.6, 0.178], [0.725, 0.1], [0.745, 0]]);
const hollow = outline([[-0.16, 0], [-0.16, 0.09], [-0.125, 0.148], [0, 0.162], [0.2, 0.17], [0.45, 0.17], [0.7, 0.16], [0.7, 0]]);

function skin(x, y, z) {
  const a = chassis.d(x, y, z);
  // the neck is set back under the intake
  const c = smax(Math.max(cover.at(x, y, z), cover.x0 - x), x + 0.232 + 0.05 * Math.exp(-(((y - 0.795) / 0.034) ** 2)), 0.012);
  let d = smin(a, c, 0.045);
  if (x < 0.4) d = smin(d, shoulder(x, y, z), 0.05);
  const p = smax(Math.max(pod.at(x, y, z), pod.x0 - x), lip(x, y, z), 0.016);
  return smin(d, p, mix(0.055, 0.026, step01(-0.7, 0.2, x)));
}
function cuts(x, y, z) {
  const inlet = x > 0.05 ? smax(smax(pod.at(x, y, z) + 0.022, 0.4 - y, 0.02), Math.max(0.4 - z, 0.1 - x), 0.02) : 0.05 + 0.1 - x;
  const air = x < 0 && x > -0.7 ? smax(cover.at(x, y, z) + 0.017, Math.max(0.846 - y, -0.62 - x), 0.012) : 0.1;
  const seat = x < 0.85 && x > -0.45 ? smax(Math.max(opening(x, z), 0.3 - y), Math.min(y - 0.775, -0.12 - x), 0.02) : 0.1;
  const tail = x < -1.85 ? Math.max(cover.at(x, y, z) + 0.016, x + 1.96, 0.35 - y) : 0.1;
  return [inlet, air, seat, tail];
}
function body(x, y, z0) {
  const z = Math.abs(z0), [inlet, air, seat, tail] = cuts(x, y, z);
  let d = skin(x, y, z);
  d = smax(d, -inlet, 0.013);
  d = smax(d, -air, 0.008);
  d = smax(d, -seat, 0.024);
  d = smax(d, -tail, 0.008);
  // splitter across the intake
  if (x < -0.15 && x > -0.6 && y > 0.76) d = Math.min(d, Math.max(cover.at(x, y, z) + 0.004, Math.abs(y - 0.9) - 0.005, x + 0.285, -0.55 - x));
  return d;
}
/** above 0.5 inside the openings */
const inside = (x, y, z) => { const o = skin(x, y, z), c = cuts(x, y, z); return 0.5 + (Math.max(...c.map((v) => -v)) - o - 0.007) / 0.05; };

const rail = smoothPath([[0.742, 0.886, 0], [0.73, 0.887, 0.06], [0.69, 0.888, 0.125], [0.61, 0.889, 0.19], [0.49, 0.888, 0.245], [0.34, 0.883, 0.282], [0.16, 0.872, 0.299], [0, 0.853, 0.3], [-0.13, 0.82, 0.295], [-0.235, 0.77, 0.288], [-0.31, 0.69, 0.278]], 34);
const hoop = chain(rail, (t) => 0.0245 + 0.012 * step01(0.86, 1, t), [0.82, 1.06, 0.82]);
const post = chain(smoothPath([[0.738, 0.884, 0], [0.775, 0.84, 0], [0.84, 0.735, 0], [0.915, 0.615, 0]], 10), (t) => 0.02 + 0.012 * step01(0.6, 1, t), [0.62, 0.62, 1.05]);
const halo = (x, y, z) => smin(hoop(x, y, Math.abs(z)), post(x, y, z), 0.034);

const rest = (x, y, z) => smax(smax(opening(x, z) + 0.004, -hollow(x, z), 0.03), Math.max(y - 0.752 + 0.1 * step01(-0.02, 0.3, x), 0.5 - y, x - 0.31), 0.028);

const helmet = (X, Y, Z0) => {
  const x = X / 1.05, y = (Y - 0.735) / 1.05 + 0.735, z = Z0 / 1.05;
  let d = smin(ellipsoid(x - 0.012, y - 0.744, z, 0.15, 0.128, 0.121), ellipsoid(x - 0.078, y - 0.672, z, 0.096, 0.074, 0.092), 0.07);
  d = smin(d, ellipsoid(x + 0.06, y - 0.7, z, 0.096, 0.085, 0.104), 0.05);
  d = smin(d, ellipsoid(x + 0.135, y - 0.792, z, 0.034, 0.012, 0.07), 0.03);
  const eye = y - 0.744 - (x - 0.1) * 0.12;
  d -= 0.0035 * step01(0.045, 0.039, Math.abs(eye)) * step01(0.0, 0.03, x);
  return smax(d, 0.6 - y, 0.02);
};

const WHEEL = [0.4, 0.578, 0], TILT = 0.42;
/** steering wheel frame: a along the column towards the driver, b up the rim */
const onWheel = (x, y) => { const dx = x - WHEEL[0], dy = y - WHEEL[1]; return [-dx * Math.cos(TILT) + dy * Math.sin(TILT), dx * Math.sin(TILT) + dy * Math.cos(TILT)]; };
const offWheel = (a, b, z) => [WHEEL[0] - a * Math.cos(TILT) + b * Math.sin(TILT), WHEEL[1] + a * Math.sin(TILT) + b * Math.cos(TILT), z];
const helm = (x, y, z0) => {
  const z = Math.abs(z0), [a, b] = onWheel(x, y);
  let d = roundBox(a, b - 0.004, z, 0.013, 0.056 - 0.12 * Math.max(0, z - 0.085), 0.126, 0.01);
  d = smin(d, Math.hypot(a - 0.004, z - 0.127, Math.max(0, Math.abs(b) - 0.052)) - 0.016, 0.015);
  d = smax(d, -(Math.hypot(b + 0.062, z - 0.06) - 0.03), 0.01);
  return smin(d, Math.max(Math.hypot(b, z) - 0.03, a, -0.09 - a), 0.01);
};
const glove = (x, y, z0) => { const z = Math.abs(z0), [a, b] = onWheel(x, y); return smin(ellipsoid(a + 0.004, b - 0.006, z - 0.136, 0.032, 0.046, 0.028), ellipsoid(a - 0.03, b - 0.03, z - 0.112, 0.016, 0.014, 0.024), 0.02); };
const arm = chain(smoothPath([[-0.03, 0.545, 0.17], [0.08, 0.47, 0.215], [0.2, 0.475, 0.205], [0.352, 0.565, 0.148]], 12), (t) => 0.056 - 0.022 * t);
const torso = (x, y, z0) => { const z = Math.abs(z0); return smin(smin(ellipsoid(x + 0.04, y - 0.44, z, 0.13, 0.19, 0.2), ellipsoid(x + 0.03, y - 0.55, z - 0.11, 0.075, 0.06, 0.1), 0.06), arm(x, y, z), 0.03); };

const mirror = (x, y, z) => smax(roundBox(x - 0.735, y - 0.748, z - 0.57, 0.06, 0.034, 0.112, 0.012), ellipsoid(x - 0.69, y - 0.748, z - 0.57, 0.112, 0.05, 0.152), 0.014);
/** Camera above the roll hoop: a wing-shaped housing on a short stalk. */
const tcam = (x, y, z) => smin(ellipsoid(x + 0.4, y - 1.01, z, 0.062, 0.05, 0.02), smax(roundBox(x + 0.392, y - 1.058, z, 0.055, 0.02, 0.122, 0.012), ellipsoid(x + 0.41, y - 1.058, z, 0.078, 0.028, 0.2), 0.01), 0.02);

// ------------------------------------------------------------- wings

const FW = 0.945;
/** Front wing as one curved sheet; the four elements are slices of it. */
function sheet(s, t) {
  const xl = 3 - 0.012 * step01(0, 0.16, t) - 0.2 * t ** 1.8, xt = 2.425 - 0.055 * t;
  const yl = 0.108 + 0.026 * Math.sin(PI * clamp((t - 0.1) / 0.75, 0, 1)) - 0.038 * step01(0.72, 1, t);
  const yt = 0.27 + 0.052 * step01(0.06, 0.34, t) - 0.118 * step01(0.42, 1, t);
  return [mix(xl, xt, s), yl + (yt - yl) * (0.16 * s + 0.84 * s * s)];
}
const SLICE = [[0, 0.385], [0.355, 0.59], [0.565, 0.79], [0.765, 1]];

const END_F = [[0.043, 2.8, 2.272, 0.984], [0.085, 2.802, 2.27, 0.966], [0.15, 2.77, 2.268, 0.953], [0.22, 2.69, 2.27, 0.95], [0.28, 2.595, 2.283, 0.956], [0.328, 2.485, 2.31, 0.968]];
const END_R = [[0.3, -2.14, -2.31, 0.424], [0.4, -2.112, -2.342, 0.44], [0.48, -2.08, -2.368, 0.458], [0.545, -2.028, -2.402, 0.474], [0.61, -1.984, -2.438, 0.487], [0.7, -1.96, -2.465, 0.497], [0.8, -1.945, -2.48, 0.501], [0.87, -1.945, -2.483, 0.499], [0.905, -1.962, -2.48, 0.491], [0.926, -1.995, -2.473, 0.477], [0.934, -2.035, -2.463, 0.461]];

// floor: x, half width, top at the root, top at the edge, thickness
const FLOOR = [[-2.19, 0.53, 0.348, 0.345, 0.014], [-2.05, 0.535, 0.262, 0.258, 0.014], [-1.85, 0.54, 0.165, 0.16, 0.014], [-1.6, 0.545, 0.1, 0.096, 0.016], [-1.42, 0.565, 0.088, 0.08, 0.018], [-1.28, 0.665, 0.088, 0.078, 0.018], [-1.12, 0.745, 0.09, 0.078, 0.018], [-0.9, 0.762, 0.094, 0.08, 0.018], [-0.4, 0.765, 0.098, 0.082, 0.018], [0.1, 0.768, 0.112, 0.094, 0.018], [0.4, 0.788, 0.146, 0.126, 0.018], [0.65, 0.775, 0.196, 0.172, 0.016], [0.85, 0.735, 0.238, 0.216, 0.014], [0.98, 0.672, 0.26, 0.242, 0.012], [1.06, 0.6, 0.27, 0.255, 0.009], [1.1, 0.5, 0.274, 0.262, 0.004]];
const floorAt = (x) => curve(FLOOR, x);
const roof = (x, z) => { const [w, a, b, t] = floorAt(x); return mix(a, b, clamp((z - 0.12) / (w - 0.12), 0, 1) ** 2) - t; };

const smoothTable = (T) => (v) => { const y = mix(T[0][0], T[T.length - 1][0], v); return [y, ...curve(T, y)]; };
const endF = smoothTable(END_F), endR = smoothTable(END_R);

/** Everything except the reduced solids, at three levels of detail. */
function trim(L) {
  const m = new Mesh(), hi = L === 0, C = [16, 8, 4][L], U = cosine(C), P = (n) => (L === 2 ? even(n) : plateU(n, 0.02));
  const T = (t) => (L === 2 ? () => t : plateT(t, 0.02));

  // front wing
  const els = L === 2 ? [[0, 0.5], [0.5, 1]] : SLICE;
  els.forEach(([s0, s1], k) => {
    const z0 = k ? 0.075 : 0, chord = (t) => 0.6 * (s1 - s0) * mix(1.06, 0.96, t), n = [22, 9, 4][L];
    m.shell((u, v) => { const z = mix(z0, FW + 0.008, v), t = z / FW, [x, y] = sheet(mix(s0, s1, u), t); return [x, y + (k ? 0.017 * (1 - u) ** 1.5 : 0) - 0.05 * (s1 - s0) * 4 * u * (1 - u) * 0.35, z]; },
      (u, v) => foilT(k ? 0.075 : 0.085, chord(v))(u), U, even(n), Z.wingF);
  });
  m.shell((u, v) => { const [y, a, b, z] = endF(v); return [mix(a, b, u), y + 0.012 * u * v, z + 0.02 * u * u]; }, T(0.009), P([10, 5, 2][L]), even([9, 5, 2][L]), Z.plateF);
  if (L < 2) m.shell((u, v) => [mix(2.79, 2.28, u), 0.05 + 0.016 * Math.sin(PI * u) * (1 - v), mix(0.925, 0.998, v)], T(0.006), P(8), plateU(2, 0.08), Z.carbon);
  if (hi) {
    m.shell((u, v) => [mix(2.62, 2.39, u) - 0.03 * v, 0.125 + 0.075 * u * u + 0.012 * v, mix(0.95, 0.999, v)], T(0.004), P(6), plateU(2, 0.06), Z.carbon);
    for (const z of [0.33, 0.55, 0.77]) m.shell((u, v) => { const [x, y] = sheet(mix(0.3, 0.93, u), z / FW); return [x, y + mix(-0.062 + 0.02 * u, -0.004, v), z + 0.03 * u * (1 - v)]; }, T(0.004), P(5), [0, 1], Z.carbon, { caps: [true, true] });
    // brackets that hold the slots open
    for (const [k, zs] of [[1, [0.2, 0.42, 0.63, 0.83]], [2, [0.29, 0.52, 0.74]], [3, [0.2, 0.42, 0.63, 0.83]]]) for (const z of zs) m.shell((u, v) => { const [x, y] = sheet(mix(SLICE[k][0] - 0.035, SLICE[k][0] + 0.06, u), z / FW); return [x, y + mix(0.0, 0.019, v * Math.sin(PI * clamp(u * 0.9 + 0.1, 0, 1))), z]; }, T(0.0035), P(4), [0, 1], Z.wingF, { caps: [true, true] });
    for (const z of [0.2, 0.44]) m.tube([[...sheet(0.76, z / FW), z], [...sheet(0.9, z / FW).map((v, i) => v + (i ? 0.028 : 0)), z]], (t) => 0.008 * (1 - 0.4 * t), 8, Z.metal, { caps: [true, true] });
  }

  // rear wing, beam wing, endplate and its lamps
  const nr = [14, 7, 3][L];
  m.shell((u, v) => {
    const tip = step01(0.68, 1, v);
    return [mix(-1.972 - 0.012 * tip, -2.256, u), mix(0.75 + 0.05 * step01(0.12, 0.92, v), 0.842 + 0.012 * v * v, u) - 0.036 * 4 * u * (1 - u) * (1 - 0.35 * u), 0.5 * v];
  }, (u) => foilT(0.1, 0.29)(u), U, even(nr), Z.wingR);
  if (L < 2) for (const k of [0, 1]) m.shell((u, v) => [mix(-2.03 - 0.12 * k, -2.175 - 0.125 * k, u), mix(0.4 + 0.05 * k, 0.45 + 0.074 * k, u) + 0.03 * v * v - 0.014 * 4 * u * (1 - u), mix(0.03, 0.45, v)], (u) => foilT(0.09, 0.15)(u), U, even([8, 4][L]), Z.carbon);
  m.shell((u, v) => { const [y, a, b, z] = endR(v); return [mix(a, b, u), y, z]; }, T(0.011), P([10, 5, 2][L]), L === 2 ? even(3) : [0, 0.015, 0.05, ...even([12, 6][L]).slice(1, -1), 0.96, 0.99, 1], Z.plateR);
  if (L < 2) m.tube(even(6).map((v) => { const y = mix(0.5, 0.8, v), [a, b, z] = curve(END_R, y); return [b - 0.003, y, z]; }), 0.0052, 6, Z.light, { caps: [true, true] });
  const half = (p) => [p[0], p[1], Math.max(0, p[2])];
  // swan-neck pylon and flap actuator
  {
    const s = new Mesh(), path = smoothPath([[-1.9, 0.44], [-1.882, 0.62], [-1.898, 0.77], [-1.955, 0.868], [-2.04, 0.896], [-2.115, 0.868]], 20);
    const at = (v) => { const f = v * 20, i = Math.min(19, Math.floor(f)); return path[i].map((k, q) => mix(k, path[i + 1][q], f - i)); };
    s.shell((u, v) => { const p = at(v), a = at(Math.max(0, v - 0.02)), b = at(Math.min(1, v + 0.02)), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, w = mix(0.1, 0.062, Math.min(1, v * 2)); return [p[0] + ((b[1] - a[1]) / l) * (0.5 - u) * w, p[1] - ((b[0] - a[0]) / l) * (0.5 - u) * w, 0]; },
      (u) => foilT(0.28, 0.07)(u), U, even([14, 6, 3][L]), Z.carbon);
    for (let i = 2; i < s.pos.length; i += 3) s.pos[i] = Math.max(0, s.pos[i]);
    m.add(s);
  }
  if (hi) m.shell((u, v) => half([-2.2 - 0.012 * v, 0.33 + 0.028 * v, 0.52 * u]), () => 0.004, even(6), [0, 1], Z.carbon);

  // floor
  {
    const xs = FLOOR.map((f) => f[0]), S = L === 2 ? [0, 0.6, 1] : [0, 0.3, 0.6, 0.8, 0.9, 0.95, 0.985, 1], rows = [];
    const list = L === 2 ? xs.filter((_, i) => i % 2 === 0) : hi ? xs.flatMap((x, i) => (i ? [mix(xs[i - 1], x, 0.33), mix(xs[i - 1], x, 0.67), x] : [x])) : xs;
    for (const x of list) {
      const [w, a, b, t] = floorAt(x), lip = 0.02 * step01(-1.05, -0.85, x) * step01(0.5, 0.2, x);
      const top = S.map((s) => [x, mix(a, b, s * s) + lip * step01(0.93, 1, s), mix(0.1, w, s)]);
      const bot = S.slice(0, -1).map((s) => [x, mix(a, b, s * s) + lip * step01(0.93, 1, s) - t * (s > 0.98 ? 0.75 : 1), mix(0.1, w, s) - (s > 0.98 ? 0.002 : 0)]).reverse();
      rows.push([...top, ...bot]);
    }
    m.loops(rows, Z.carbon, { caps: [true, true] });
  }
  if (L < 2) {
    m.shell((u, v) => [mix(0.34, -0.92, v), 0.1 + 0.018 * u + 0.01 * Math.sin(PI * v), mix(0.774, 0.802, u)], T(0.005), plateU(2, 0.08), [0, 0.02, ...even([8, 4][L]).slice(1, -1), 0.98, 1], Z.carbon, { caps: [true, true] });
    for (let k = 0; k < (hi ? 4 : 2); k++) {
      const q = hi ? k : k * 2.4;
      m.shell((u, v) => { const x = mix(1.09 - 0.018 * q, 0.5, u), z = 0.3 + 0.082 * q + (0.045 + 0.018 * q) * u + 0.03 * (1 - u) ** 3 * (q / 3); return [x, mix(0.04, roof(x, z) + 0.004, v), z]; }, T(0.007), P(8), [0, 0.5, 1], Z.carbon, { caps: [true, false] });
    }
    // diffuser side wall and strakes
    m.shell((u, v) => { const x = mix(-1.42, -2.195, u), z = 0.53 + 0.012 * (1 - v) * u; return [x, mix(0.04, roof(x, 0.5) + 0.016, v), z]; }, T(0.009), P(8), [0, 0.5, 1], Z.carbon, { caps: [true, true] });
    for (const z of hi ? [0.15, 0.34] : [0.25]) m.shell((u, v) => { const x = mix(-1.5, -2.15, u); return [x, mix(0.045 + 0.02 * u, roof(x, z) + 0.004, v), z + 0.02 * u]; }, T(0.006), P(6), [0, 1], Z.carbon, { caps: [true, false] });
  }
  if (hi) {
    // strakes ahead of the rear tyre, floor stay
    for (let k = 0; k < 3; k++) m.shell((u, v) => [mix(-1.12 - 0.05 * k, -1.33 - 0.03 * k, u), mix(0.08, 0.15 + 0.018 * k, v * (0.35 + 0.65 * u)), 0.7 - 0.055 * k - 0.05 * u], T(0.005), P(5), [0, 1], Z.carbon, { caps: [false, true] });
    m.tube([[-1.12, 0.33, 0.5], [-1.13, 0.085, 0.71]], 0.004, 6, Z.metal);
  }

  // shark fin
  {
    const s = new Mesh(), top = [[-0.7, 0.961], [-0.9, 0.938], [-1.15, 0.9], [-1.45, 0.852], [-1.75, 0.8], [-1.985, 0.752]].map(([x, y]) => [-x, y]);
    s.shell((u, v) => { const x = mix(-0.7, -1.985 - 0.05 * (1 - v), u), y = curve(top, -x)[0]; return [x, mix(cover.x0 < x ? 0.55 - 0.1 * step01(-1.2, -1.95, x) : 0.5, y, v), 0]; }, T(0.013), P([12, 6, 3][L]), L === 2 ? [0, 1] : [0, 0.5, 0.96, 0.99, 1], Z.paint);
    for (let i = 2; i < s.pos.length; i += 3) s.pos[i] = Math.max(0, s.pos[i]);
    m.add(s);
  }

  // exhaust
  {
    const n = [22, 12, 8][L], ring = (x, y, r) => Array.from({ length: n }, (_, k) => [x, y + Math.sin((k / n) * 2 * PI) * r, Math.cos((k / n) * 2 * PI) * r]);
    if (L < 2) { const s = new Mesh(); s.loops([ring(-1.92, 0.452, 0.05), ring(-2.1, 0.476, 0.05), ring(-2.2, 0.496, 0.051), ring(-2.203, 0.4965, 0.0485), ring(-2.2, 0.496, 0.046), ring(-2.02, 0.465, 0.044)], Z.metal, { caps: [false, true] }); s.mask = s.pos.filter((_, i) => i % 3 === 0).map((x, i) => (i >= n * 4 ? 1 : 0)); m.add(s); }
  }
  // tail lamp
  { const s = new Mesh(); s.loops([[-2.418, 0.044, 0.031], [-2.436, 0.044, 0.031], [-2.44, 0.04, 0.027]].map(([x, a, b]) => [[x, 0.332 - a, 0], [x, 0.332 - a, b], [x, 0.332 + a, b], [x, 0.332 + a, 0]]), Z.light, { caps: [false, true] }); m.add(s); }

  // suspension: slim aerofoil arms, inboard end first
  const link = (A, B, chord, kind, t = 0.23) => {
    const d = B.map((v, k) => v - A[k]), l = Math.hypot(...d), e = [-1, 0.05, 0], dot = (e[0] * d[0] + e[1] * d[1]) / (l * l), c = e.map((v, k) => v - d[k] * dot), n = Math.hypot(...c);
    m.shell((u, v) => A.map((a, k) => mix(a, B[k], v) + (c[k] / n) * (u - 0.4) * chord * (1 - 0.18 * Math.sin(PI * v))), (u) => foilT(t, chord)(u) * 0.8, cosine([8, 4, 2][L]), even([4, 1, 1][L]), Z.carbon, { kind, weight: (v) => v });
  };
  link([2.07, 0.462, 0.115], [1.82, 0.52, 0.64], 0.064, RIG.armF);
  link([1.49, 0.545, 0.17], [1.785, 0.52, 0.64], 0.064, RIG.armF);
  link([2.09, 0.28, 0.1], [1.825, 0.205, 0.65], 0.072, RIG.armF);
  link([1.41, 0.3, 0.13], [1.78, 0.205, 0.65], 0.072, RIG.armF);
  link([-1.37, 0.4, 0.17], [-1.775, 0.505, 0.555], 0.066, RIG.armR);
  link([-2.02, 0.37, 0.07], [-1.815, 0.505, 0.555], 0.066, RIG.armR);
  link([-1.28, 0.2, 0.2], [-1.775, 0.215, 0.56], 0.082, RIG.armR);
  link([-2.04, 0.3, 0.065], [-1.825, 0.215, 0.56], 0.07, RIG.armR);
  if (L < 2) {
    link([1.985, 0.345, 0.11], [1.935, 0.3, 0.64], 0.046, RIG.armF);
    link([1.7, 0.5, 0.15], [1.8, 0.24, 0.62], 0.05, RIG.armF, 0.3);
    link([-1.56, 0.2, 0.17], [-1.8, 0.47, 0.545], 0.048, RIG.armR, 0.3);
    m.tube([[-1.8, 0.33, 0.07], [-1.8, 0.36, 0.56]], 0.03, [10, 6][L], Z.metal, { kind: RIG.armR, weight: (v) => v });
  }

  if (hi) {
    // mirror glass and stays
    { const s = new Mesh(), r = Array.from({ length: 24 }, (_, k) => { const a = (k / 24) * 2 * PI, c = Math.cos(a), q = Math.sin(a), f = (Math.abs(c) ** 7 + Math.abs(q) ** 7) ** (-1 / 7); return [q * f * 0.026, c * f * 0.101]; }); s.loops([[0.679, 1], [0.6735, 1], [0.6725, 0.97]].map(([x, k]) => r.map(([y, z]) => [x, 0.748 + y * k, 0.57 + z * k])), Z.glass, { caps: [false, true] }); m.add(s); }
    const stay = (A, B, c) => m.shell((u, v) => A.map((a, k) => mix(a, B[k], v) + (k === 0 ? (0.5 - u) * c : 0)), (u) => foilT(0.2, c)(u), cosine(6), even(2), Z.carbon);
    stay([0.79, 0.625, 0.285], [0.75, 0.735, 0.47], 0.05);
    stay([0.6, 0.6, 0.56], [0.725, 0.72, 0.555], 0.05);
    // vane at the inner end of the housing
    m.shell((u, v) => [mix(0.785, 0.672, u) - 0.012 * v, mix(0.71, 0.783, v), 0.459], plateT(0.005, 0.05), plateU(4, 0.05), [0, 0.5, 1], Z.carbon, { caps: [true, true] });
    // pitot tube and aerials on the nose
    m.tube([[2.05, 0.475, 0], [2.055, 0.565, 0], [2.075, 0.578, 0], [2.13, 0.578, 0]], (t) => 0.0055 - 0.002 * t, 6, Z.metal, { caps: [false, true] });
    m.tube([[1.18, 0.605, 0], [1.165, 0.69, 0]], (t) => 0.005 - 0.003 * t, 5, Z.satin, { caps: [false, true] });
    // belts
    const belt = smoothPath([[-0.13, 0.62, 0.045], [-0.02, 0.632, 0.045], [0.06, 0.56, 0.06], [0.092, 0.42, 0.036]], 8);
    m.shell((u, v) => { const p = belt[Math.round(v * 8)]; return [p[0], p[1], p[2] + (u - 0.5) * 0.045]; }, () => 0.004, [0, 0.5, 1], even(8), Z.satin);
  }
  return m;
}

/** DRS flap about its hinge. */
function flap(L) {
  const m = new Mesh();
  m.shell((u, v) => [mix(-2.236, -2.413, u) - HINGE[0], mix(0.852 + 0.008 * v * v, 0.93, u) - 0.013 * 4 * u * (1 - u) - HINGE[1], 0.474 * v], (u) => foilT(0.085, 0.19)(u), cosine([14, 7, 3][L]), even([8, 4, 2][L]), Z.wingR);
  if (L < 2) m.shell((u, v) => [-2.408 - HINGE[0] - 0.003 * v, mix(0.926, 0.944, v) - HINGE[1], 0.45 * u], () => 0.003, even(4), [0, 1], Z.wingR);
  return m;
}

// ------------------------------------------------------------- wheel ends

/** Brake drum, duct and winglets around a wheel centre; w is out towards the tyre. */
const drum = (front) => (x, y, w) => {
  const r = Math.hypot(x, y), back = front ? -0.222 : -0.25;
  let d = smax(r - 0.2, Math.max(back - w + 0.018 * step01(0.09, 0.2, r), w - 0.02), 0.03);
  const s = front ? 1 : 0.8;
  d = smin(d, roundBox(x - 0.075, y - 0.01, w - back, 0.1 * s, 0.15, 0.052, 0.028), 0.03);
  d = smin(d, ellipsoid(x + 0.105, y - 0.03, w - back - 0.012, 0.055, 0.105, 0.036), 0.025);
  return smax(d, -roundBox(x - 0.17, y - 0.01, w - back + 0.004, 0.12, 0.13 , 0.034, 0.018), 0.008);
};
function wheelEnd(L, front) {
  const m = new Mesh(), f = drum(front), kind = front ? RIG.upF : RIG.upR, ax = front ? AF : AR, tz = front ? TF : TR;
  if (L < 2) {
    let s = polygonise(f, [-0.23, -0.23, -0.34], [0.23, 0.23, 0.05], 0.0085, false);
    s = reduce(s, [2600, 420][L]);
    if (!L) settle(f, s, 0.002, false);
    m.solid(f, s, Z.carbon, { half: false, kind, mask: (x, y, w) => 0.5 + (-roundBox(x - 0.17, y - 0.01, w - (front ? -0.222 : -0.25) + 0.004, 0.12, 0.13, 0.034, 0.018) + 0.006) / 0.04 });
    const o = { kind };
    if (front) {
      m.shell((u, v) => { const a = mix(0.62, 2.5, u), r = 0.387 + 0.02 * (1 - v) ** 3 + 0.01 * Math.sin(PI * u); const w = 0.05 * Math.sin(PI * u) ** 0.5; return [Math.cos(a) * r, Math.sin(a) * r, mix(-0.236, -0.178 + w, v)]; }, plateT(0.005, 0.03), plateU([16, 8][L], 0.02), plateU(2, 0.06), Z.carbon, o);
      m.shell((u, v) => { const r = mix(0.16, 0.386, v), a = 1.62 + (u - 0.5) * mix(0.42, 0.13, v ** 0.6); return [Math.cos(a) * r, Math.sin(a) * r, -0.214 + 0.02 * v * v]; }, plateT(0.007, 0.06), plateU(3, 0.06), [0, 0.5, 1], Z.carbon, o);
    }
    if (!L) for (let k = 0; k < (front ? 2 : 5); k++) {
      const y = front ? -0.15 - 0.05 * k : 0.02 - 0.058 * k, r = front ? 0.12 : 0.17 - 0.012 * k;
      m.shell((u, v) => [mix(r * 0.9, -r, u), y + 0.03 * u + 0.012 * v, mix(-0.2, front ? -0.29 : -0.318, v)], plateT(0.005, 0.05), plateU(4, 0.05), plateU(1, 0.08), Z.carbon, o);
    }
  }
  for (let i = 0; i < m.pos.length; i += 3) { m.pos[i] += ax; m.pos[i + 1] += 0.36; m.pos[i + 2] += tz; }
  return m;
}

/** Tyre, rim, cover and nut as one spun section; +z faces out. */
function wheel(L, width) {
  const m = new Mesh(), h = width / 2, n = [72, 32, 14][L];
  const out = [[0.232, h - 0.02, Z.side], [0.2395, h - 0.007, Z.side], [0.252, h - 0.0015, Z.side], [0.27, h + 0.0015, Z.side], [0.292, h + 0.001, Z.side], [0.315, h - 0.0045, Z.side], [0.335, h - 0.0145, Z.side], [0.348, h - 0.029, Z.side], [0.3552, h - 0.046, Z.tread], [0.3588, h - 0.07, Z.tread], [0.36, h - 0.105, Z.tread]];
  const back = out.map(([r, z, k]) => [r, -z, k]).reverse();
  const pick = (p) => (L === 2 ? p.filter((_, i) => i % 3 === 0 || i === p.length - 1) : L === 1 ? p.filter((_, i) => i % 2 === 0 || i === p.length - 1) : p);
  const spin = (prof) => {
    const base = m.count;
    for (const [i, [r, z, k]] of prof.entries()) {
      const a = prof[Math.max(0, i - 1)], b = prof[Math.min(prof.length - 1, i + 1)], dr = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dr, dz) || 1;
      for (let j = 0; j <= n; j++) { const t = (j / n) * 2 * PI; m.vert([Math.cos(t) * r, Math.sin(t) * r, z], [(-dz / l) * Math.cos(t), (-dz / l) * Math.sin(t), dr / l], k); }
    }
    for (let i = 0; i + 1 < prof.length; i++) for (let j = 0; j < n; j++) { const a = base + i * (n + 1) + j; m.idx.push(a, a + n + 2, a + 1, a, a + n + 1, a + n + 2); }
  };
  // from the outer bead over the tread to the inner bead: normals point outwards
  spin([...pick(out), ...pick(back)]);
  spin([[0.226, h - 0.022, Z.rim], [0.227, h - 0.0135, Z.rim], [0.2305, h - 0.0115, Z.rim], [0.2335, h - 0.0145, Z.rim], [0.2335, h - 0.024, Z.rim]].filter((_, i) => L === 0 || i % 2 === 0));
  const face = [[0.043, h - 0.082, Z.cover], [0.064, h - 0.08, Z.cover], [0.0675, h - 0.05, Z.cover], [0.073, h - 0.0455, Z.cover], [0.1, h - 0.0375, Z.cover], [0.14, h - 0.0275, Z.cover], [0.18, h - 0.02, Z.cover], [0.212, h - 0.0165, Z.cover], [0.2275, h - 0.017, Z.cover]];
  spin(L === 2 ? [[0, h - 0.05, Z.cover], face[5], face[8]] : face);
  if (L < 2) spin([[0, h - 0.052, Z.nut], [0.017, h - 0.052, Z.nut], [0.02, h - 0.034, Z.nut], [0.03, h - 0.032, Z.nut], [0.0365, h - 0.037, Z.nut], [0.0415, h - 0.082, Z.nut]].filter((_, i) => L === 0 || i % 2 === 1 || i === 0));
  // inner side: flange, barrel, and the disc seen through the gap round the drum
  spin([[0.2335, -h + 0.02, Z.rim], [0.23, -h + 0.0105, Z.rim], [0.224, -h + 0.013, Z.rim], [0.2175, -h + 0.03, Z.barrel], [0.2145, 0.0, Z.barrel], [0.213, 0.022, Z.glow], [0.15, 0.024, Z.glow], [0, 0.024, Z.barrel]].filter((_, i) => L < 2 || i % 3 === 1 || i === 7));
  return m;
}

// ------------------------------------------------------------- assembly

const cache = {};
const solidOf = (key, f, lo, hi, h, targets, L, half = true) => {
  cache[key] ??= polygonise(f, lo, hi, h, half);
  const m = reduce(cache[key], targets[L]);
  settle(f, m, h * 0.5, half);
  return m;
};

export function buildLevel(L) {
  const car = trim(L);
  const put = (key, f, lo, hi, h, t, zone, o = {}) => { if (t[L]) car.solid(f, solidOf(key, f, lo, hi, h, t, L, o.half ?? true), zone, o); };
  put("body", body, [-2.45, 0.03, 0], [2.99, 1.02, 0.83], 0.0095, [26000, 5200, 1100], Z.paint, { mask: inside, soft: 0.005 });
  put("halo", halo, [-0.36, 0.58, 0], [0.98, 0.94, 0.36], 0.0075, [3000, 620, 150], Z.halo);
  put("rest", rest, [-0.34, 0.48, 0], [0.34, 0.78, 0.29], 0.009, [1100, 260, 0], Z.satin);
  put("helmet", helmet, [-0.2, 0.58, 0], [0.2, 0.9, 0.15], 0.006, [2600, 460, 90], Z.helmet, { kind: RIG.head, weight: () => 1 });
  const turn = (x) => step01(0.12, 0.35, x);
  put("torso", torso, [-0.2, 0.26, 0], [0.42, 0.68, 0.3], 0.009, [1500, 240, 0], Z.suit, { kind: RIG.wheel, weight: turn });
  put("glove", glove, [0.3, 0.48, 0.07], [0.48, 0.68, 0.2], 0.005, [900, 0, 0], Z.satin, { half: false, kind: RIG.wheel, weight: () => 1 });
  put("helm", helm, [0.3, 0.48, 0], [0.52, 0.68, 0.16], 0.0045, [2200, 200, 0], Z.satin, { kind: RIG.wheel, weight: () => 1 });
  put("mirror", mirror, [0.66, 0.7, 0.44], [0.82, 0.8, 0.7], 0.006, [900, 150, 24], Z.paint, { half: false });
  put("tcam", tcam, [-0.5, 0.94, 0], [-0.31, 1.1, 0.135], 0.005, [700, 120, 24], Z.tcam);
  put("nosecam", (x, y, z) => ellipsoid(x - 2.42, y - 0.366, z - 0.132, 0.07, 0.02, 0.034), [2.33, 0.33, 0.08], [2.51, 0.4, 0.18], 0.005, [420, 60, 0], Z.satin, { half: false });
  put("actuator", (x, y, z) => smin(ellipsoid(x + 2.19, y - 0.9, z, 0.075, 0.017, 0.016), ellipsoid(x + 2.29, y - 0.915, z, 0.06, 0.009, 0.009), 0.02), [-2.38, 0.87, 0], [-2.1, 0.93, 0.03], 0.004, [420, 0, 0], Z.carbon);
  if (L === 0) {
    // display, buttons and shift lamps live on one flat face; the shader draws them
    const q = [[-0.03, -0.058], [0.05, -0.058], [0.05, 0], [-0.03, 0]].map(([b, z]) => offWheel(0.0142, b, -z)), n = [-Math.cos(TILT), Math.sin(TILT), 0], base = car.count;
    for (const p of q) car.vert(p, n, Z.screen, RIG.wheel, 1);
    car.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  for (const front of [true, false]) car.add(wheelEnd(L, front));
  return { body: car, flap: flap(L), wheelF: wheel(L, 0.305), wheelR: wheel(L, 0.405) };
}

/** For painting: the point where a ray leaves the car's centre line at x, at angle `a` from straight down. */
export function outer(x, a, from) {
  const c = Math.sin(a), s = -Math.cos(a);
  let t = 1.1;
  for (let i = 0; i < 90; i++) {
    const d = skin(x, from + s * t, c * t);
    if (d < 0.0006) break;
    t -= Math.max(0.0008, d * 0.6);
    if (t < 0.01) break;
  }
  return [from + s * t, c * t];
}
