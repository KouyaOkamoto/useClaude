#!/bin/sh
# 判定用の補助 jar（dojo.jar）を作る。JDK 21 が必要（ブラウザ側は CheerpJ の Java 21）。
# Runner は javac の作業場を使い回すために javac の内部 API（JavacTaskPool など）を使うので、--add-exports を付けて
# 手元の JDK でコンパイルする（--release とは一緒に使えない）。
#   src/dojo/Runner.java  … コンパイル・時間切れの確認の差し込み・実行
#   src/dojo/T.java       … 自作の小さいテストランナー
#   src/dojo/G.java       … 時間切れの見張り
#   src/dojo/Gen.java     … 隠しテスト用の大きな入力
#   src/dojo/Inspect.java … リフレクションでの構造の検査
#   src/dojo/Db.java      … DB コースの判定の補助（DB の初期化・中身の確認）
#   src/dojo/pg/          … 学習用の JDBC ドライバ（jdbc:pglite:mem）。Base*.java は GenStubs.java で生成
set -eu
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
exports="--add-exports jdk.compiler/com.sun.tools.javac.api=ALL-UNNAMED --add-exports jdk.compiler/com.sun.tools.javac.code=ALL-UNNAMED --add-exports jdk.compiler/com.sun.tools.javac.util=ALL-UNNAMED"
# shellcheck disable=SC2086
javac -source 21 -target 21 $exports -encoding UTF-8 -Xlint:all -Xlint:-serial -d "$work" src/dojo/*.java src/dojo/pg/*.java
rm -f dojo.jar
# 日時を固定して、中身が同じなら同じ jar になるようにする
mkdir -p "$work/META-INF/services" && echo dojo.pg.PgDriver > "$work/META-INF/services/java.sql.Driver"
jar --create --file dojo.jar --date=2026-01-01T00:00:00Z -C "$work" .
ls -la dojo.jar
