# Java 道場

補完も AI もない環境で Java を手で書くための、リハビリ用の学習サイト。
ブラウザの中で本物の javac（CheerpJ 上の Java 21）がコンパイルし、隠しテストで自動判定する。サーバーは要らない。

## 画面

```
#/                コース選択（ノーマル / Web / DB / Web + DB。Web + DB は準備中）
#/normal          単元（Lv1〜8）と問題の一覧。単元ごとの進み具合（クリア数 / 問題数）、クリア状況、AI断ちの自己ベストを表示
#/normal/n1-01    問題（問題文・エディタ・判定結果・標準出力・コンパイルエラー）
#/web             Web コースの単元（W1〜W8）と問題の一覧
#/web/w4-01       Web の問題（上に加えて、学習用ライブラリの表示と HTTP クライアントパネル）
#/db              DB コースの単元（D1〜D8）と問題の一覧
#/db/d3-01        DB の問題（上に加えて、SQL コンソール）
```

右上の「AI断ち」を ON にすると:

- エディタの補完が消える（括弧の自動補完は残す）
- 貼り付け・ドロップができなくなる（エディタも出力予測の回答欄も）
- タイマーが出て、クリアしたタイムを問題ごとの自己ベストとして残す（途中で ON/OFF すると計り直し）

問題の画面では:

- ヒントは段階的に開く。1段目は「方針」、2段目は「使う API」、3段目以降は「もう一歩」
- 解説（要点）と模範解答は、クリアした後に表示する

Web コースの問題の画面では、さらに:

- 左に「学習用ライブラリ」（一緒にコンパイルされるクラスのソース）を開いて読める
- 結果欄の「HTTP」タブ（HTTP クライアントパネル）で、メソッド・パス・ヘッダー・本文を入れて自分のコードにリクエストを送り、
  生のレスポンス（`HTTP/1.1 201 Created`・ヘッダー・本文）を見られる。判定とは別で、何度でも送れる。
  送るたびに新しいアプリへ「これまでに送ったリクエスト」を順に流し直してから送るので、メモリ上のデータが積み重なる
  （「状態をリセット」で空にする）。AI断ちでは、ここも貼り付けできない

DB コースの問題の画面では、さらに:

- 結果欄の「SQL コンソール」タブで、今の DB に SQL を流して結果を表で見られる（`;` で区切った複数の文も可）。
  左にはテーブルの一覧（列の型・NOT NULL・既定値・制約・索引・行数）と「中身を見る」。「DB を初期化」で問題の初期データに戻す
- 判定のあと DB は問題の初期データに戻る。「main を実行」は今の DB の上で動くので、実行後の DB をコンソールで確かめられる
- 予測の問題（SQL結果予測・出力予測など）では、クリアするか解答を見るまでコンソールは使えない（答えを確かめられてしまうため）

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
data/normal/lv1.json … lv8.json  問題（Lv1 基本文法 / Lv2 コレクション / Lv3 Stream とラムダ / Lv4 OOP と設計 /
                     Lv5 モダン Java / Lv6 例外とジェネリクス / Lv7 並行処理 / Lv8 アルゴリズム）
data/web/course.json Web コースの単元（levelPrefix "W"、lib で学習用ライブラリを指定）
data/web/w1.json … w8.json  問題（W1 HTTP を素手で / W2 ルーティング / W3 JSON / W4 REST API 設計 / W5 レイヤードと DI /
                     W6 Spring を自作 / W7 フィルタと認証 / W8 Web セキュリティ）
data/web/lib/        学習用ライブラリ（下の「Web コース」）と、判定用の隠しファイル __Web.java
data/db/course.json  DB コースの単元（levelPrefix "D"、autoImports ["java.sql"]）
data/db/d1.json … d8.json  問題（D1 SQL 基礎 / D2 結合と副問い合わせ / D3 JDBC 基礎 / D4 トランザクション /
                     D5 SQL インジェクション / D6 DAO とマッピング / D7 PostgreSQL らしさ / D8 パフォーマンスと自作）
