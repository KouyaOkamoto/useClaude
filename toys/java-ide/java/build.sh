#!/bin/sh
# java/src と、手を入れた Connector/J のクラスから vendor/jars/ide.jar を作る。JDK 21 が必要。
# ほかの jar（vendor/jars）は Maven Central のものをそのまま置いている（vendor/README.md）。
set -eu
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
jars=../vendor/jars
cp=$(ls $jars/*.jar $jars/junit/*.jar | grep -v '/ide\.jar$' | tr '\n' ':')
# shellcheck disable=SC2046
javac -source 21 -target 21 -nowarn \
  --add-exports jdk.compiler/com.sun.tools.javac.api=ALL-UNNAMED \
  --add-exports jdk.compiler/com.sun.tools.javac.code=ALL-UNNAMED \
  --add-exports jdk.compiler/com.sun.tools.javac.util=ALL-UNNAMED \
  --add-exports java.base/jdk.internal.org.objectweb.asm=ALL-UNNAMED \
  --add-exports java.base/jdk.internal.access=ALL-UNNAMED \
  --add-exports java.base/sun.reflect.annotation=ALL-UNNAMED \
  -encoding UTF-8 -cp "$cp" -d "$work" $(find src patched -name '*.java')
rm -f $jars/ide.jar
jar --create --file $jars/ide.jar --date=2026-01-01T00:00:00Z -C "$work" .
ls -la $jars/ide.jar
