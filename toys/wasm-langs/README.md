# いろんな言語を Wasm で

C / C++ / Java / C# / Python のコードを、ブラウザの中だけでコンパイルして実行するページ。
どの言語も WebAssembly（Wasm）の上で動くが、「どこが Wasm なのか」は言語によって違う。それを、中間表現（Wasm アセンブリ・JVM バイトコード・IL・Python バイトコード）を見比べながら学ぶ。

| 言語 | 方式 | コンパイラ | 実行するもの | 中間表現タブ |
| --- | --- | --- | --- | --- |
| C / C++ | ① コードを Wasm に | clang + wasm-ld（YoWASP、それ自体が Wasm） | ブラウザの Wasm エンジン（WASI は browser_wasi_shim） | `clang -S` の Wasm アセンブリ |
| Java | ② ランタイムを Wasm に | OpenJDK 8 の javac（CheerpJ の上で動く） | CheerpJ（Java 8） | `javap -c` / `-v` |
| C# | ② ランタイムを Wasm に | Roslyn 5（.NET の上で動く） | .NET 10 の browser-wasm ランタイム（Mono） | IL（自作の簡易 ildasm） |
| Python | ③ インタプリタを Wasm に | CPython の compile() | Pyodide（CPython 3.14） | `dis` |

## ファイル

```
index.html / style.css / main.js   画面
langs.js                           言語ごとの「準備・コンパイル・実行・停止」をそろえた入口
samples.js                         サンプルとヒント
cdn.js                             外部から読むもの（バージョン固定）
workers/                           Web Worker（clang、.wasm の実行、Python、C#）。output.js は出力をまとめて送る係
java/                              Java 用の jar（build.sh で作る。下記）
csharp/src/                        C# 環境のソース（Roslyn の呼び出しと IL 逆アセンブラ）
csharp/_framework/                 C# 環境のビルド結果（GitHub Actions がコミットする。手で触らない）
```

## Java の jar を作り直す

`java/build.sh` が OpenJDK 8 から 2 つの jar を作る（OpenJDK 8 が必要: `sudo apt install openjdk-8-jdk-headless`）。

- `tools.jar` … OpenJDK 8 の `lib/tools.jar` から javac と javap に要る部分だけを取り出したもの（約 2.4MB。GPLv2 + Classpath Exception）
- `lab.jar` … `java/src/wasmlab/Lab.java`（コンパイル・javap・標準入力つきの実行・System.exit の捕捉）

手元の JDK 8 で確かめるときは:

```sh
java -cp toys/wasm-langs/java/tools.jar:toys/wasm-langs/java/lab.jar wasmlab.Lab Main.java Main
```

CheerpJ は Java 8 を選んでいる（javac 8 を tools.jar として動かす方法が JavaFiddle などで実績があるため）。そのため Java 9 以降の書き方（var、record など）は使えない。

## C# 環境のビルド（GitHub Actions）

`csharp/src/` を変えて main 以外のブランチに push すると、`.github/workflows/wasm-langs-csharp.yml` が
`dotnet publish`（.NET 10、browser-wasm）をして `csharp/_framework/` をそのブランチにコミットする。
失敗したときは `csharp/build-log.txt` がコミットされる。main への push では、ビルドが通るかだけ確かめる。

手元で中身だけ確かめるなら、`Lab.cs` と `IlDump.cs` は JS に依存しないので、普通のコンソールアプリから呼べる。
ビルド済みの `_framework/` は Node でも動く:

```js
import { dotnet } from './csharp/_framework/dotnet.js';
const rt = await dotnet.withConfig({ loadAllSatelliteResources: true }).create();
rt.setModuleImports('cslab', { output: (s) => process.stdout.write(s) });
await rt.runMain();
const lab = (await rt.getAssemblyExports('CsLab.dll')).CsLab.Interop;
console.log(lab.Compile('Console.WriteLine("hi");', false));
lab.Run('');
```

メモ:
- ブラウザ版 .NET では `Console.In` の読み出しが PlatformNotSupported になる。`Console.SetIn` だけ使う。
- コンパイラのメッセージを日本語にするため、`InvariantGlobalization` のまま `PredefinedCulturesOnly=false` にして `ja` を作り、Roslyn の ja リソースを同梱している。
- ユーザーのコードをコンパイルするときの参照アセンブリは、targeting pack から主なものを選んで `CsLab.dll` に埋め込んでいる（`Refs.props`）。

## 止める・出力の上限

- C/C++・Python・C# の実行は Web Worker の中。停止ボタンは Worker を terminate する（Python と C# は次の実行で読み込み直す）。
- 出力は Worker 側でまとめて送り、30 万文字を超えたら止める（1 行ずつ送ると画面が固まる）。
- Java（CheerpJ）はメインスレッドで動き、途中で止められない。

## ローカル確認

CheerpJ は jar を Range リクエストで読むので、Range に対応したサーバーで開く（Python の http.server は非対応なので Java だけ動かない）。
