// 外部から読み込むもの（すべてバージョン固定）。ブラウザのキャッシュに残るので 2 回目からは速い。
export const CDN = {
  // C/C++: LLVM/Clang/LLD そのものを Wasm にしたもの（YoWASP）。本体は約 100MB
  clang: [
    'https://cdn.jsdelivr.net/npm/@yowasp/clang@22.0.0-git20695-13/gen/bundle.js',
    'https://unpkg.com/@yowasp/clang@22.0.0-git20695-13/gen/bundle.js',
  ],
  // C/C++ のプログラムを動かすときの WASI（OS の代わりの窓口）を JS で用意するライブラリ
  wasiShim: 'https://cdn.jsdelivr.net/npm/@bjorn3/browser_wasi_shim@0.4.2/dist/index.js',
  // Python: CPython を Wasm にしたもの（Pyodide）
  pyodide: 'https://cdn.jsdelivr.net/npm/pyodide@314.0.8/pyodide.mjs',
  // Java: JVM を Wasm/JS で作ったもの（CheerpJ）
  cheerpj: 'https://cjrtnc.leaningtech.com/4.3/loader.js',
};
