// Box rules: docs/shape-rules.md

export type Vec3 = [number, number, number];

/** OBJ centimeters per foot. The only scale factor. */
export const CM_PER_FOOT = 30.48;

/**
 * Standard roof overhang in feet. Active since 2026-12-02.
 * The full house, including this overhang, is built in `house.ts`.
 */
export const STANDARD_OVERHANG_FT = 1;

export const DEFAULT_BOX = {
  width: 30,
  depth: 100,
  height: 12,
} as const;

export const HOUSE_OBJECT = 'house';
export const WALLS_MATERIAL = 'walls';

export interface Mesh {
  /** Feet, as typed. */
  width: number;
  depth: number;
  height: number;
  /** Corners in feet, Y-up. */
  vertices: Vec3[];
  /** Quad indices, counter-clockwise from the outside. */
  faces: [number, number, number, number][];
  objectName: string;
  material: string;
}

export function buildBox(width: number, depth: number, height: number): Mesh {
  if (!(width > 0) || !(depth > 0) || !(height > 0)) {
    throw new Error('Width, depth, and height must be positive');
  }

  const x0 = -width / 2;
  const x1 = width / 2;
  const z0 = -depth / 2;
  const z1 = depth / 2;

  const vertices: Vec3[] = [
    [x0, 0, z0],
    [x1, 0, z0],
    [x1, 0, z1],
    [x0, 0, z1],
    [x0, height, z0],
    [x1, height, z0],
    [x1, height, z1],
    [x0, height, z1],
  ];

  // Right-hand winding, thumb pointing outward.
  const faces: [number, number, number, number][] = [
    [0, 1, 2, 3],
    [4, 7, 6, 5],
    [1, 5, 6, 2],
    [0, 3, 7, 4],
    [3, 2, 6, 7],
    [0, 4, 5, 1],
  ];

  return {
    width,
    depth,
    height,
    vertices,
    faces,
    objectName: HOUSE_OBJECT,
    material: WALLS_MATERIAL,
  };
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function faceNormal(vertices: readonly Vec3[], face: readonly number[]): Vec3 {
  const a = vertices[face[0]];
  const b = vertices[face[1]];
  const c = vertices[face[2]];
  const n = cross(sub(b, a), sub(c, a));
  const len = Math.hypot(n[0], n[1], n[2]);
  if (len < 1e-12) return [0, 0, 0];
  return [n[0] / len, n[1] / len, n[2] / len];
}

export function fmt(n: number): string {
  if (!Number.isFinite(n)) throw new Error('non-finite coordinate');
  const rounded = Math.round((n + 0) * 1e8) / 1e8;
  if (rounded === 0) return '0';
  return String(rounded);
}

/** OBJ vertices in centimeters, Y-up. */
export function toObj(mesh: Mesh, mtllib: string): string {
  const lines = [
    '# House massing box',
    `# Dimensions: ${fmt(mesh.width)} x ${fmt(mesh.depth)} x ${fmt(mesh.height)} ft (width x depth x height)`,
    `# OBJ unit: centimeters (1 ft = ${fmt(CM_PER_FOOT)} cm)`,
    '# Up axis: Y',
    `mtllib ${mtllib}`,
    `o ${mesh.objectName}`,
  ];

  const vertices = mesh.vertices.map(
    (v): Vec3 => [v[0] * CM_PER_FOOT, v[1] * CM_PER_FOOT, v[2] * CM_PER_FOOT],
  );
  for (const v of vertices) lines.push(`v ${fmt(v[0])} ${fmt(v[1])} ${fmt(v[2])}`);
  for (const face of mesh.faces) {
    const normal = faceNormal(vertices, face);
    lines.push(`vn ${fmt(normal[0])} ${fmt(normal[1])} ${fmt(normal[2])}`);
  }

  lines.push(`usemtl ${mesh.material}`);
  mesh.faces.forEach((face, faceIndex) => {
    const n = faceIndex + 1;
    lines.push(`f ${face.map((index) => `${index + 1}//${n}`).join(' ')}`);
  });

  return `${lines.join('\n')}\n`;
}

export function toMtl(): string {
  return [
    '# Flat wall color for the house box',
    `newmtl ${WALLS_MATERIAL}`,
    'Ka 0.2 0.19 0.17',
    'Kd 0.86 0.83 0.76',
    'Ks 0 0 0',
    'd 1',
    'illum 1',
    '',
  ].join('\n');
}

export function formatNumber(n: number): string {
  const rounded = Math.round(n * 1000) / 1000;
  if (rounded === 0) return '0';
  return String(rounded);
}
