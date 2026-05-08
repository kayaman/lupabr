import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const repoRoot = resolve(root, '../..');
const dist = resolve(root, 'dist');
const designSystem = resolve(repoRoot, 'design-system');

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

// Design system → /colors_and_type.css and /assets/
await cp(resolve(designSystem, 'colors_and_type.css'), resolve(dist, 'colors_and_type.css'));
await cp(resolve(designSystem, 'assets'), resolve(dist, 'assets'), { recursive: true });

// Marketing source
await cp(resolve(root, 'index.html'), resolve(dist, 'index.html'));
await cp(resolve(root, 'site.css'), resolve(dist, 'site.css'));
await cp(resolve(root, 'trending.js'), resolve(dist, 'trending.js'));

console.log(`built → ${dist}`);
