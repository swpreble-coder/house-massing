import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { CM_PER_FOOT } from '../src/geometry/box';
import { buildMassing, parseMassing, toMassingMtl, toMassingObj, wallFootprint } from '../src/geometry/massing';
import { parseObj } from '../src/geometry/parseObj';
import type { PlanOpening, PlanPartSpec } from '../src/geometry/planPart';
import { renderPreview } from '../src/render/previewPng';

const spec = parseMassing(JSON.parse(readFileSync('samples/house_95x79.json', 'utf8')));
const obj = toMassingObj(spec, 'house_95x79.mtl');
const mtl = toMassingMtl(spec);
const parsed = parseObj(obj);
const foot = wallFootprint(spec);
const shiftX = (foot.minX + foot.maxX) / 2;
const shiftZ = (foot.minZ + foot.maxZ) / 2;
const proud = 1 / 12;

function measuredBox(part: PlanPartSpec, opening: PlanOpening) {
  const x0 = Math.min(...part.wall.map((point) => point[0]));
  const x1 = Math.max(...part.wall.map((point) => point[0]));
  const z0 = Math.min(...part.wall.map((point) => point[1]));
  const z1 = Math.max(...part.wall.map((point) => point[1]));
  const u0 = opening.offset;
  const u1 = opening.offset + opening.width;
  const y0 = opening.sill;
  const y1 = opening.sill + opening.height;
  if (opening.wall === 'rear') return { xa: x1 - u1, xb: x1 - u0, y0, y1, za: z0 - proud, zb: z0 + proud };
  if (opening.wall === 'front') return { xa: x0 + u0, xb: x0 + u1, y0, y1, za: z1 - proud, zb: z1 + proud };
  if (opening.wall === 'left') return { xa: x1 - proud, xb: x1 + proud, y0, y1, za: z1 - u1, zb: z1 - u0 };
  return { xa: x0 - proud, xb: x0 + proud, y0, y1, za: z0 + u0, zb: z0 + u1 };
}

let failed = 0;
for (const face of parsed.faces) {
  if (face.verts.length < 3 || face.verts.some((index) => index < 0 || index >= parsed.vertices.length)) {
    console.error(`bad index on ${face.object}`);
    failed += 1;
  }
}

const names: string[] = [];
const counts = new Map<string, number>();
for (const part of spec.parts ?? []) {
  for (const opening of part.openings ?? []) {
    const key = `${opening.type}:${part.name}:${opening.wall}`;
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    const name = `${opening.type}_${part.name}_${opening.wall}_${n}`;
    names.push(name);
    const verts = parsed.faces
      .filter((face) => face.object === name)
      .flatMap((face) => face.verts.map((index) => parsed.vertices[index]));
    if (verts.length === 0) {
      console.error(`${name} missing`);
      failed += 1;
      continue;
    }
    const box = measuredBox(part, opening);
    const cm = (axis: 0 | 1 | 2) => {
      const values = verts.map((vertex) => vertex[axis]);
      return [Math.min(...values), Math.max(...values)] as const;
    };
    const got = [cm(0), cm(1), cm(2)];
    const want = [
      [(Math.min(box.xa, box.xb) - shiftX) * CM_PER_FOOT, (Math.max(box.xa, box.xb) - shiftX) * CM_PER_FOOT],
      [box.y0 * CM_PER_FOOT, box.y1 * CM_PER_FOOT],
      [(Math.min(box.za, box.zb) - shiftZ) * CM_PER_FOOT, (Math.max(box.za, box.zb) - shiftZ) * CM_PER_FOOT],
    ];
    console.log(
      `${name} x ${got[0].map((n) => n.toFixed(2)).join('..')} y ${got[1].map((n) => n.toFixed(2)).join('..')} z ${got[2].map((n) => n.toFixed(2)).join('..')} cm`,
    );
    for (let axis = 0; axis < 3; axis += 1) {
      if (Math.abs(got[axis][0] - want[axis][0]) > 0.05 || Math.abs(got[axis][1] - want[axis][1]) > 0.05) {
        console.error(`${name} axis ${axis} ${got[axis].join('..')} cm, expected ${want[axis].join('..')} cm`);
        failed += 1;
      }
    }
  }
}

const openingObjects = parsed.objects.filter((name) => /^(window|door|garage_door)_/.test(name));
if (openingObjects.length !== names.length || names.some((name) => !openingObjects.includes(name))) {
  console.error(`opening objects ${openingObjects.join(', ')}`);
  failed += 1;
}
const issues = buildMassing(spec).partIssues;
if (issues.length > 0) {
  console.error(issues);
  failed += 1;
}
console.log(`${names.length} openings, none left out`);

mkdirSync('/opt/cursor/artifacts', { recursive: true });
writeFileSync('/opt/cursor/artifacts/house_95x79.obj', obj);
writeFileSync('/opt/cursor/artifacts/house_95x79.mtl', mtl);
const shots = [
  ['/opt/cursor/artifacts/house_95x79_front.png', 'front'],
  ['/opt/cursor/artifacts/house_95x79_rear.png', 'rear'],
  ['/opt/cursor/artifacts/house_95x79_rear_three_quarter.png', 'back'],
] as const;
for (const [path, view] of shots) {
  const image = renderPreview(parsed, 1400, 900, view);
  writeFileSync(path, image.png);
  console.log(`${path} (${image.width}x${image.height}, ${image.drawnPixels} drawn pixels)`);
  if (image.drawnPixels < 1000) failed += 1;
}
if (failed > 0) {
  console.error(`${failed} checks failed`);
  process.exit(1);
}
