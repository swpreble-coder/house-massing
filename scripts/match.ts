import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildMassing } from '../src/geometry/massing';
import { keyPoints, lookupPoint, project, solveCamera, type Pair } from '../src/photo/check';
import { decodeImage, loadHouse, renderOverlay } from '../src/photo/overlay';

const housePath = flag('--house');
const photoPath = flag('--photo');
const pointsPath = flag('--points');
const outPath = flag('--out');
const fovText = optionalFlag('--fov');
const fixedFov = fovText === undefined ? undefined : Number(fovText);
if (fovText !== undefined && !(Number.isFinite(fixedFov) && fixedFov !== undefined && fixedFov > 0)) {
  throw new Error('--fov must be a positive number of degrees');
}

const spec = loadHouse(housePath);
const points = keyPoints(spec);
const mesh = buildMassing(spec);
const photo = readFileSync(photoPath);
const image = decodeImage(photo);
const pairs = parsePairs(JSON.parse(readFileSync(pointsPath, 'utf8')), points);
const solved = solveCamera(pairs, image.width, image.height, fixedFov);
const overlay = renderOverlay({
  vertices: mesh.vertices,
  faces: mesh.faces,
  camera: solved.camera,
  photo,
  opacity: 0.45,
  edges: true,
});
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, overlay.png);

const { eye, yaw, pitch, roll, fovY: solvedFov } = solved.camera;
console.log(`eye ${eye.map((value) => value.toFixed(2)).join(' ')} ft`);
console.log(`yaw ${yaw.toFixed(4)} rad`);
console.log(`pitch ${pitch.toFixed(4)} rad`);
console.log(`roll ${roll.toFixed(4)} rad`);
console.log(`fov ${solvedFov.toFixed(2)} deg`);
console.log(`mean error ${solved.meanErrorPx.toFixed(3)} px`);
console.log(`max error ${solved.maxErrorPx.toFixed(3)} px`);
console.log('pair\tmodel\terror_px');
pairs.forEach((pair, index) => {
  console.log(`${index}\t${pair.label}\t${solved.errorsPx[index].toFixed(3)}`);
});
console.log('name\trole\tx\ty\tz\tpx\tpy');
for (const point of points) {
  const hit = project(solved.camera, point.at, image.width, image.height);
  const pixel = hit ? `${hit[0].toFixed(1)}\t${hit[1].toFixed(1)}` : 'behind\tbehind';
  const [x, y, z] = point.at;
  console.log(`${point.name}\t${point.role}\t${x.toFixed(2)}\t${y.toFixed(2)}\t${z.toFixed(2)}\t${pixel}`);
}

function parsePairs(value: unknown, named: ReturnType<typeof keyPoints>): (Pair & { label: string })[] {
  if (!Array.isArray(value)) throw new Error('points.json must be a list');
  return value.map((item, index) => {
    if (!item || typeof item !== 'object') throw new Error(`points[${index}] is not an object`);
    const row = item as { model?: unknown; photo?: unknown };
    if (!Array.isArray(row.photo) || row.photo.length !== 2) throw new Error(`points[${index}].photo needs two pixels`);
    const px = Number(row.photo[0]);
    const py = Number(row.photo[1]);
    if (!Number.isFinite(px) || !Number.isFinite(py)) throw new Error(`points[${index}].photo is not a pixel`);
    let model: [number, number, number] | string;
    if (typeof row.model === 'string') model = row.model;
    else if (Array.isArray(row.model) && row.model.length === 3) {
      model = [Number(row.model[0]), Number(row.model[1]), Number(row.model[2])];
    } else throw new Error(`points[${index}].model must be a name or three numbers`);
    const at = lookupPoint(named, model);
    const label = typeof model === 'string' ? model : at.map((value) => value.toFixed(2)).join(',');
    return { model: at, photo: [px, py], label };
  });
}

function flag(name: string): string {
  const value = optionalFlag(name);
  if (value === undefined) throw new Error(`Missing ${name}`);
  return value;
}

function optionalFlag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`Missing ${name}`);
  return value;
}