js/pg.js             PGlite との橋渡し（PgBridge: 初期化・リセット・問い合わせ・テーブルの一覧）と、結果の表の正規化・比較。ブラウザと tools の両方で使う
js/db.js             ブラウザの DB（PGlite を必要になったときに読み込む）
vendor/pglite/       PGlite 0.6.1（WebAssembly 版の PostgreSQL。npm の @electric-sql/pglite の dist から必要なファイルだけ）
runner/src/dojo/pg/  自作の JDBC ドライバ（jdbc:pglite:）。Base*.java は runner/GenStubs.java で作った「未対応」の土台
runner/src/dojo/Db.java  判定用: DB のリセット、状態の表、問い合わせの回数、閉じ忘れの数
tools/pg-server.mjs  手元の JDK で検証するときの DB（PGlite を HTTP で使えるようにする。check-problems.mjs が自動で起動する）
runner/src/dojo/     判定用の Java（Runner: コンパイルと実行 / T: 小さいテストランナー / G: 時間切れの見張り /
                     Gen: 大きな入力の生成 / Inspect: リフレクションでの構造の検査）
runner/dojo.jar      ↑のビルド結果（runner/build.sh で作ってコミットする）
vendor/codemirror.js CodeMirror 6 を1ファイルにしたもの（tools/editor/build.sh で作ってコミットする）
tools/serve.mjs      ローカル確認用のサーバー（Range 対応）
tools/verify.js      問題データの検証ロジック（JDK 版とブラウザ版で共通）
tools/problems.js    問題データの読み込みと、形の検査
tools/check-problems.mjs  問題データの検証（手元の JDK）。引数で id の先頭を指定できる（例: d3）
tools/check.html, check-browser.mjs  問題データの検証（ブラウザの CheerpJ。時間切れの確認はこちらが本番）
tools/e2e.mjs        画面を通した動作確認（Playwright）
```

## 判定のしくみ

1. ユーザーのコード（`Solution.java` など）と、問題の `tests` から作った隠しテストの Main（`__DojoTest.java`）を、メモリの中で一緒にコンパイルする
2. 通ったら、ユーザーのコードの**ループ本体とメソッドの先頭に `dojo.G.t();` を差し込んで**コンパイルし直す（javac の構文木で位置を決める。改行は増やさないので行番号はずれない）
3. `__DojoTest.main` を実行する。テストは1件ずつ `dojo.T` が実行し、合格 / 不合格 / 期待値 / 実際の値を返す

CheerpJ の JVM はブラウザのメインスレッドで動き、別スレッドからは止められない。そのため無限ループは、
差し込んだ `G.t()` が締め切り（テスト1件は既定 1 秒、問題の `timeLimitMs` で変えられる。全体はその 3 倍か 6 秒の長いほう）を
過ぎたら `Error` を投げて止める。止まるまでの間は画面も固まる。

テスト1件ずつ別のスレッド（スタック 64MB）で動かし、`join` に時間制限を付けている。デッドロックや終わらない待ちは
「(止まらない)」として打ち切り、そのスレッドはデーモンのまま置き去りにする（ページは固まらない）。

使えないもの: `System.exit`（JVM ごと止まる）、`package` 宣言、標準入力、スレッドプール（下記）。判定の前に案内を出す。

### javac の作業場の使い回し

javac は1回のコンパイルごとに作業場（Context）を作るが、CheerpJ では作業場を作り直すたびに、ちょうど 67 回目から
作業場の準備（`Names` / `Symtab` のコンストラクタ）が例外になり、以後はページを読み直すまですべてのコンパイルが
javac の内部エラーになった（判定1回で2〜3回コンパイルするので、同じページで 20〜30 回判定すると壊れる）。
そこで JShell と同じ `JavacTaskPool` で作業場を使い回し、コンパイルのたびに文字列から作ったクラスの記号を
`Symtab` から消している（`Runner.forgetSourceClasses`）。ファイルマネージャーも作業場が覚えているので、ずっと同じものを使う。
このため `dojo.Runner` は javac の内部 API を使う。ふつうの JVM で動かすときは
`--add-exports jdk.compiler/com.sun.tools.javac.{api,code,util}=ALL-UNNAMED` が要る（`check-problems.mjs` は付けている）。

### CheerpJ のスレッド（Lv7 の問題はこれに合わせている）

調べた結果（CheerpJ 5.0 / Java 21）:

- `availableProcessors()` は 1。スレッドは**協調型**で、横取り（プリエンプション）がない。計算し続けるスレッドがあると、
  終わるか `G.t()` の例外で止まるまで、ほかのスレッドは動かない
- そのため、ただの `count++` を複数スレッドから回しても**更新は失われない**（100 万回で毎回ちょうど 100 万）。
  読む → `Thread.sleep(1)` → 書く、のように**待ちをはさむと、毎回同じように競合が再現する**（4 × 5 回で 5 になる、など）。
  `Thread.yield()` では切り替わらない
- スレッドが動き出す順番は HotSpot と違う（後から start したものが先に動くことが多い）が、毎回同じ。
  問題は、どの順番で動いても答えが同じになるように作る
- `newFixedThreadPool` / `newCachedThreadPool` / `newSingleThreadExecutor` / 自作の `ThreadPoolExecutor` /
  `newWorkStealingPool` は、`shutdown`（try-with-resources の `close` も）で**ページごと固まる**（仕事が空でも、別スレッドから呼んでも）。
  `submit` と `get` は動く。原因は突き止められなかった。そのため `forbidden()` で使えなくして、代わりを案内する
- 動くもの: `Executors.newVirtualThreadPerTaskExecutor()`（submit / get / invokeAll / close まで）、`CompletableFuture`
  （supplyAsync / thenCombine / exceptionally / allOf）、`synchronized`、`AtomicInteger`、`ConcurrentHashMap`、
  `ReentrantLock` / `Condition`、`BlockingQueue`、`CountDownLatch`、パラレルストリーム、sleep / wait / take 中の `interrupt`
- デッドロックしても、`join(時間)` は時間どおりに戻る
- 再帰は深さ 1 万までは大丈夫。5 万ほどで `StackOverflowError` ではなく、メッセージのない `ArithmeticException` になる
  （`Runner.looksLikeStackOverflow` で「再帰が深すぎる」と表示する）
- `Class#isRecord()` / `isSealed()` は常に `false` を返す。record かどうかは `Record.class.isAssignableFrom(...)` で調べる
- 速さはふつうの JVM の 5〜10 倍遅い（1000 万回の単純なループが約 0.15 秒、20 万個の `Arrays.sort` が約 0.09 秒）。
  Lv8 の大きな入力のテストは、良い解なら CheerpJ でも 0.5 秒以内、悪い解は確実に時間切れになるように大きさを決めた

