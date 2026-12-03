import { mkdirSync, writeFileSync } from 'node:fs';
import { DEFAULT_BOX, buildBox, toMtl, toObj } from '../src/geometry/box';

const mesh = buildBox(DEFAULT_BOX.width, DEFAULT_BOX.depth, DEFAULT_BOX.height);
mkdirSync('samples', { recursive: true });
writeFileSync('samples/box_30x100x12.obj', toObj(mesh, 'box_30x100x12.mtl'));
writeFileSync('samples/box_30x100x12.mtl', toMtl());
