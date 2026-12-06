import { deflateSync } from 'node:zlib';
import { cross, dot, faceNormal, sub, type Vec3 } from '../geometry/box';
import type { ParsedObj } from '../geometry/parseObj';

const BACKGROUND: readonly [number, number, number] = [230, 234, 236];
const EDGE: readonly [number, number, number] = [62, 58, 52];

const MATERIAL_COLOR: Record<string, readonly [number, number, number]> = {
  walls: [219, 212, 194],
  roof: [102, 92, 84],
  window: [115, 168, 196],
  door: [122, 68, 46],
  chimney: [158, 82, 62],
  deck: [184, 132, 82],
  post: [122, 86, 56],
  railing: [140, 148, 143],
};

export interface PreviewImage {
  png: Buffer;
  width: number;
  height: number;
  drawnPixels: number;
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / len, v[1] / len, v[2] / len];
}

function centroid(vertices: Vec3[]): Vec3 {
  const c: Vec3 = [0, 0, 0];
  for (const v of vertices) {
    c[0] += v[0];
    c[1] += v[1];
    c[2] += v[2];
  }
  const n = vertices.length || 1;
  return [c[0] / n, c[1] / n, c[2] / n];
}

interface Screen {
  x: number;
  y: number;
  z: number;
}

function paint(img: Uint8Array, pixel: number, rgb: readonly [number, number, number]) {
  const o = pixel * 4;
  img[o] = rgb[0];
  img[o + 1] = rgb[1];
  img[o + 2] = rgb[2];
  img[o + 3] = 255;
}

function shade(normal: Vec3, material: string): [number, number, number] {
  const base = MATERIAL_COLOR[material] ?? MATERIAL_COLOR.walls;
  const key = normalize([0.35, 0.9, 0.4]);
  const fill = normalize([-0.55, 0.25, -0.45]);
  const light = 0.42 + 0.5 * Math.max(0, dot(normal, key)) + 0.18 * Math.max(0, dot(normal, fill));
  return [
    Math.max(0, Math.min(255, Math.round(base[0] * light))),
    Math.max(0, Math.min(255, Math.round(base[1] * light))),
    Math.max(0, Math.min(255, Math.round(base[2] * light))),
  ];
}

function edgeFn(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (cx - ax) * (by - ay) - (cy - ay) * (bx - ax);
}

function drawTri(
  p0: Screen,
  p1: Screen,
  p2: Screen,
  color: [number, number, number],
  img: Uint8Array,
  zbuf: Float64Array,
  width: number,
  height: number,
) {
  const area = edgeFn(p0.x, p0.y, p1.x, p1.y, p2.x, p2.y);
  if (Math.abs(area) < 1e-8) return;
  const minX = Math.max(0, Math.floor(Math.min(p0.x, p1.x, p2.x)));
  const maxX = Math.min(width - 1, Math.ceil(Math.max(p0.x, p1.x, p2.x)));
  const minY = Math.max(0, Math.floor(Math.min(p0.y, p1.y, p2.y)));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(p0.y, p1.y, p2.y)));

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const w0 = edgeFn(p1.x, p1.y, p2.x, p2.y, px, py) / area;
      const w1 = edgeFn(p2.x, p2.y, p0.x, p0.y, px, py) / area;
      const w2 = edgeFn(p0.x, p0.y, p1.x, p1.y, px, py) / area;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const z = w0 * p0.z + w1 * p1.z + w2 * p2.z;
      const pixel = y * width + x;
      if (z > zbuf[pixel]) {
        zbuf[pixel] = z;
        paint(img, pixel, color);
      }
    }
  }
}

function drawLine(
  a: Screen,
  b: Screen,
  img: Uint8Array,
  zbuf: Float64Array,
  width: number,
  height: number,
) {
  const steps = Math.max(1, Math.round(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y))));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = Math.round(a.x + (b.x - a.x) * t);
    const y = Math.round(a.y + (b.y - a.y) * t);
    const z = a.z + (b.z - a.z) * t + 0.05;
    if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue;
    for (const [dx, dy] of [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const px = x + dx;
      const py = y + dy;
      const pixel = py * width + px;
      if (z >= zbuf[pixel]) {
        zbuf[pixel] = z;
        paint(img, pixel, EDGE);
      }
    }
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const name = Buffer.from(type);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])), 0);
  return Buffer.concat([len, name, data, crc]);
}

export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    raw[start] = 0;
    for (let x = 0; x < stride; x++) raw[start + 1 + x] = rgba[y * stride + x];
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * 3/4 view of a parsed OBJ. Orthographic, Y-up. The image is shaded from the
 * file's vertices and faces, not from the in-app three.js scene.
 */
export function renderPreview(
  parsed: ParsedObj,
  width = 1400,
  height = 900,
  view: 'front' | 'back' | 'top' = 'back',
): PreviewImage {
  if (parsed.vertices.length === 0 || parsed.faces.length === 0) {
    throw new Error('parsed OBJ has no faces to draw');
  }

  const center = centroid(parsed.vertices);
  const back = view === 'top' ? ([0, 1, 0] as Vec3) : normalize(view === 'front' ? [0.72, 0.48, -1] : [0.72, 0.48, 1]);
  const right = view === 'top' ? ([-1, 0, 0] as Vec3) : normalize(cross([0, 1, 0], back));
  const up = view === 'top' ? ([0, 0, 1] as Vec3) : cross(back, right);

  const projected = parsed.vertices.map((p) => {
    const d = sub(p, center);
    return {
      x: dot(d, right),
      y: dot(d, up),
      z: dot(d, back),
    };
  });

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of projected) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const scale = Math.min((width * 0.8) / (maxX - minX || 1), (height * 0.8) / (maxY - minY || 1));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  const screen: Screen[] = projected.map((p) => ({
    x: width / 2 + (p.x - midX) * scale,
    y: height / 2 - (p.y - midY) * scale,
    z: p.z,
  }));

  const img = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) paint(img, i, BACKGROUND);
  const zbuf = new Float64Array(width * height);
  zbuf.fill(-Infinity);

  for (const face of parsed.faces) {
    const normal = faceNormal(parsed.vertices, face.verts);
    const color = shade(normal, face.material);
    const idx = face.verts;
    for (let i = 1; i < idx.length - 1; i++) {
      drawTri(screen[idx[0]], screen[idx[i]], screen[idx[i + 1]], color, img, zbuf, width, height);
    }
    if (dot(normal, back) > 0) {
      for (let i = 0; i < idx.length; i++) {
        drawLine(screen[idx[i]], screen[idx[(i + 1) % idx.length]], img, zbuf, width, height);
      }
    }
  }

  let drawnPixels = 0;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (img[o] !== BACKGROUND[0] || img[o + 1] !== BACKGROUND[1] || img[o + 2] !== BACKGROUND[2]) {
      drawnPixels++;
    }
  }

  return { png: encodePng(width, height, img), width, height, drawnPixels };
}