## 問題の追加

`data/normal/lvN.json` の `problems` に足す。新しい単元なら `data/normal/course.json` の単元に `"file"` を書く。
複数行の文字列（問題文・コード）は、文字列でも「行の配列」でも書ける。

| 項目 | 内容 |
| --- | --- |
| `id` | 一意な ID（例 `n3-01`）。URL と保存データのキー |
| `level` | Lv（ファイルの `level` と同じ） |
| `type` | `implement`（実装）/ `predict`（出力予測）/ `bugfix`（バグ修正）/ `refactor`（リファクタ）/ `compile`（コンパイル可否予測）/ `httpPredict`（HTTP 予測。Web コース） |
| `lib` | 一緒にコンパイルする学習用ライブラリのモジュール（Web コース。下を参照） |
| `app` | HTTP のテストとパネルで使う、`Handler` を返す Java の式（Web コース） |
| `samples` | HTTP クライアントパネルの例のリクエスト（任意） |
| `title` | タイトル |
| `statement` | 問題文。段落・`- ` の箇条書き・```` ``` ```` のコードブロック・`| 表 |`・`` `code` ``・`**強調**` が使える |
| `starter` | 初期コード（出力予測では読ませるコード。`main` を持つクラス） |
| `questions` | コンパイル可否予測の各コード。`{ "code", "compiles": true/false, "reason": 理由の番号, "errorIncludes": [javac のメッセージに含まれる語…], "note": 答え合わせ後に出す説明 }` |
| `reasons` | コンパイル可否予測の「通らない理由」の選択肢 |
| `tests` | 隠しテスト（出力予測・コンパイル可否以外）。下を参照 |
| `answer` | 出力予測の正解（行末の空白と最後の改行は無視して比べる） |
| `rules` | 書き方の決まり（任意。リファクタで使う）。`{ "pattern": 正規表現, "max": n, "min": n, "message": 表示 }`。コメントと文字列の中は数えない |
| `timeLimitMs` | テスト1件の制限時間（任意。既定 1000）。大きな入力で計算量を問う問題で延ばす |
| `hints` | ヒント（2段以上。1段目は方針だけ、2段目は使う API の名前、3段目以降は自由） |
| `solution` | 模範解答（クリア後に表示。検証にも使う） |
| `explanation` | 解説（必須。要点を数行の箇条書きで。クリア後に表示） |
| `wrong` | 誤答例（任意。検証専用で画面には出ない）。`{ "note", "code", "expect": "timeout" / "compile-error" }`。必ず不合格になることを確かめる。`expect` があれば落ち方も確かめる |

テストは3種類（Web コースには HTTP のテストもある。下の「Web コース」）:

```json
{ "name": "sum: 1,2,3", "expr": "Solution.sum(new int[]{1, 2, 3})", "expected": "6" }
{ "name": "大きな入力", "body": "int[] a = dojo.Gen.ints(100_000, 1, 1000); return Solution.sum(a) > 0;", "expected": "true" }
{ "name": "printAll(5)", "run": "Solution.printAll(5);", "expected": ["1", "2", "Fizz", "4", "Buzz"] }
```

- `expr` … Java の式の値を `expected` と比べる。値の書き方は `dojo.T.show` の書式:
  数値・真偽値はそのまま（`6`, `1.5`, `true`）、文字列は `"abc"`、文字は `'a'`、配列とコレクションは `[1, 2]`、
  Map は `{"a"=1}`、例外は `throws IllegalArgumentException`、`null`。
  順番が決まらない `HashMap` などは、式の側で `new TreeMap<>(…)` に包む
- `body` … 文を並べて `return` した値を `expected` と比べる（変数を使う準備が要るとき。検査例外も投げてよい）
- `run` … 文を実行し、その間の標準出力を `expected` と比べる（行末の空白と最後の改行は無視）
- 隠しテストも、下の「自動 import」と同じパッケージを import 済み
- 補助: `dojo.Gen.ints(n, seed, bound)` / `sorted(n, seed, maxGap)` / `list(...)` / `string(n, seed, alphabet)` で、種が同じなら毎回同じ大きな入力を作れる。
  `dojo.Inspect.immutable(C.class)`（`"ok"` か問題点の一覧）/ `equalsHashCode(C.class)`（`"both"` / `"equals only"` / …）で構造を検査できる

### 自動 import

ユーザーのコード（判定・実行・HTTP パネル・コンパイル可否予測のコード）をコンパイルするときは、よく使うパッケージの import を
1行目の前に付ける（`js/judge-core.js` の `AUTO_IMPORT_PACKAGES`）。エディタには出さないので、`Objects` や `List`・`Collectors`・
`LocalDate`・`BigDecimal`・`Method` などは import を書かなくても使える（書いてもよい）。

```
java.util  java.util.function  java.util.stream  java.util.concurrent  java.util.concurrent.atomic  java.util.concurrent.locks
java.util.regex  java.time  java.time.format  java.time.temporal  java.math  java.io  java.nio.file  java.nio.charset
java.lang.reflect  java.lang.annotation
```

- 改行せずに1行目の前に付けるので、エラーの行番号は変わらない。1行目のエラーの文字位置は画面で付けた分を引いて見せる
- どれも `パッケージ.*` の形なので、自分で同じ名前のクラスを作ったり、別のクラスを `import` したりすれば、そちらが優先される
- 公開クラスの名前がぶつかるパッケージ（`java.awt` と `java.util` の `List`、`java.net` と `java.lang.reflect` の `Proxy`、`java.sql` の `Date` など）は入れていない
- 問題文の決まり（`rules`）は、エディタのコード（自動 import なし）で調べる

### コンパイル可否予測（`compile`）

コードを読んで「コンパイルが通るか」、通らないなら「理由」を選ぶ形式。1問に複数のコードを並べ、全部合っていればクリア。
出力予測の拡張ではなく別の形式にしたのは、答えの形（自由記述ではなく選択）、検証のしかた（実行ではなく javac の結果と
エラー文で確かめる）、1問に複数のコードを持つ点がどれも違うため。理由まで選ばせるのは、「なんとなく怪しい」ではなく
どの規則に反しているかを言えるようにするため。ジェネリクス（不変性・PECS・境界）、sealed（permits と修飾子・網羅性）、
検査例外（catch か throws・投げ得ない例外の catch）のように、**コンパイラが守ってくれる規則**の単元で使う。

足したら検証する:

```sh
node toys/java-dojo/tools/check-problems.mjs [n3 …]     # 手元の JDK 21（速い。id の先頭で絞れる。VERBOSE=1 で詳しく）
node toys/java-dojo/tools/serve.mjs &                      # ブラウザ版はサーバーが要る
node toys/java-dojo/tools/check-browser.mjs [n7,n8]       # ブラウザの CheerpJ（Playwright が必要）
```

どちらも同じ `tools/verify.js` で、次を確かめる:

- 共通: 必須項目、ヒント2段以上、解説あり
- 実装・バグ修正: 模範解答はテストと決まりをすべて通り、初期コードと誤答例（`wrong`）は通らない
- リファクタ: 模範解答は通る。初期コードはテストを通るが決まりを破っている。誤答例は通らない
- 出力予測: 実際の出力が `answer` と一致し、余分な行があると不正解になる
- コンパイル可否: 各コードのコンパイル結果が `compiles` と一致し、通らないものはエラー文に `errorIncludes` のどれかを含む
  （javac のメッセージは日本語。ブラウザでも JDK でも同じ文になる）

計算量の問題の時間切れは、CheerpJ のほうが数倍遅いので、`check-browser.mjs` で確かめるのが確実。

## Web コース

コンセプトは「Spring Boot がやっていることを素手で作る」。フレームワークは使わず、HTTP の読み書き・ルーティング・JSON・DI・
アノテーションでのルーティングを自分で作る。保存先はメモリ上の `Map`（DB は「Web + DB」コースで扱う）。
本物のソケットや HTTP サーバーは使わない。テストは「リクエストのオブジェクト」をハンドラーに渡し、返ってきたレスポンスを確かめる。

### 学習用ライブラリ（`data/web/lib/`）

問題の `"lib": ["http", "json", …]` で選んだモジュールのファイルを、ユーザーのコードと一緒にコンパイルする（default パッケージ）。
モジュールとファイルの対応は `lib/index.json`。W1・W2・W3 のように「ライブラリの一部を自分で作る」単元では、そのモジュールを外す
（ユーザーが書くクラスの名前もライブラリと重ならないようにする: `SimpleRouter`・`JsonWriter` など）。

```
http    HttpRequest   リクエスト。method() / target() / path()（クエリを除く。デコードしない）/ query(name)（デコード済み、同じ名前は最初の値）/
                      header(name)（大文字小文字を区別しない）/ body() / cookie(name) / pathParam・setPathParam / attribute・setAttribute
                      new HttpRequest(method, target, headers, body)、HttpRequest.of(method, target[, body])
        HttpResponse  レスポンス。status() / header(name) / headers()（入れた順、変更不可）/ body()。
                      HttpResponse.status(n) / ok(text) / text(n, s) / json(n, s) / html(n, s) と、つなげて書ける header(name, value)（同じ名前は置き換え）・body(s)。
                      理由フレーズの表は持たない（W1 で自分で書く）
        Handler       HttpResponse handle(HttpRequest) throws Exception（関数型インターフェース。アプリもルーターもフィルターの先もこれ）
