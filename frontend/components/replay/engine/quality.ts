export type QualityName = "low" | "medium" | "high" | "ultra";

export interface Quality {
  name: QualityName;
  label: string;
  /** upper bound on device pixels per CSS pixel; the governor may go lower */
  maxDpr: number;
  shadow: number;
  farShadow: number;
  /** size of the sharper map of still shadows around the action, 0 for none */
  midShadow: number;
  /** openness to the sky and small contact shadows */
  ao: boolean;
  bloom: boolean;
  /** reflections of cars, walls and lamps in the road surface: how many steps each ray is followed, 0 for none */
  mirrorSteps: number;
  /** reflections of the surroundings in the paint: size of the cube, faces drawn per picture; 0 for none */
  shine: [number, number];
  /** light shafts and beams: samples along each ray, 0 for none */
  air: number;
  motionBlur: number;
  /** clouds: size of the painted sky, tiles a side, steps along the view, steps towards the sun */
  sky: [number, number, number, number];
  /** near the camera: blades of grass and stones of gravel per square metre, and how far out, m */
  lawn: [number, number, number];
  trees: number;
  /** ground mesh cell, m */
  ground: number;
  classMap: number;
  crowd: boolean;
  /** metres (through a 40 degree lens) within which cars use the finest and the middle model */
  carLod: [number, number];
  particles: number;
  dof: boolean;
}

export const QUALITY: Record<QualityName, Quality> = {
  low: { name: "low", label: "Low", maxDpr: 1, shadow: 1024, farShadow: 1024, midShadow: 0, ao: false, bloom: false, mirrorSteps: 0, shine: [0, 0], air: 0, motionBlur: 0, sky: [640, 8, 20, 3], lawn: [0, 0, 0], trees: 5000, ground: 14, classMap: 1024, crowd: true, carLod: [0, 22], particles: 500, dof: false },
  medium: { name: "medium", label: "Medium", maxDpr: 1.25, shadow: 2048, farShadow: 2048, midShadow: 1024, ao: true, bloom: true, mirrorSteps: 14, shine: [64, 1], air: 0, motionBlur: 0, sky: [1024, 12, 30, 4], lawn: [220, 40, 24], trees: 14000, ground: 10, classMap: 2048, crowd: true, carLod: [9, 60], particles: 1200, dof: false },
  high: { name: "high", label: "High", maxDpr: 1.5, shadow: 2048, farShadow: 4096, midShadow: 2048, ao: true, bloom: true, mirrorSteps: 24, shine: [128, 2], air: 14, motionBlur: 0.5, sky: [2048, 16, 44, 5], lawn: [640, 130, 45], trees: 30000, ground: 8, classMap: 4096, crowd: true, carLod: [22, 130], particles: 2500, dof: true },
  ultra: { name: "ultra", label: "Ultra", maxDpr: 2, shadow: 4096, farShadow: 4096, midShadow: 3072, ao: true, bloom: true, mirrorSteps: 34, shine: [256, 2], air: 24, motionBlur: 0.5, sky: [2560, 16, 60, 6], lawn: [1100, 220, 60], trees: 50000, ground: 7, classMap: 4096, crowd: true, carLod: [40, 260], particles: 4000, dof: true },
};

/** A first guess from what the browser reveals; the governor corrects it. */
export function guessQuality(gpu: string): QualityName {
  const g = gpu.toLowerCase();
  const phone = typeof window !== "undefined" && Math.min(window.innerWidth, window.innerHeight) < 600;
  if (/swiftshader|llvmpipe|software|basic render/.test(g)) return "low";
  if (phone) return "low";
  if (/rtx|radeon rx [6-9]|apple m[2-9]|m1 (pro|max|ultra)|arc a7/.test(g)) return "high";
  if (/gtx|radeon|apple|iris xe|arc/.test(g)) return "medium";
  return "low";
}
