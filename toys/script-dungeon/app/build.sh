#!/bin/sh
# TypeScript のソース（app/）をビルドし、結果を toys/script-dungeon/ 直下（index.html と build/）に置く
# 必要なもの: Node.js 20 以上（初回は npm ci）
set -eu
cd "$(dirname "$0")"
[ -d node_modules ] || npm ci
npm run build
rm -rf ../build ../index.html
cp -R dist/build ../build
cp dist/index.html ../index.html
ls -l ../index.html ../build