router  Router        Handler の実装。get/post/put/patch/delete(パターン, Handler)。{name} のパスパラメータ、固定の区切りが多いルートを優先、
                      パスがなければ 404、メソッドが違えば 405 と Allow（アルファベット順）
json    Json          object(k, v, …)（書いた順の Map）/ stringify(値) / quote(s) / parse(text)（Map・List・String・Long・Double・Boolean・null）/ parseObject(text)
filter  Filter        HttpResponse filter(HttpRequest, Handler next) throws Exception（next を呼ばなければ打ち切り）
mvc     @GetMapping @PostMapping @PutMapping @DeleteMapping（メソッド、value = パス）/ @PathVariable（引数、value = 名前）/ @RequestBody（引数）/
        @Component（クラス）/ @ExceptionHandler（メソッド、value = 例外クラス）。すべて @Retention(RUNTIME)。読む側（ルーター・DI コンテナ）は W6 で自作する
```

`__Web.java`（判定と HTTP クライアントパネル用。画面には出さない）は、HTTP を使う問題に自動で付く。

- `__Web.check(app, 準備のリクエスト, リクエスト, 見るヘッダー, 本文の比べ方, 含む, 含まない)` … 準備のリクエストを順に送ってから
  リクエストを送り、レスポンスを下の「要約」にする。ハンドラーの例外は `HTTP (例外 IllegalStateException: …)` になる
- `__Web.raw(app, リクエストの列)` … パネル用。順に送り、最後のレスポンスを `HTTP/1.1 201 Created`・ヘッダー・空行・本文の形にする。
  ハンドラーが例外を投げたら 500 とスタックトレースの先頭を見せる
- `__Web.canonical(json)` … JSON の正規形（キーを並べ替え、空白なし、数は `BigDecimal.stripTrailingZeros`）。JS 側の `canonicalJson` と同じ結果になる

### HTTP のテスト

問題に `"app": "App.create()"`（`Handler` を返す Java の式）を書き、テストに `request` を書く。テストごとに `app` の式を評価し直すので、
毎回まっさらなアプリになる（テストに `"app"` を書けば、そのテストだけ別の式にできる。時計を変えるときなど）。

```json
{ "name": "作ると 201 と Location",
  "before": [{ "method": "POST", "path": "/todos", "body": "{\"title\":\"a\"}" }],
  "request": { "method": "POST", "path": "/todos", "headers": { "Content-Type": "application/json" }, "body": "{\"title\":\"b\"}" },
  "expect": { "status": 201, "headers": { "Location": "/todos/2", "Allow": null }, "json": { "id": 2, "title": "b", "done": false } } }
