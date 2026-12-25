# 同梱しているもの

| もの | 版 | ライセンス | 変更 |
| --- | --- | --- | --- |
| `mysql/` | MySQL Community Server 9.7.4（benmerckx/mysql-wasm 経由）と OpenSSL | GPL-2.0（`mysql/licenses/mysql-server.txt`）、Apache-2.0（`mysql/licenses/openssl.txt`） | あり |
| `jars/mysql-connector-j-9.7.0.jar` | 9.7.0 | GPL-2.0 + Universal FOSS Exception（`jars/LICENSE-mysql-connector-j.txt`） | なし（Maven Central のまま） |
| `jars/tomcat-*.jar` | 11.0.30 | Apache-2.0（`jars/LICENSE-tomcat.txt`、`jars/NOTICE-tomcat.txt`） | なし（同上） |
| `jars/junit/junit-*.jar` | 5.14.5 / Platform 1.14.5 | EPL-2.0（`jars/junit/LICENSE-junit.md`）。ソースは https://github.com/junit-team/junit-framework の `r5.14.5` | なし（同上） |
| `jars/junit/opentest4j-1.3.0.jar`、`apiguardian-api-1.1.2.jar` | 1.3.0、1.1.2 | Apache-2.0（`jars/junit/LICENSE-opentest4j-apiguardian.txt`） | なし（同上） |
| `jars/ide.jar` | — | ソースは `../java`。Connector/J のクラスを 1 つ変更したもの（`../java/patched`、GPL-2.0）と、Tomcat のクラスを 2 つ変更したもの（`../java/src/org/apache/tomcat`、Apache-2.0）を含む | — |
| `esbuild/` | esbuild-wasm 0.28.2 | MIT（`esbuild/LICENSE.md`） | なし（`esbuild.wasm` を gzip しただけ） |
| `npm/*.tgz` | react 19.3.1、react-dom 19.3.1、scheduler 0.28.0 | MIT（それぞれの .tgz の中の `LICENSE`） | なし（npm のまま） |
| `codemirror.js` | CodeMirror 6 / Lezer | MIT（先頭に表記） | なし（1 ファイルにまとめただけ） |

## MySQL のソース

`mysql/` の実行ファイルに対応するソースは、次のもので全部そろう。`../tools/mysql/build.sh` がこの順に組み立てる。

- https://github.com/mysql/mysql-server の `780b506e8296a61f2a7067bf2087d32c78e0bb76`
- https://github.com/benmerckx/mysql-wasm の `15e3a6fe5a539a48ad99a16252980f7c200106fd`
- このリポジトリの `tools/mysql/mysql-wasm.patch`（接続をメモリの上で受ける・Performance Schema を入れる）、`tools/mysql/patches/`、`tools/mysql/clock.mjs`（時計をずらす）

`build.sh` は、段階ごとに行った作業を 1 本にまとめたもので、まっさらな環境から通しでは試していない。
