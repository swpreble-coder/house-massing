import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { CM_PER_FOOT } from '../src/geometry/box';
import { buildMassing, parseMassing, toMassingObj, wallFootprint } from '../src/geometry/massing';
import { parseObj, type ParsedObj } from '../src/geometry/parseObj';
import { renderPreview } from '../src/render/previewPng';

const spec = parseMassing(JSON.parse(readFileSync('samples/house_95x79.json', 'utf8')));
const parsed = parseObj(toMassingObj(spec, 'house_95x79.mtl'));
const main = spec.parts?.find((part) => part.name === 'main_2story');
if (!main) throw new Error('main_2story is missing');
const foot = wallFootprint(spec);
const shiftX = (foot.minX + foot.maxX) / 2;
const shiftZ = (foot.minZ + foot.maxZ) / 2;
const x0 = Math.min(...main.wall.map((point) => point[0]));
const x1 = Math.max(...main.wall.map((point) => point[0]));
const z0 = Math.min(...main.wall.map((point) => point[1]));
const z1 = Math.max(...main.wall.map((point) => point[1]));
const proud = 1 / 12;

const expected = [
  ['door_main_2story_front_1', x0 + 26, x0 + 29, 0, 7, z1 - proud, z1 + proud],
  ['window_main_2story_front_1', x0 + 6, x0 + 10, 3, 8, z1 - proud, z1 + proud],
  ['window_main_2story_front_2', x0 + 36, x0 + 39, 12, 16, z1 - proud, z1 + proud],
  ['window_main_2story_rear_1', x1 - 13, x1 - 8, 3, 7, z0 - proud, z0 + proud],
  ['window_main_2story_rear_2', x1 - 24, x1 - 20, 12, 16, z0 - proud, z0 + proud],
  ['garage_door_main_2story_rear_1', x1 - 49, x1 - 40, 0, 8, z0 - proud, z0 + proud],
] as const;

let failed = 0;
for (const face of parsed.faces) {
  if (face.verts.length < 3 || face.verts.some((index) => index < 0 || index >= parsed.vertices.length)) {
    console.error(`bad index on ${face.object}`);
    failed += 1;
  }
}
for (const [name, xa, xb, y0, y1, za, zb] of expected) {
  const verts = parsed.faces
    .filter((face) => face.object === name)
    .flatMap((face) => face.verts.map((index) => parsed.vertices[index]));
  if (verts.length === 0) {
    console.error(`${name} missing`);
    failed += 1;
    continue;
  }
  const min = (axis: 0 | 1 | 2) => Math.min(...verts.map((vertex) => vertex[axis] / CM_PER_FOOT));
  const max = (axis: 0 | 1 | 2) => Math.max(...verts.map((vertex) => vertex[axis] / CM_PER_FOOT));
  const got = {
    x: [min(0) + shiftX, max(0) + shiftX],
    yCm: [min(1) * CM_PER_FOOT, max(1) * CM_PER_FOOT],
    z: [min(2) + shiftZ, max(2) + shiftZ],
  };
  console.log(
    `${name} x ${got.x.map((n) => n.toFixed(2)).join('..')} ft, y ${got.yCm.map((n) => n.toFixed(2)).join('..')} cm, z ${got.z.map((n) => n.toFixed(2)).join('..')} ft`,
  );
  const near = (actual: number, want: number) => Math.abs(actual - want) < 1e-3;
  if (!near(min(0), Math.min(xa, xb) - shiftX) || !near(max(0), Math.max(xa, xb) - shiftX)) failed += 1;
  if (!near(min(1), y0) || !near(max(1), y1)) failed += 1;
  if (!near(min(2), Math.min(za, zb) - shiftZ) || !near(max(2), Math.max(za, zb) - shiftZ)) failed += 1;
}

if (buildMassing(spec).partIssues.length > 0) {
  console.error(buildMassing(spec).partIssues);
  failed += 1;
}

function keep(source: ParsedObj, names: readonly string[]): ParsedObj {
  const faces = source.faces.filter((face) => names.includes(face.object));
  return {
    ...source,
    faces,
    objects: [...new Set(faces.map((face) => face.object))],
    materials: [...new Set(faces.map((face) => face.material))],
  };
}

const mainBlock = keep(parsed, [
  'wing_main_2story',
  'roof_main_2story',
  ...expected.map((row) => row[0]),
]);
mkdirSync('/opt/cursor/artifacts', { recursive: true });
const shots = [
  ['/opt/cursor/artifacts/house_95x79_openings_front.png', mainBlock, 'front'],
  ['/opt/cursor/artifacts/house_95x79_openings_rear.png', mainBlock, 'back'],
  ['/opt/cursor/artifacts/house_95x79_full_front.png', parsed, 'front'],
  ['/opt/cursor/artifacts/house_95x79_full_rear.png', parsed, 'back'],
] as const;
for (const [path, mesh, view] of shots) {
  const image = renderPreview(mesh, 1400, 900, view);
  writeFileSync(path, image.png);
  console.log(`${path} (${image.width}x${image.height}, ${image.drawnPixels} drawn pixels)`);
  if (image.drawnPixels < 1000) failed += 1;
}
if (failed > 0) {
  console.error(`${failed} checks failed`);
  process.exit(1);
}