```

- `before` … 先に送るリクエスト（状態を作る）。`request` が確かめるリクエスト
- `expect.status` … ステータスコード
- `expect.headers` … 確かめるヘッダーだけを書く（名前の大文字小文字は問わない）。`null` は「付いていないこと」
- `expect.json` … 本文を JSON の **構造** で比べる（キーの順番・空白・`1.0` と `1` の違いは問わない）。`expect.body` … 文字列そのままで比べる（`""` は本文なし）。どちらもなければ本文は見ない
- `expect.contains` / `notContains` … 本文に含む・含まない文字列（XSS の確認など）

判定では、期待と実際の両方を同じ書式の要約にして比べ、結果の表にもそれを出す:

```
HTTP 201
Location: /todos/2
Allow: (なし)
{"done":false,"id":2,"title":"b"}
```

`expr` / `body` / `run` のテストと混ぜてよい（Service を HTTP なしで呼ぶテスト、リフレクションで構造を確かめるテストなど）。
`samples` に書いたリクエスト（なければテストのリクエスト）は、HTTP クライアントパネルの「例」になる。

### HTTP 予測（`httpPredict`）

リクエストとコードを読み、レスポンスのステータス・主なヘッダー・本文を当てる形式。

```json
{ "type": "httpPredict", "app": "App.create()", "lib": ["http", "router", "json"], "starter": "読ませるコード",
  "questions": [{ "before": [リクエスト…], "request": {…}, "answer": { "status": 200, "headers": { "Location": null }, "json": {…} }, "note": "答え合わせ後の説明" }] }
