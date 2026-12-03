# Java 道場

補完も AI もない環境で Java を手で書くための、リハビリ用の学習サイト。
ブラウザの中で本物の javac（CheerpJ 上の Java 21）がコンパイルし、隠しテストで自動判定する。サーバーは要らない。

## 画面

```
#/                コース選択（ノーマル / Web / DB / Web + DB。ノーマル以外は準備中）
#/normal          単元（Lv）と問題の一覧。クリア状況と AI断ちの自己ベストを表示
#/normal/n1-01    問題（問題文・エディタ・判定結果・標準出力・コンパイルエラー）
```

右上の「AI断ち」を ON にすると:

- エディタの補完が消える（括弧の自動補完は残す）
- 貼り付け・ドロップができなくなる（エディタも出力予測の回答欄も）
- タイマーが出て、クリアしたタイムを問題ごとの自己ベストとして残す（途中で ON/OFF すると計り直し）

設定・進み具合・書きかけのコードは localStorage（キー `java-dojo:v1`）に保存する。読み書きはすべて try/catch で囲んでいて、使えない環境ではメモリの中だけで動く。

## ファイル

```
index.html, style.css
js/app.js            画面とルーティング
js/judge-core.js     判定の純粋なロジック（隠しテストの生成・ルールの確認・出力予測の比較）。ブラウザと tools の両方で使う
js/java.js           CheerpJ の読み込みと、runner/dojo.jar の呼び出し
js/editor.js         CodeMirror 6 のエディタ（AI断ちの切り替え・エラー行の印）
js/store.js          localStorage
data/courses.json    コースの一覧
data/normal/course.json  ノーマルコースの単元（file がない単元は「準備中」）
data/normal/lv1.json, lv2.json  問題
runner/src/dojo/     判定用の Java（Runner: コンパイルと実行 / T: 小さいテストランナー / G: 時間切れの見張り）
runner/dojo.jar      ↑のビルド結果（runner/build.sh で作ってコミットする）
vendor/codemirror.js CodeMirror 6 を1ファイルにしたもの（tools/editor/build.sh で作ってコミットする）
tools/serve.mjs      ローカル確認用のサーバー（Range 対応）
tools/check-problems.mjs  問題データの検証（手元の JDK で模範解答と初期コードを判定）
tools/e2e.mjs        画面を通した動作確認（Playwright）
```

## 判定のしくみ

1. ユーザーのコード（`Solution.java` など）と、問題の `tests` から作った隠しテストの Main（`__DojoTest.java`）を、メモリの中で一緒にコンパイルする
2. 通ったら、ユーザーのコードの**ループ本体とメソッドの先頭に `dojo.G.t();` を差し込んで**コンパイルし直す（javac の構文木で位置を決める。改行は増やさないので行番号はずれない）
3. `__DojoTest.main` を実行する。テストは1件ずつ `dojo.T` が実行し、合格 / 不合格 / 期待値 / 実際の値を返す

CheerpJ の JVM はブラウザのメインスレッドで動き、別スレッドからは止められない。そのため無限ループは、
差し込んだ `G.t()` が締め切り（テスト1件 1 秒、全体 6 秒）を過ぎたら `Error` を投げて止める。止まるまでの間は画面も固まる。

使えないもの: `System.exit`（JVM ごと止まる）、`package` 宣言、標準入力。判定の前に案内を出す。

## 問題の追加

`data/normal/lvN.json` の `problems` に足す。新しい単元なら `data/normal/course.json` の単元に `"file"` を書く。
複数行の文字列（問題文・コード）は、文字列でも「行の配列」でも書ける。

| 項目 | 内容 |
| --- | --- |
| `id` | 一意な ID（例 `n3-01`）。URL と保存データのキー |
| `level` | Lv（ファイルの `level` と同じ） |
| `type` | `implement`（実装）/ `predict`（出力予測）/ `bugfix`（バグ修正）/ `refactor`（リファクタ） |
| `title` | タイトル |
| `statement` | 問題文。段落・`- ` の箇条書き・```` ``` ```` のコードブロック・`` `code` ``・`**強調**` が使える |
| `starter` | 初期コード（出力予測では読ませるコード。`main` を持つクラス） |
| `tests` | 隠しテスト（出力予測以外）。下を参照 |
| `answer` | 出力予測の正解（行末の空白と最後の改行は無視して比べる） |
| `rules` | 書き方の決まり（任意。リファクタで使う）。`{ "pattern": 正規表現, "max": n, "min": n, "message": 表示 }`。コメントと文字列の中は数えない |
| `hints` | ヒント（1つずつ開く） |
| `solution` | 模範解答（クリア後に表示。検証にも使う） |
| `explanation` | 解説（任意。クリア後に表示） |

テストは2種類:

```json
{ "name": "sum: 1,2,3", "expr": "Solution.sum(new int[]{1, 2, 3})", "expected": "6" }
{ "name": "printAll(5)", "run": "Solution.printAll(5);", "expected": ["1", "2", "Fizz", "4", "Buzz"] }
```

- `expr` … Java の式の値を `expected` と比べる。値の書き方は `dojo.T.show` の書式:
  数値・真偽値はそのまま（`6`, `1.5`, `true`）、文字列は `"abc"`、文字は `'a'`、配列とコレクションは `[1, 2]`、
  Map は `{"a"=1}`、例外は `throws IllegalArgumentException`、`null`。
  順番が決まらない `HashMap` などは、式の側で `new TreeMap<>(…)` に包む
- `run` … 文を実行し、その間の標準出力を `expected` と比べる（行末の空白と最後の改行は無視）
- 隠しテストでは `java.util.*`・`java.util.function.*`・`java.util.stream.*` が import 済み

足したら検証する（JDK 21 以降が必要）:

```sh
node toys/java-dojo/tools/check-problems.mjs
```

実装・バグ修正は「模範解答は通り、初期コードは通らない」、リファクタは「初期コードはテストを通るが決まりを破っている」、
出力予測は「実際の出力が answer と一致する」ことを確かめる。

## コースの追加（Web / DB など）

`data/courses.json` の `status` を `"open"` にし、`index` にコースの単元ファイル（`course.json` と同じ形）を書く。

## ローカル確認

CheerpJ は jar を Range リクエストで読むので、Range に対応したサーバーで開く（`python3 -m http.server` では Java が動かない）。

```sh
node toys/java-dojo/tools/serve.mjs          # http://localhost:8000/toys/java-dojo/
node toys/java-dojo/tools/e2e.mjs            # 別のターミナルで（Playwright が必要）
```

初回は CheerpJ と Java 21 のランタイムの読み込み、javac の準備で 20〜30 秒ほどかかる（2回目からはブラウザのキャッシュで速くなる）。

## 作り直し

```sh
toys/java-dojo/runner/build.sh         # dojo.jar（JDK 21 以降）
toys/java-dojo/tools/editor/build.sh   # vendor/codemirror.js（Node.js）
```

## 外部への通信とライセンス

- 外へ出る通信は CheerpJ（`cjrtnc.leaningtech.com`）だけ。ローダーは 5.0 に固定（`js/java.js`）
- CheerpJ は Leaning Technologies の製品。個人・非商用の利用は無料で、商用利用にはライセンスが要る（条件は https://cheerpj.com/docs/licensing で確認すること）
- CodeMirror（と構文解析の Lezer）は MIT ライセンス（`vendor/codemirror.js` の先頭に表記）
