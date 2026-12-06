import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseObj } from '../src/geometry/parseObj';
import { renderPreview } from '../src/render/previewPng';

const parsed = parseObj(readFileSync('samples/box_30x100x12.obj', 'utf8'));
const image = renderPreview(parsed);
const out = process.env.PREVIEW_OUT ?? '/opt/cursor/artifacts/preview_box_30x100x12.png';
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, image.png);
console.log(`${out} (${image.width}x${image.height}, ${image.drawnPixels} drawn pixels)`);