```

答えの欄は問ごとに、ステータス・`answer.headers` に書いたヘッダー（空欄は「付かない」）・本文（`json` か `body` があるときだけ）。
本文は `json` なら JSON として構造で、`body` なら前後の空白を除いて比べる。

出力予測（`predict`）を広げずに別の形式にしたのは、(1) 答えが「標準出力の行」ではなく、ステータス・ヘッダー・本文という形のあるものなので、
欄を分けて「どこが違うか」を示したい、(2) 本文の JSON はキーの順番や空白を問わずに構造で比べたい、(3) 1問に複数のリクエストと
「準備のリクエスト」（状態）を持たせたい、(4) 検証は標準出力ではなく、各問の答えを期待値にした HTTP のテストを実際のコードに流して確かめられる
（HTTP のテストと同じ仕組みを使える）、から。

検証（`tools/verify.js`）では、HTTP予測は「答えを期待値にしたテストをコードがすべて通る」「模範の答えで正解になる」
「ステータスや本文を変えると不正解になる」を確かめる。`app` のある問題は、模範解答に HTTP クライアントパネルから送れることも確かめる。

## DB コース

コンセプトは「Java + PostgreSQL を素手で」。SQL と JDBC を手で書き、最後に JdbcTemplate 相当を自作する。
DB はブラウザの中で動く PostgreSQL（[PGlite](https://pglite.dev/)、WebAssembly 版。データはメモリの中だけ）で、
Java からは **自作の JDBC ドライバ** でつなぐ（URL は `jdbc:pglite:mem`）。

```
Java（CheerpJ）  DriverManager.getConnection("jdbc:pglite:mem")
  └ dojo.pg.PgDriver / PgConnection / PgStatement（PreparedStatement も） / PgResultSet
      └ dojo.pg.Native.call0(String)   ← CheerpJ のネイティブメソッド（JavaScript で書く）
          └ js/java.js の natives → js/db.js → PgBridge.handle（js/pg.js）→ PGlite（非同期）
