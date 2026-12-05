import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DEFAULT_BOX, buildBox, toMtl, toObj } from '../src/geometry/box';
import { SAMPLE_HOUSE, buildHouse, toHouseMtl, toHouseObj } from '../src/geometry/house';
import { parseMassing, toMassingMtl, toMassingObj } from '../src/geometry/massing';

const mesh = buildBox(DEFAULT_BOX.width, DEFAULT_BOX.depth, DEFAULT_BOX.height);
const house = buildHouse(SAMPLE_HOUSE);
const multi = parseMassing(JSON.parse(readFileSync('samples/house_85x57_multiwing.json', 'utf8')));
const house68 = parseMassing(JSON.parse(readFileSync('samples/house_68x58.json', 'utf8')));
mkdirSync('samples', { recursive: true });
writeFileSync('samples/box_30x100x12.obj', toObj(mesh, 'box_30x100x12.mtl'));
writeFileSync('samples/box_30x100x12.mtl', toMtl());
writeFileSync('samples/house_30x100x12_gable.obj', toHouseObj(house, 'house_30x100x12_gable.mtl'));
writeFileSync('samples/house_30x100x12_gable.mtl', toHouseMtl());
writeFileSync('samples/house_85x57_multiwing.obj', toMassingObj(multi, 'house_85x57_multiwing.mtl'));
writeFileSync('samples/house_85x57_multiwing.mtl', toMassingMtl(multi));
writeFileSync('samples/house_68x58.obj', toMassingObj(house68, 'house_68x58.mtl'));
writeFileSync('samples/house_68x58.mtl', toMassingMtl(house68));
