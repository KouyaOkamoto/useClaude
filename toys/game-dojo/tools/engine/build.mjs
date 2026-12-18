// cpp/engine.cpp を前もってコンパイルして cpp/engine.o と cpp/engine.json を作る。
// ブラウザ（workers/cpp-compile-worker.js）は engine.json の hash が今の engine.h・engine.cpp・オプションと
// 同じときだけ engine.o を使う（違えば自分で engine.cpp をコンパイルする。約 10 秒）。
// 使い方: cd toys/game-dojo/tools/engine && npm ci && node build.mjs
import { runClang } from '@yowasp/clang';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { ENGINE_FLAGS, engineKey } from '../../cpp/engine-key.js';

const dir = new URL('../../cpp/', import.meta.url);
const files = {
  'engine.h': fs.readFileSync(new URL('engine.h', dir), 'utf8'),
  'engine.cpp': fs.readFileSync(new URL('engine.cpp', dir), 'utf8'),
};
const t0 = Date.now();
let log = '';
const dec = new TextDecoder();
const out = await runClang(['clang++', ...ENGINE_FLAGS, '-c', 'engine.cpp', '-o', 'engine.o'], files, {
  stdout: (b) => b && (log += dec.decode(b)),
  stderr: (b) => b && (log += dec.decode(b)),
});
if (log) console.log(log);
const obj = out['engine.o'];
fs.writeFileSync(new URL('engine.o', dir), obj);
const hash = await engineKey(files['engine.h'], files['engine.cpp'], (s) => createHash('sha256').update(s).digest('hex'));
fs.writeFileSync(new URL('engine.json', dir), JSON.stringify({ hash, bytes: obj.length }, null, 2) + '\n');
console.log(`engine.o ${obj.length} bytes, ${Date.now() - t0} ms, hash ${hash}`);
