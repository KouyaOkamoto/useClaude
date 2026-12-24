#!/usr/bin/env bash
# vendor/mysql（ブラウザで動く MySQL 9.7 サーバー）を作り直す。
# benmerckx/mysql-wasm（GPL-2.0）に、patches/ と mysql-wasm.patch の変更を当ててビルドする。4 コアで 1 時間ほどかかる。
# 必要なもの: Linux、git、cmake、ninja、bison、perl、Node.js、C++ コンパイラー、Emscripten SDK 6.0.9（emcc に PATH を通しておく）
# 使い方: tools/mysql/build.sh <作業フォルダー>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="${1:?作業フォルダーを指定してください}"
if [[ ! -d "$work/mysql-wasm" ]]; then
  git clone https://github.com/benmerckx/mysql-wasm "$work/mysql-wasm"
  git -C "$work/mysql-wasm" checkout 15e3a6fe5a539a48ad99a16252980f7c200106fd
  git -C "$work/mysql-wasm" submodule update --init --depth 1
  git -C "$work/mysql-wasm" apply "$here/mysql-wasm.patch"
  cp "$here"/patches/*.patch "$work/mysql-wasm/patches/"
fi
cd "$work/mysql-wasm"
scripts/build-dependencies
scripts/build-emscripten
out="$here/../../vendor/mysql"
mkdir -p "$out"
cp dist/browser/mysqld.js dist/mysqld.wasm dist/assets.data dist/datadir.data "$out/"
node "$here/clock.mjs" "$out/mysqld.js"
cp -R dist/licenses "$out/"
