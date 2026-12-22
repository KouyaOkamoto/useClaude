#!/bin/sh
# CodeMirror 6 を1ファイル（vendor/codemirror.js）にまとめる。GitHub Pages ではビルドしないので、結果をコミットする。
# バージョンは package-lock.json で固定。Node.js が必要。
set -eu
cd "$(dirname "$0")"
npm ci --no-audit --no-fund
npx esbuild entry.js --bundle --format=esm --minify --legal-comments=eof --banner:js="/*! CodeMirror 6 と Lezer（@codemirror/*, @lezer/*）を esbuild で1ファイルにまとめたもの。MIT License, Copyright (C) Marijn Haverbeke and others. https://codemirror.net/ */" --outfile=../../vendor/codemirror.js
ls -la ../../vendor/codemirror.js
