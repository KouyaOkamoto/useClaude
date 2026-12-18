// engine.o を作るときのオプションと、「どの engine.h・engine.cpp から作ったか」を表す鍵。
// tools/engine/build.mjs（Node）と workers/cpp-compile-worker.js（ブラウザ）の両方から使う
export const CLANG_VERSION = '22.0.0-git20695-13';
export const ENGINE_FLAGS = ['-std=c++20', '-O2', '-Wall', '-fno-exceptions'];

// sha256: 文字列 → 16 進の文字列（Node とブラウザで用意の仕方が違うので外から渡す）
export async function engineKey(header, source, sha256) {
  return sha256([CLANG_VERSION, ENGINE_FLAGS.join(' '), header, source].join('\0'));
}
