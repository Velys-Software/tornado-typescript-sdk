// The package root is "type": "module". This marker makes Node (and TypeScript)
// read dist/cjs/*.js and dist/cjs/*.d.ts as CommonJS.
import { writeFileSync } from 'node:fs';

writeFileSync(
  new URL('../dist/cjs/package.json', import.meta.url),
  JSON.stringify({ type: 'commonjs' }, null, 2) + '\n',
);
