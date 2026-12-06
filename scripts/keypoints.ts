import { keyPoints } from '../src/photo/check';
import { loadHouse } from '../src/photo/overlay';

const house = flag('--house');
const points = keyPoints(loadHouse(house));
for (const point of points) {
  const [x, y, z] = point.at;
  console.log(`${point.name}\t${point.role}\t${x.toFixed(2)}\t${y.toFixed(2)}\t${z.toFixed(2)}`);
}
console.log(`${points.length} key points`);

function flag(name: string): string {
  const index = process.argv.indexOf(name);
  const value = index === -1 ? undefined : process.argv[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`Missing ${name}`);
  return value;
}
