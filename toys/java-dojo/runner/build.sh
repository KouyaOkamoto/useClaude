#!/bin/sh
# 判定用の補助 jar（dojo.jar）を作る。JDK 21 以降が必要（ブラウザ側は CheerpJ の Java 21）。
#   src/dojo/Runner.java … コンパイル・時間切れの確認の差し込み・実行
#   src/dojo/T.java      … 自作の小さいテストランナー
#   src/dojo/G.java      … 時間切れの見張り
set -eu
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
javac --release 21 -encoding UTF-8 -Xlint:all -Xlint:-serial -d "$work" src/dojo/*.java
rm -f dojo.jar
# 日時を固定して、中身が同じなら同じ jar になるようにする
jar --create --file dojo.jar --date=2026-01-01T00:00:00Z -C "$work" .
ls -la dojo.jar
