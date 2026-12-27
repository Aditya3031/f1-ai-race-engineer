export type QualityName = "low" | "medium" | "high" | "ultra";

export interface Quality {
  name: QualityName;
  label: string;
  /** upper bound on device pixels per CSS pixel; the governor may go lower */
  maxDpr: number;
  shadow: number;
  farShadow: number;
  ao: "off" | "half" | "full";
  msaa: number;
  smaa: boolean;
  bloom: boolean;
  /** reflections of cars, walls and lamps in the road surface */
  mirror: boolean;
  motionBlur: number;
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
  low: { name: "low", label: "Low", maxDpr: 1, shadow: 1024, farShadow: 1024, ao: "off", msaa: 0, smaa: true, bloom: false, mirror: false, motionBlur: 0, trees: 5000, ground: 14, classMap: 1024, crowd: true, carLod: [0, 22], particles: 500, dof: false },
  medium: { name: "medium", label: "Medium", maxDpr: 1.25, shadow: 2048, farShadow: 2048, ao: "half", msaa: 0, smaa: true, bloom: true, mirror: false, motionBlur: 0, trees: 14000, ground: 10, classMap: 2048, crowd: true, carLod: [9, 60], particles: 1200, dof: false },
  high: { name: "high", label: "High", maxDpr: 1.5, shadow: 2048, farShadow: 4096, ao: "half", msaa: 4, smaa: false, bloom: true, mirror: true, motionBlur: 0.5, trees: 30000, ground: 8, classMap: 4096, crowd: true, carLod: [22, 130], particles: 2500, dof: true },
  ultra: { name: "ultra", label: "Ultra", maxDpr: 2, shadow: 4096, farShadow: 4096, ao: "full", msaa: 4, smaa: false, bloom: true, mirror: true, motionBlur: 0.5, trees: 50000, ground: 7, classMap: 4096, crowd: true, carLod: [40, 260], particles: 4000, dof: true },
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
