#!/bin/sh
# TypeScript のソース（app/）をビルドし、結果を toys/asobi/ 直下（*.html・build/・sw.js）に置く
# 必要なもの: Node.js 20 以上（初回は npm ci）
set -eu
cd "$(dirname "$0")"
[ -d node_modules ] || npm ci
npm run build
rm -rf ../build ../index.html ../host.html ../play.html ../avatar.html ../sw.js
cp -R dist/build ../build
cp dist/index.html dist/host.html dist/play.html dist/avatar.html ../
[ -f dist/sw.js ] && cp dist/sw.js ../
ls -l ../*.html ../build
