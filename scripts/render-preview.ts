import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseObj } from '../src/geometry/parseObj';
import { renderPreview } from '../src/render/previewPng';

function write(objPath: string, view: 'front' | 'back' | 'top', out: string) {
  const image = renderPreview(parseObj(readFileSync(objPath, 'utf8')), 1400, 900, view);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, image.png);
  console.log(`${out} (${image.width}x${image.height}, ${image.drawnPixels} drawn pixels)`);
}

const box = process.env.PREVIEW_OUT ?? '/opt/cursor/artifacts/preview_box_30x100x12.png';
write('samples/box_30x100x12.obj', 'back', box);
write('samples/house_30x100x12_gable.obj', 'front', '/opt/cursor/artifacts/preview_house_30x100x12_gable_front.png');
write('samples/house_30x100x12_gable.obj', 'back', '/opt/cursor/artifacts/preview_house_30x100x12_gable_back.png');
write('samples/house_85x57_multiwing.obj', 'back', 'samples/previews/house_85x57_rear.png');
write('samples/house_85x57_multiwing.obj', 'front', 'samples/previews/house_85x57_front.png');
write('samples/house_85x57_multiwing.obj', 'top', 'samples/previews/house_85x57_top.png');
write('samples/house_95x79.obj', 'front', 'samples/previews/house_95x79_rear.png');
write('samples/house_95x79.obj', 'back', 'samples/previews/house_95x79_front.png');
write('samples/house_95x79.obj', 'top', 'samples/previews/house_95x79_top.png');
