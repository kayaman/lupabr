import { mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const dist = resolve(root, 'dist');

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

const handlers = [
  { name: 'ask', entry: 'src/handlers/ask.ts' },
  { name: 'conversations', entry: 'src/handlers/conversations.ts' },
  { name: 'presignup', entry: 'src/handlers/presignup.ts' },
  { name: 'share', entry: 'src/handlers/share.ts' },
  { name: 'trending', entry: 'src/handlers/trending.ts' },
  { name: 'waitlist', entry: 'src/handlers/waitlist.ts' },
];

for (const h of handlers) {
  await build({
    entryPoints: [resolve(root, h.entry)],
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    outfile: resolve(dist, h.name, 'index.mjs'),
    sourcemap: true,
    minify: false,
    legalComments: 'none',
    banner: {
      js: "import { createRequire as ___cr } from 'module'; const require = ___cr(import.meta.url);",
    },
    // Bedrock needs the credential provider chain bundled with the ask handler.
    external: h.name === 'ask' ? [] : ['@aws-sdk/*'],
  });
  console.log(`built ${h.name} → dist/${h.name}/index.mjs`);
}
