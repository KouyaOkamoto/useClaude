// ビルドした mysqld.js に、時計をずらすしくみを足す（build.sh が最後に呼ぶ）。使い方: node clock.mjs mysqld.js
// NOW() などの元になる CLOCK_REALTIME だけを、Module.shiftClock(ミリ秒) の分だけずらす。待ち時間を計る CLOCK_MONOTONIC と、
// ファイルの更新日時（IndexedDB への保存が使う）は変えない。
// 幅は、全スレッドが共有する wasm のメモリの 512 バイト目に置く。静的なデータは 1000 から始まるので、その前は使われていない。
import { readFileSync, writeFileSync } from 'node:fs';

const file = process.argv[2];
let code = readFileSync(file, 'utf8');
const swap = (from, to) => {
  const all = [...code.matchAll(new RegExp(from, 'g'))];
  if (all.length !== 1) throw new Error(`${from} が ${all.length} か所あります。Emscripten の出力が変わっていないか確かめてください`);
  code = code.replace(all[0][0], () => to(all[0]));
};
if (code.includes('shiftClock')) throw new Error('もう足してあります');
let heap;
// clock_time_get。戻り値を書く (v(),F) が、BigInt64Array の見え方
swap(String.raw`if\((\w+)===0\)\1=Date\.now\(\);(else if\(\w+\)\1=performance\.timeOrigin\+performance\.now\(\);else return 52;\1=Math\.round\(\1\*1E3\*1E3\);\((\w+)\(\),(\w+)\))`, ([, a, rest, view, big]) => {
  heap = `(${view}(),${big})`;
  return `if(${a}===0)${a}=shiftedNow();${rest}`;
});
// emscripten_date_now
swap(String.raw`var (\w+)=\(\)=>Date\.now\(\),`, ([, name]) => `var shiftedNow=()=>Date.now()+Number(Atomics.load(${heap},64)),${name}=()=>shiftedNow(),`);
swap(String.raw`Module\.ccall=`, () => `Module.shiftClock=ms=>{Atomics.store(${heap},64,BigInt(ms))};Module.ccall=`);
writeFileSync(file, code);
