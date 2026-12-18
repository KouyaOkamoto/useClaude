# ゲーム道場（C++ / C#）

C++ か C# で 2D ゲームを書いて、その場で動かすページ。コンパイルも実行もブラウザの中だけ。
learning-platform の「ゲーム開発道場」にする前の試作で、まずは自由制作とサンプルだけ。課題と採点はまだない。

書くのは 3 つの関数（C# では Game を継承したクラスのメソッド）:

| C++ | C# | いつ呼ばれるか |
| --- | --- | --- |
| `void setup()` | `public override void Setup()` | 最初に 1 回（なくてもよい） |
| `void update(float dt)` | `public override void Update(float dt)` | 毎フレーム。dt は前のフレームからの秒数 |
| `void draw()` | `public override void Draw()` | 毎フレーム update のあと（なくてもよい） |

使える関数は C++ が `cpp/game.h`、C# が `csharp/src/Api.cs`。名前の付け方以外はそろえてある（`rect_outline` ↔ `RectOutline` など）。
画面の下の「使える関数」の表は `api.js`。

## しくみ

```
                     ┌─ C++: cpp-compile-worker（clang = YoWASP、それ自体が Wasm）
ソース ─ コンパイル ─┤      main.cpp + game.cpp → game.wasm（-mexec-model=reactor: main なし、関数を何度も呼べる形）
                     └─ C#:  csharp-game-worker（.NET browser-wasm の上の Roslyn）→ UserGame.dll

毎フレーム（requestAnimationFrame）:
  メインスレッド ─ 入力（キー・マウス）→ ゲームの Worker ─ update(dt) と draw() を呼ぶ
                 ← 命令の列（四角・円・文字・音…）─┘
  メインスレッドが命令を canvas にかき、音を WebAudio で鳴らす
```

- ゲームは Web Worker の中で動く。1 フレームの返事が 3 秒来なければ（無限ループなど）Worker ごと捨てて止める。
- 返事が来る前に次のフレームの時刻になったら、そのフレームは飛ばす（重くても画面は固まらない）。
- C++ はゲームを動かすたびに新しい Worker を作る。C# はコンパイルと実行が同じ Worker（.NET を毎回読み込むと遅いので）で、止まったときだけ捨てて読み込み直す。
- C# の API は GameLab.dll 自身にある。Roslyn に渡す参照は、読み込まれている GameLab.dll から `TryGetRawMetadata` で取り出したメタデータ。
- printf / `Console.WriteLine` の出力は、フレームごとにまとめて「出力」に送る。
- 書きかけのコードは言語ごとに localStorage に保存する（`game-dojo:v1:cpp` / `game-dojo:v1:csharp`）。

### 命令の形

数値の列。C++（`game.cpp`）は float、C#（`Api.cs`）は double でためて、Worker が Float32Array にして送る。色は 0xRRGGBB の整数。

| 番号 | 命令 | 続く数値 |
| --- | --- | --- |
| 1 | clear | 色 |
| 2 | rect | x, y, w, h, 色 |
| 3 | rect_outline | x, y, w, h, 色, 線の太さ |
| 4 | circle | x, y, r, 色 |
| 5 | circle_outline | x, y, r, 色, 線の太さ |
| 6 | line | x1, y1, x2, y2, 色, 線の太さ |
| 7 | text | x, y, 色, 大きさ, 文字の位置, 文字の長さ |
| 8 | play_sound | 音の番号（Coin, Jump, Hit, Explode, Shoot, Select） |
| 9 | beep | 周波数, 秒数 |

文字そのものは別の場所（C++ は `texts`、C# は `Texts()`）にためておき、Worker が文字列の配列にして送る
（そのとき「文字の位置」を配列の番号に置きかえる）。1 フレームの命令は 65536 個（数値の数）まで。

## ファイル

```
index.html / style.css / main.js   画面（エディタ・言語とサンプルの切りかえ・出力）
host.js                            ゲームの実行（フレームの回し方・かく・入力・音・止める）
api.js                             「使える関数」の表
cdn.js                             外部から読むもの（clang と WASI。バージョン固定。toys/wasm-langs と同じ）
workers/                           Web Worker（C++ のコンパイル、C++ のゲーム、C# のコンパイルとゲーム）
cpp/game.h, cpp/game.cpp           C++ のゲーム API（ユーザーのコードと一緒にコンパイルする）
csharp/src/                        C# 環境のソース（ゲーム API の Api.cs、Roslyn の呼び出しの Lab.cs）
csharp/_framework/                 C# 環境のビルド結果（GitHub Actions がコミットする。手で触らない）
samples/                           サンプル（<id>.cpp と <id>.cs。一覧は samples/index.js）
vendor/codemirror.js               CodeMirror 6 を1ファイルにしたもの（tools/editor/build.sh で作ってコミットする）
```

## サンプル

C++ 版と C# 版は同じ動き。ゲームの書き方に加えて、それぞれの言語らしい書き方が見えるようにしてある
（C++ は `std::vector` と `erase` + `remove_if` / `std::erase_if`、C# は `List<T>` と `RemoveAll`、`record class` など）。

| id | 内容 |
| --- | --- |
| coin | はじめの一歩（矢印キーで動かす・当たり判定・スコア） |
| breakout | ブロック崩し（跳ね返り・2 次元配列・状態） |
| shooter | シューティング（弾と敵のリスト・まとめて消す・爆発） |
| target | 的あて（マウス / タッチ・制限時間） |

## C# 環境のビルド（GitHub Actions）

`csharp/src/` を変えて main 以外のブランチに push すると、`.github/workflows/game-dojo-csharp.yml` が
`dotnet publish`（.NET 10、browser-wasm）をして `csharp/_framework/` をそのブランチにコミットする。
失敗したときは `csharp/build-log.txt` がコミットされる。main への push では、ビルドが通るかだけ確かめる。

手元に .NET 10 SDK があれば、同じものを作れる（ワークロードの追加は要らない）:

```sh
cd toys/game-dojo/csharp/src
dotnet publish -c Release -o /tmp/gamelab
# /tmp/gamelab/wwwroot/_framework/ が csharp/_framework/ になるもの
```

ビルド済みの `_framework/` は Node でも動く（サンプルを Node でまとめて試すときに使う）:

```js
import { dotnet } from './csharp/_framework/dotnet.js';
const rt = await dotnet.withConfig({ loadAllSatelliteResources: true }).create();
await rt.runMain();
const lab = (await rt.getAssemblyExports('GameLab.dll')).GameDojo.Interop;
console.log(lab.Compile('class G : Game { public override void Update(float dt) { } }'));
console.log(lab.Start(1), lab.Step(1 / 60, 0, 0, 0, 0, 0));
```

メモ:
- PDB（行番号の情報）は出さない。ブラウザ版 .NET では PDB を書く処理がスレッド待ちで止まるため。例外のスタックトレースはメソッド名まで。
- Worker では、.NET の読み込みが終わるまで `onmessage` を置かない（先に置くと .NET が起動の途中で止まる）。

## ローカル確認

```sh
python3 -m http.server 8000
# http://localhost:8000/toys/game-dojo/ を開く
```

C++ のコンパイラ（約 100MB）は CDN（jsDelivr、だめなら unpkg）から読む。
