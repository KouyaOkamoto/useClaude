#!/bin/sh
# ブラウザ内 Java（CheerpJ / Java 8）で使う jar を作る。OpenJDK 8 が必要。
#   tools.jar … OpenJDK 8 の lib/tools.jar から javac と javap に要る部分だけを取り出したもの
#   lab.jar   … src/wasmlab/Lab.java（コンパイル・javap・実行の補助）
# Ubuntu なら: sudo apt install openjdk-8-jdk-headless
set -eu
cd "$(dirname "$0")"
JAVA8_HOME=${JAVA8_HOME:-/usr/lib/jvm/java-8-openjdk-amd64}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkdir "$work/tools"
(cd "$work/tools" && unzip -q "$JAVA8_HOME/lib/tools.jar" \
  'com/sun/tools/javac/*' 'com/sun/source/*' 'com/sun/tools/javap/*' \
  'com/sun/tools/classfile/*' 'com/sun/tools/doclint/*' 'META-INF/services/*')
# 使わないサービス定義は消す（入っていないクラスを指すため）
find "$work/tools/META-INF/services" -type f ! -name 'com.sun.source.*' ! -name 'javax.tools.*' -delete 2>/dev/null || true
rm -f tools.jar
(cd "$work/tools" && "$JAVA8_HOME/bin/jar" cfM "$OLDPWD/tools.jar" .)

mkdir "$work/lab"
"$JAVA8_HOME/bin/javac" -encoding UTF-8 -source 8 -target 8 -cp tools.jar -d "$work/lab" src/wasmlab/Lab.java
rm -f lab.jar
"$JAVA8_HOME/bin/jar" cf lab.jar -C "$work/lab" .
ls -la tools.jar lab.jar
