// core/ が DOM・ui/・時刻・Math.random に依存していないことを、ソースを読んで確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const coreDir = fileURLToPath(new URL('../core/', import.meta.url));
const files = readdirSync(coreDir).filter((f) => f.endsWith('.js'));

const FORBIDDEN = [
  [/\bdocument\b/, 'document'],
  [/\bwindow\b/, 'window'],
  [/Math\.random/, 'Math.random'],
  [/\bDate\b/, 'Date'],
  [/\bperformance\b/, 'performance'],
  [/\b(setTimeout|setInterval|requestAnimationFrame)\b/, 'タイマー'],
  [/\blocalStorage\b/, 'localStorage'],
  [/\bfetch\s*\(/, 'fetch'],
];

test('core/ のファイルがある', () => {
  assert.deepEqual(files.sort(), ['board.js', 'cpu.js', 'game.js', 'rng.js']);
});

for (const f of files) {
  test(`core/${f} は禁止されたものを参照しない`, () => {
    const src = readFileSync(join(coreDir, f), 'utf8');
    for (const [re, name] of FORBIDDEN) assert.ok(!re.test(src), `${f} が ${name} を参照している`);
    const imports = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? m[2]);
    for (const spec of imports) {
      assert.match(spec, /^\.\/[\w-]+\.js$/, `${f} が core/ の外を import している: ${spec}`);
    }
  });
}
