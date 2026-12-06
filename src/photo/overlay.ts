import { inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { decode as decodeJpeg } from 'jpeg-js';
import { dot, sub, type Vec3 } from '../geometry/box';
import { parseMassing, type MassingSpec } from '../geometry/massing';
import { encodePng, rasterOver } from '../render/previewPng';
import { cameraBasis, project, type Camera } from './check';

export interface RgbaImage {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export interface PngImage {
  png: Buffer;
  width: number;
  height: number;
}

interface MeshInput {
  vertices: readonly Vec3[];
  faces: readonly { verts: number[]; material: string }[];
  camera: Camera;
  width: number;
  height: number;
}

export function loadHouse(file: string): MassingSpec {
  return parseMassing(JSON.parse(readFileSync(file, 'utf8')));
}

export function decodeImage(bytes: Buffer): RgbaImage {
  if (bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp') {
    throw new Error('HEIC is not decoded. Export a JPEG or a PNG.');
  }
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return decodePng(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const raw = decodeJpeg(bytes, { useTArray: true, formatAsRGBA: true });
    return { width: raw.width, height: raw.height, rgba: raw.data };
  }
  throw new Error('The photo must be a PNG or a JPEG.');
}

export function syntheticPhoto(input: MeshInput): PngImage {
  const rgba = new Uint8Array(input.width * input.height * 4);
  for (let pixel = 0; pixel < input.width * input.height; pixel++) {
    const at = pixel * 4;
    rgba[at] = 230;
    rgba[at + 1] = 234;
    rgba[at + 2] = 236;
    rgba[at + 3] = 255;
  }
  paint(input, rgba, 1, false);
  return { png: encodePng(input.width, input.height, rgba), width: input.width, height: input.height };
}

export function renderOverlay(input: Omit<MeshInput, 'width' | 'height'> & { photo: Buffer; opacity: number; edges: boolean }): PngImage {
  const image = decodeImage(input.photo);
  paint(
    { vertices: input.vertices, faces: input.faces, camera: input.camera, width: image.width, height: image.height },
    image.rgba,
    input.opacity,
    input.edges,
  );
  return { png: encodePng(image.width, image.height, image.rgba), width: image.width, height: image.height };
}

function paint(input: MeshInput, dest: Uint8Array, opacity: number, edges: boolean): void {
  const { forward } = cameraBasis(input.camera);
  rasterOver(
    input.vertices,
    input.faces,
    input.width,
    input.height,
    (vertex) => {
      const hit = project(input.camera, vertex, input.width, input.height);
      if (!hit) return null;
      const depth = dot(sub(vertex, input.camera.eye), forward);
      return { x: hit[0], y: hit[1], z: -depth };
    },
    dest,
    input.camera.eye,
    opacity,
    edges,
  );
}

function decodePng(bytes: Buffer): RgbaImage {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (bytes[i] !== signature[i]) throw new Error('Not a PNG');
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const chunks: Buffer[] = [];
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') chunks.push(Buffer.from(data));
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  if (interlace !== 0) throw new Error('Interlaced PNG is not supported');
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error('PNG must be 8-bit RGB or RGBA');
  }
  const inflated = inflateSync(Buffer.concat(chunks));
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const rgba = new Uint8Array(width * height * 4);
  let source = 0;
  let previous = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = inflated[source];
    source += 1;
    const raw = inflated.subarray(source, source + stride);
    source += stride;
    const row = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? row[i - channels] : 0;
      const up = previous[i];
      const upLeft = i >= channels ? previous[i - channels] : 0;
      const value = raw[i];
      if (filter === 0) row[i] = value;
      else if (filter === 1) row[i] = (value + left) & 255;
      else if (filter === 2) row[i] = (value + up) & 255;
      else if (filter === 3) row[i] = (value + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) row[i] = (value + paeth(left, up, upLeft)) & 255;
      else throw new Error('Bad PNG filter');
    }
    for (let x = 0; x < width; x++) {
      const from = x * channels;
      const to = (y * width + x) * 4;
      rgba[to] = row[from];
      rgba[to + 1] = row[from + 1];
      rgba[to + 2] = row[from + 2];
      rgba[to + 3] = channels === 4 ? row[from + 3] : 255;
    }
    previous = row;
  }
  return { width, height, rgba };
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const leftDistance = Math.abs(estimate - left);
  const upDistance = Math.abs(estimate - up);
  const diagonal = Math.abs(estimate - upLeft);
  if (leftDistance <= upDistance && leftDistance <= diagonal) return left;
  if (upDistance <= diagonal) return up;
  return upLeft;
}