```

### 非同期の PGlite を Java から同期で呼ぶ

PGlite の API はすべて Promise を返す。CheerpJ のネイティブメソッドは `async` 関数で書くことができ、
Java 側からは **戻り値が出るまで待つふつうの（同期の）メソッド呼び出し** に見える（待つ間、CheerpJ は JVM のスレッドを止めて
ブラウザのイベントループに制御を返す）。メインスレッドでも、`new Thread` で作ったスレッドでも動くことを確かめた。
1回の呼び出しは 2ms ほど（100 回で約 0.2 秒）。そのため H2 などの Java 製 DB に替える必要はなかった。

やりとりは JSON の文字列1本（`{"op":"query","sql":…,"params":[…]}` → `{"results":[{columns, rows, command, count}]}`）。
値はすべて PostgreSQL のテキスト形式で受け渡し（PGlite の型の変換は全部切って、文字列のまま受け取る）、Java 側で型に直す。

### 自作 JDBC ドライバの対応範囲

| | 対応 |
|---|---|
| 接続 | `DriverManager.getConnection("jdbc:pglite:mem")`（ServiceLoader でも登録）。`close` / `isValid` / `getMetaData`（一部） |
| 文 | `Statement`（単純問い合わせ。`;` で区切った複数の文も実行できる = SQL インジェクションを体験できる）、`PreparedStatement`（拡張問い合わせ。`?` → `$1`。引用符・コメント・ドル引用の中の `?` は数えない。`??` は演算子の `?`） |
| 実行 | `executeQuery` / `executeUpdate` / `execute` / `getMoreResults` / `addBatch` / `executeBatch` / `setMaxRows`、`RETURN_GENERATED_KEYS` と列名指定の `getGeneratedKeys`（中で `RETURNING` を足す） |
| 値を入れる | `setInt` / `setLong` / `setShort` / `setByte` / `setDouble` / `setFloat` / `setBigDecimal` / `setString` / `setBoolean` / `setDate` / `setTime` / `setTimestamp` / `setNull` / `setObject`（数・文字列・`BigDecimal`・`LocalDate` / `LocalDateTime` / `OffsetDateTime` / `Instant`・`UUID`・enum・null） |
| 結果 | 前にだけ進む `ResultSet`。列番号・列名（大文字小文字を問わない）で `getInt` / `getLong` / `getBigDecimal` / `getString` / `getBoolean` / `getDate` / `getTimestamp` / `getObject`（型に合わせたクラス）/ `getObject(列, Class)`（java.time の型を含む）/ `wasNull`、`ResultSetMetaData` |
| 型 | int2 / int4 / int8 / numeric / float4 / float8 / text / varchar / char / boolean / date / time / timestamp / timestamptz / uuid / json / jsonb（文字列）/ NULL |
| トランザクション | `setAutoCommit(false)`（最初の SQL の前に `BEGIN` を送る）、`commit` / `rollback`、セーブポイント、`setTransactionIsolation`（`BEGIN ISOLATION LEVEL …`）、`setReadOnly`。`close` で確定していない変更はロールバック |
| エラー | PostgreSQL のエラーを、pgjdbc と同じ形のメッセージ（`ERROR: …` / `Detail:` / `Hint:` / `Position:`）と SQLState の `SQLException` にする |

制限:

- DB のセッションは1本だけ。接続は何本でも開けるが、ある接続がトランザクションの途中のときに別の接続で SQL を送るとエラー
  （本物の DB のような同時実行・ロック・分離レベルの違いは体験できない）
- パラメータは型を付けずに文字列で送り、PostgreSQL に型を推測させる（ほとんどの場面で困らないが、`SELECT ?` の結果は text になる）
- `ResultSet` は `TYPE_FORWARD_ONLY` / `CONCUR_READ_ONLY` だけ。更新可能な結果・スクロールはなし
- 未対応（`SQLFeatureNotSupportedException`）: `prepareCall`（ストアド呼び出し）、`setBytes` / `getBytes` と BLOB / CLOB、配列（`createArrayOf` / `getArray`）、`getParentLogger` など。
  未対応のメソッドは「…はこの学習用ドライバ（jdbc:pglite）では使えません」と分かるメッセージで失敗する
- `setQueryTimeout` / `setFetchSize` は受け付けるが何もしない。json / jsonb は文字列で返す

### 判定

- 判定のたびに DB を作り直し、問題の `setup`（SQL）を流してから、テストごとにまたリセットする（約 6ms。2 万行の問題でも 0.1 秒ほど）
- Java の問題は、テストの戻り値に加えて、テストの後の **DB の状態** も比べられる（テストの `db`。下記）。状態を調べる前に、確定していない変更はロールバックする
  （commit 忘れは「変わっていない」として見つかる）
- `dojo.Db.queries()`（このテストで送った問い合わせの数。N+1 の検出）、`dojo.Db.openResources()`（閉じていない Connection / Statement / ResultSet の数）もテストで使える
- `java.sql` は自動 import（コースの `autoImports`）

### 問題の形式

`setup` は問題の初期データ（SQL）。`consoleTable` はコンソールで最初に開くテーブル。

- **`sql`（SQL）**: SQL を書く。テストごとに `setup` に足す SQL（`setup`）と、実行後に流して比べる SQL（`check`。なければ書いた SQL の最後の結果）、
  期待する表（`columns` / `rows`。値は JSON の数・文字列・true/false・null・オブジェクト）。`"ordered": true` のときだけ行の順番も比べる
  （そのときは模範解答に `ORDER BY` が要る）。そうでなければ行を並べ替えてから比べる。列名は大文字小文字を問わず、数は `12.50` と `12.5` を同じとみなす
- **`sqlPredict`（SQL結果予測）**: SQL（問ごとの `sql`、なければ問題の `sql`）とテーブルの中身を読み、結果の「行数」（`"kind": "rows"`）や
  ある行（`row` 番目、または `where` で指定）のある列の値を当てる。答えは数（`3` と `3.00` は同じ）・文字列・`NULL`・true / false で入れる
- Java の問題（`implement` / `bugfix` / `refactor` / `predict` / `compile`）のテストには `setup`（そのテストだけ足すデータ）と
  `db: [{sql, columns, rows}]`（テストの後の状態）を書ける

SQL結果予測を設けた理由: SQL は「書けば動く」が「結果を正しく読めている」とは限らない。NULL と集約、LEFT JOIN の行の増え方、
トランザクションとセーブポイント、ウィンドウ関数の順位、索引が使われるかなど、**頭の中で実行する力** を問うために、
出力予測と同じく「書かずに当てる」形にした。答えは数か値1つにして、表全体を書かせない（入力の手間ではなく理解を問う）。
正解するまで SQL コンソールは使えない。

検証（`tools/verify.js`）では、`sql` は「模範解答が期待の表と一致する」「誤答例が不一致になる」「`ordered` なら `ORDER BY` がある」、
`sqlPredict` は「答えが実際に流した結果と一致する」「答えを変えると不正解になる」、Java の `db` は「2行以上の状態を調べる SQL に `ORDER BY` がある」を確かめる。
問題データは、期待値を模範解答を流して作っている（手で書いた表を信じない）。

## コースの追加

`data/courses.json` の `status` を `"open"` にし、`index` にコースの単元ファイル（`course.json` と同じ形）を書く。
単元ファイルには `levelPrefix`（単元の呼び名。既定 `Lv`）と `lib`（学習用ライブラリの `index.json` へのパス）も書ける。

## ローカル確認

CheerpJ は jar を Range リクエストで読むので、Range に対応したサーバーで開く（`python3 -m http.server` では Java が動かない）。

```sh
node toys/java-dojo/tools/serve.mjs          # http://localhost:8000/toys/java-dojo/
node toys/java-dojo/tools/e2e.mjs            # 別のターミナルで（Playwright が必要）
```

初回は CheerpJ と Java 21 のランタイムの読み込み、javac の準備で 20〜30 秒ほどかかる（2回目からはブラウザのキャッシュで速くなる）。

## 作り直し

```sh
toys/java-dojo/runner/build.sh         # dojo.jar（JDK 21。javac の内部 API を使うので、ほかの版だと作り直しが要るかもしれない）
toys/java-dojo/tools/editor/build.sh   # vendor/codemirror.js（Node.js）
java toys/java-dojo/runner/GenStubs.java toys/java-dojo/runner/src/dojo/pg   # JDBC ドライバの「未対応」の土台（Base*.java）。JDK を替えたとき
```

## 外部への通信とライセンス

- 外へ出る通信は CheerpJ（`cjrtnc.leaningtech.com`）だけ。ローダーは 5.0 に固定（`js/java.js`）。PGlite は同梱（`vendor/pglite/`）なので通信しない
- CheerpJ は Leaning Technologies の製品。個人・非商用の利用は無料で、商用利用にはライセンスが要る（条件は https://cheerpj.com/docs/licensing で確認すること）
- CodeMirror（と構文解析の Lezer）は MIT ライセンス（`vendor/codemirror.js` の先頭に表記）
- PGlite は Apache License 2.0（`vendor/pglite/LICENSE`）。中の PostgreSQL は PostgreSQL License
