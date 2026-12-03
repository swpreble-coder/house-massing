import type { Vec3 } from './box';

export interface ParsedFace {
  verts: number[];
  norms: number[];
  object: string;
  material: string;
}

export interface ParsedObj {
  vertices: Vec3[];
  normals: Vec3[];
  faces: ParsedFace[];
  mtllib: string[];
  objects: string[];
  materials: string[];
}

function resolveIndex(raw: string, count: number, kind: string): number {
  if (!/^-?\d+$/.test(raw)) throw new Error(`bad ${kind} index ${raw}`);
  const n = Number(raw);
  if (n === 0) throw new Error(`bad ${kind} index ${raw}`);
  const oneBased = n > 0 ? n : count + 1 + n;
  if (oneBased < 1 || oneBased > count) {
    throw new Error(`${kind} index ${raw} out of range (1..${count})`);
  }
  return oneBased - 1;
}

function parseCorner(token: string, vertCount: number, normCount: number): { v: number; n: number | null } {
  const bits = token.split('/');
  if (bits.length < 1 || bits[0] === '') throw new Error(`bad face token ${token}`);
  const v = resolveIndex(bits[0], vertCount, 'vertex');
  let n: number | null = null;
  if (bits.length >= 3 && bits[2] !== '') {
    n = resolveIndex(bits[2], normCount, 'normal');
  }
  return { v, n };
}

export function parseObj(text: string): ParsedObj {
  const vertices: Vec3[] = [];
  const normals: Vec3[] = [];
  const mtllib: string[] = [];
  const objects: string[] = [];
  const materials: string[] = [];
  const pending: { tokens: string[]; object: string; material: string }[] = [];

  let objectName = '';
  let material = '';

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const tag = parts[0];
    if (tag === 'v') {
      if (parts.length < 4) throw new Error(`short vertex line: ${line}`);
      vertices.push([Number(parts[1]), Number(parts[2]), Number(parts[3])]);
    } else if (tag === 'vn') {
      if (parts.length < 4) throw new Error(`short normal line: ${line}`);
      normals.push([Number(parts[1]), Number(parts[2]), Number(parts[3])]);
    } else if (tag === 'mtllib') {
      mtllib.push(...parts.slice(1));
    } else if (tag === 'o' || tag === 'g') {
      objectName = parts.slice(1).join(' ') || objectName;
      if (objectName && !objects.includes(objectName)) objects.push(objectName);
    } else if (tag === 'usemtl') {
      material = parts[1] ?? '';
      if (material && !materials.includes(material)) materials.push(material);
    } else if (tag === 'f') {
      if (parts.length < 4) throw new Error(`face needs at least 3 corners: ${line}`);
      pending.push({ tokens: parts.slice(1), object: objectName, material });
    }
  }

  const faces: ParsedFace[] = pending.map((face) => {
    const verts: number[] = [];
    const norms: number[] = [];
    for (const token of face.tokens) {
      const corner = parseCorner(token, vertices.length, normals.length);
      verts.push(corner.v);
      if (corner.n !== null) norms.push(corner.n);
    }
    if (norms.length !== 0 && norms.length !== verts.length) {
      throw new Error('face mixes corners with and without normals');
    }
    return { verts, norms, object: face.object, material: face.material };
  });

  for (const v of vertices) {
    if (v.some((n) => !Number.isFinite(n))) throw new Error('vertex coordinate is not finite');
  }

  return { vertices, normals, faces, mtllib, objects, materials };
}
