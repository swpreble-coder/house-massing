// Orbit dimension labels: docs/shape-rules.md
// Labels are a view overlay. They are not written into the OBJ.

import type { Vec3 } from '../geometry/box';
import { wallFootprint, type MassingSpec } from '../geometry/massing';

export interface DimensionLabel {
  text: string;
  at: Vec3;
  edge: 'width' | 'depth' | 'height';
}

/**
 * Whole feet match the part list (`36'`).
 * Leftover inches match the plan sheet (`6'-8"`).
 */
export function formatDimension(feet: number): string {
  if (!Number.isFinite(feet)) return '';
  const sign = feet < 0 ? '-' : '';
  const total = Math.round(Math.abs(feet) * 12);
  const whole = Math.floor(total / 12);
  const inches = total % 12;
  if (inches === 0) return `${sign}${whole}'`;
  return `${sign}${whole}'-${inches}"`;
}

export function boxDimensionLabels(box: {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y0: number;
  y1: number;
}): DimensionLabel[] {
  const width = box.x1 - box.x0;
  const depth = box.z1 - box.z0;
  const height = box.y1 - box.y0;
  if (!(width > 0) || !(depth > 0) || !(height > 0)) return [];
  const gap = Math.min(2.2, Math.max(0.9, Math.min(width, depth, height) * 0.06));
  const yLift = Math.min(2.4, Math.max(1.1, height * 0.12));
  const midY = (box.y0 + box.y1) / 2;
  return [
    { edge: 'width', text: formatDimension(width), at: [(box.x0 + box.x1) / 2, box.y0 + yLift, box.z0 - gap] },
    { edge: 'depth', text: formatDimension(depth), at: [box.x1 + gap, box.y0 + yLift, (box.z0 + box.z1) / 2] },
    { edge: 'height', text: formatDimension(height), at: [box.x1 + gap * 0.7, midY, box.z0 - gap * 0.7] },
  ];
}

/** Width, depth, and wall height of each wing, in the centered model. */
export function dimensionLabels(spec: MassingSpec): DimensionLabel[] {
  const foot = wallFootprint(spec);
  const shiftX = (foot.minX + foot.maxX) / 2;
  const shiftZ = (foot.minZ + foot.maxZ) / 2;
  const labels: DimensionLabel[] = [];
  for (const wing of spec.wings) {
    labels.push(
      ...boxDimensionLabels({
        x0: wing.x - shiftX,
        x1: wing.x + wing.width - shiftX,
        z0: wing.z - shiftZ,
        z1: wing.z + wing.depth - shiftZ,
        y0: 0,
        y1: wing.height,
      }),
    );
  }
  for (const part of spec.parts ?? []) {
    const ring = part.wall.length > 0 ? part.wall : [];
    if (ring.length < 3 || !(part.wallHeight > 0)) continue;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of ring) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    labels.push(
      ...boxDimensionLabels({
        x0: minX - shiftX,
        x1: maxX - shiftX,
        z0: minZ - shiftZ,
        z1: maxZ - shiftZ,
        y0: 0,
        y1: part.wallHeight,
      }),
    );
  }
  return labels;
}
