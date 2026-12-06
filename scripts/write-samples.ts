import { mkdirSync, writeFileSync } from 'node:fs';
import { DEFAULT_BOX, buildBox, toMtl, toObj } from '../src/geometry/box';
import { SAMPLE_HOUSE, buildHouse, toHouseMtl, toHouseObj } from '../src/geometry/house';

const mesh = buildBox(DEFAULT_BOX.width, DEFAULT_BOX.depth, DEFAULT_BOX.height);
const house = buildHouse(SAMPLE_HOUSE);
mkdirSync('samples', { recursive: true });
writeFileSync('samples/box_30x100x12.obj', toObj(mesh, 'box_30x100x12.mtl'));
writeFileSync('samples/box_30x100x12.mtl', toMtl());
writeFileSync('samples/house_30x100x12_gable.obj', toHouseObj(house, 'house_30x100x12_gable.mtl'));
writeFileSync('samples/house_30x100x12_gable.mtl', toHouseMtl());
