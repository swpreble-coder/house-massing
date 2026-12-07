import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { parseMassing } from '../src/geometry/massing';
import { planSheet } from '../src/plan/sheet';
import { planSvg } from '../src/plan/svg';

const [input, output] = process.argv.slice(2);
if (!input) throw new Error('Usage: npm run plan -- <house.json> [out.png]');
const out = output ?? `${input.replace(/\.json$/, '')}.plan.png`;
const title = basename(input, '.json').replace(/_/g, ' ');
const spec = parseMassing(JSON.parse(readFileSync(input, 'utf8')));
const { svg } = planSvg(planSheet(spec, title));
const image = new Resvg(svg, { font: { loadSystemFonts: true } }).render();
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, image.asPng());
console.log(`${out} (${image.width}x${image.height})`);
