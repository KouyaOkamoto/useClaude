# ブラウザー Java IDE

Eclipse・Tomcat・MySQL を PC に入れずに、ブラウザーのタブ 1 つで Java の研修をこなすための、Eclipse 風の IDE。
javac も Tomcat も MySQL も本物で、すべてページの中で動く。サーバーは要らない（GitHub Pages に置くだけ）。
Eclipse Foundation とは関係ない。

## できること

- Eclipse のプロジェクト（zip・フォルダー）の取り込みと書き出し。`.classpath` などに従う。ファイル名と中身の Shift_JIS も読める
- 補完（`syso` なども）・エラー表示・クイックフィックス・インポートの編成・フォーマット・名前変更・検索・アウトライン
- 実行・標準入力・強制終了、ブレークポイント・ステップ実行・変数の表示。サーブレットもデバッグできる
- JUnit 5 のテスト（パラメーター化テスト・`@Nested` も）。結果のビュー、失敗だけの再実行、テストのデバッグ、テスト・ケースの作成
- サーブレット / JSP / EL を Tomcat 11 で実行。内部ブラウザーには `http://localhost:8080/…` と表示する
- 内部ブラウザーのスクリーンショット（見えている範囲・ページ全体）。URL と日時を入れて、プロジェクトの `evidence` フォルダーに PNG で保存する
- MySQL 9.7（ポート 3306、caching_sha2_password）。`mysql -u root -p`、SQL ファイルの実行、データベースのビュー、再インストール
- JDBC は手を入れていない接続文字列のまま。複数の接続・トランザクション・ロックも効く
- React + Spring Boot + MySQL のひな形（新規 → React + Spring Boot プロジェクト）。作って ▶ を押すだけで、画面・API・データベースがつながったアプリが動く。API のテストの見本も入る（`js/template.js`）
- PC のフォルダーとの連携。PC の Claude Code などに書いてもらったコードを、そのままここで動かせる
- パースペクティブ、ビューとエディタのタブのドラッグ、エディタの分割（タブを端へドラッグ、または Ctrl+\）、ライト / ダーク

ファイルは IndexedDB に入り、どこにも送らない（`pom.xml` があるときだけ、jar を取るために部品の名前と版を送る。下の「pom.xml の jar」）。**ブラウザーのデータを消すと失われる**ので、大事なものは zip に書き出すこと。
2 つ目のタブで開いたときの MySQL は、保存しない別のデータベースになる。

## pom.xml の jar

プロジェクトの一番上に `pom.xml` を置くと、書いてある jar と、その先で要る jar を Maven Central からそろえる。jar を手で置かなくても、Spring Boot のアプリを配備できる。

- 親・`properties`・`dependencyManagement`（BOM の import も）・`scope`・`exclusions` を Maven と同じ決まりで読む（`js/pom.js`）。Maven は動かさないので、プラグイン・プロファイル・複数モジュール・版の範囲（`[1,2)`）・Maven Central の外のリポジトリーには対応しない
- Maven Central そのものはブラウザーから読めないので、Google が公開している写し（`storage.googleapis.com/maven-central`）から取る。**部品の名前と版が Google に送られる**。コードは送らない
- 取った jar はブラウザーのキャッシュに置く。2 回目からはネットにつながらなくても動く。ワークスペースと PC のフォルダーには書かない
- Tomcat・JUnit・Connector/J は IDE のものを使う。`WEB-INF/lib` に同じ名前の jar があれば、そちらを使う
- 取れないものは「問題」ビューに出る。`src/main/resources` の中身は、クラスと同じ所に置かれる
- Spring Boot は、`SpringBootServletInitializer` を継承したクラスと Web のフォルダー（`src/main/webapp`）を作り、「サーバーで実行」で動かす。`main` からは起動できない
- Lombok は働かない

## React の画面

Web プロジェクトの中のフォルダーに、[Vite](https://vite.dev/) と同じ形で置くと、保存するたびにまとめて `/プロジェクト名/` で表示する。Node.js も npm も要らない。

```
WebSample/frontend/index.html        <script type="module" src="/src/main.jsx"></script>
WebSample/frontend/src/main.jsx      createRoot(document.getElementById('root')).render(<App />)
WebSample/frontend/public/           そのまま置くファイル
```

- まとめるのはブラウザーの中の esbuild（`js/front.js`）。JSX・TypeScript・CSS・CSS Modules・画像・JSON・`import.meta.env`（`.env` の `VITE_…` も）・`@/` に対応する
- 画面だけを直したときは、Java を読み込み直さずに、開いているページを更新する。書き方の間違いは「問題」ビューに、動かしてから起きたエラーはページの下に出る
- npm の部品は、`package.json` の `dependencies` に書けば、npm の配布サイト（registry.npmjs.org）から取る（`js/npm.js`）。送るのは部品の名前と版だけ。版と置き場所は `npm install` と同じ規則で決め（`js/npmtree.js`）、`package-lock.json` があればその版にする。取ったものはブラウザーのキャッシュに置き、ワークスペースには書かない。React 19 だけなら、ネットにはつながない
- React Router の `BrowserRouter` には `basename={import.meta.env.BASE_URL}` を付ける。画面の URL を直接開けるようにするには、Java 側で `/index.html` に転送する
- React は開発用の版。型の検査はしない。HMR（状態を残したままの更新）、Vite のプラグイン、Tailwind CSS、Sass には対応していない
- まとめた結果はワークスペースに書かないので、本番用には PC で `npm run build` すること

## PC のフォルダーとの連携（右上の「Claude」）

コードは PC に置き、Java・Tomcat・MySQL はタブの中に閉じ込める。Docker のバインドマウントと同じ使い方で、PC に実行環境は入らない。

1. 「Claude」→「フォルダーを選んで連携」で、空のフォルダーなどを選んで許可する
2. 同じフォルダーを Claude Code（VS Code の拡張機能・デスクトップアプリ・ターミナル）で開いて頼む
3. 変更は 1〜2 秒で IDE に届き、コンパイルされる。▶ で動かす。届いた変更は差分で見られ、元に戻せる

- File System Access API を使うので、PC の Chrome / Edge だけ。開き直したときに、許可をもう一度求められることがある
- 両方で変わったファイルは上書きせず、どちらを残すか聞く。片方での削除は、もう片方でも消える。プロジェクトが丸ごと消えたときは聞く
- `.java-ide/` に、コンパイルエラー（`problems.txt`）・コンソール（`console.txt`）・AI 向けの説明（`README.md`）を書き出す。AI はこれを読んで自分で直せる
- 「Claude からの実行を許可する」をオンにすると、AI が自分で動かして確かめられる（最初はオフ）。`docker exec` にあたる
  ```sh
  sh .java-ide/ide.sh run HelloJava/src/intro/Hello.java
  sh .java-ide/ide.sh test                       # JUnit 5 のテスト。全部通れば終了コード 0
  sh .java-ide/ide.sh sql --db shop "SELECT * FROM items"
  sh .java-ide/ide.sh db save start --db shop    # データベースの状態を .java-ide/db/start.sql に保存する
  sh .java-ide/ide.sh db restore start           # その状態に戻す。次に振られる番号も戻る
  sh .java-ide/ide.sh http GET /WebSample/hello
  sh .java-ide/ide.sh open /WebSample/hello      # IDE のブラウザーに表示する
  sh .java-ide/ide.sh restart                    # 固まったときに、IDE を読み込み直す。動きの記録は .java-ide/log.txt
  sh .java-ide/ide.sh screenshot /WebSample/hello -o WebSample/evidence/IT-01.png
  # 開いているページの操作と確認。対象は、画面に見えるラベルやボタンの文字で選ぶ
  sh .java-ide/ide.sh look
  sh .java-ide/ide.sh fill 題名 こころ 値段 480
  sh .java-ide/ide.sh click 編集 --in こころ      # 「こころ」のある行の「編集」。confirm に OK するなら --accept
  sh .java-ide/ide.sh expect 登録しました --not エラー --count "css=tbody tr" 31   # 違えば終了コード 1
  # 通った行と変数・例外・SQL を、起きた順に見る。コードは書き換えず、止めもしない
  sh .java-ide/ide.sh debug BookDao.java#insert click 登録
  # テストで一度も通っていない行を調べる（エディターにも色が付く）
  sh .java-ide/ide.sh test --coverage
  sh .java-ide/ide.sh scenario WebSample/test/IT1.scenario --coverage-add   # 前の記録に足す
  # 手順をファイルに書いてまとめて実行し、画像・データベースの前後・合否を WebSample/evidence/IT1/ に残す
  sh .java-ide/ide.sh scenario WebSample/test/IT1.scenario
  sh .java-ide/ide.sh scenario WebSample/test/IT1.scenario --stale   # いまのコードと合わない証跡を調べる。--force も付けると撮り直す
  ```
  動くのはタブの中だけだが、データベースと連携中のフォルダーは書き換えられる。そのフォルダーに書き込めるほかのプログラムも、同じことを頼める
- `excel ファイル.scenario` で、証跡（一覧・画像・DB の前後・要求と応答）を 1 冊の Excel にまとめる（`js/excel.js`）。`--spec 仕様書のフォルダー` を付けると、Markdown の表と番号でつないで、エビデンスとテスト仕様書の 2 冊にする（`js/testspec.js`）
- シナリオの `parallel`〜`end` で、2〜5 個の要求を同時に送り、二重の予約などを確かめる
- シナリオに `--today 2027-01-12` と書くと、サーバーの中の Java と JSP（`java/src/ide/Today.java`）と、MySQL（`tools/mysql/clock.mjs`）がその日付で動く
- `.git`・`.claude`・`.vscode`・`node_modules`・`bin`・`target`・`build/classes` などは取り込まない。5000 ファイルまで
- IDE から Claude にログインすることはない（サブスクリプションのログインを他のアプリに組み込むことは、Anthropic の規約で認められていない）。Anthropic とは関係のない、非公式の機能

## しくみ

```
Java      CheerpJ 5.0（Java 21）の上の vendor/jars/ide.jar。JDK の javac でコンパイルする
          行番号・停止・デバッガのために、コンパイルの前にソースへ短いコードを差し込む（Build.java の Inserter）
Tomcat    組み込み Tomcat 11 に、ソケットを使わない ProtocolHandler をつなぐ（Web.java）
          内部ブラウザーの要求は sw.js → ページ → Tomcat と届く
JUnit     JUnit 5.14 を、テストを初めて動かすときに読む（ide/junit/Tests.java）
Spring    WEB-INF/lib に spring-core があると、jar のクラスを配備のあいだで使い回し、jar の中の @WebServlet などは探さない
          （Libs.java）。pom.xml の jar は、WEB-INF/lib に写さず /str（メモリーの上）から直接読む。jar が変わるか、サーバーを止めると読み直す
React     esbuild の WebAssembly 版を Worker で動かす（front.js）。npm の部品は .tgz のまま置き、使うときに開く（npm.js）
MySQL     mysqld を Emscripten で WebAssembly にしたもの。Worker とスレッドで動く
JDBC      Connector/J のソケットだけを差し替え、MySQL のプロトコルをメモリの上で直接やりとりする（MySocket.java）
```

MySQL のスレッドには SharedArrayBuffer が要り、それには COOP / COEP ヘッダーが要る。GitHub Pages では付けられないので
`sw.js` が付ける。そのため最初の 1 回だけ、ページが自動で読み込み直される。

「公式の WebAssembly 版 MySQL」は、MySQL サーバーの**中で** Wasm の関数を動かす機能で、ブラウザーで動く MySQL ではない。
ここでは有志の移植 [benmerckx/mysql-wasm](https://github.com/benmerckx/mysql-wasm) に手を入れて使っている（`tools/mysql`）。

AI からの実行は、`ide.sh` が `.java-ide/requests` に依頼のファイルを置き、IDE が実行して `.java-ide/results` に出力と終了コードを置く（`js/agent.js`）。
裏に回ったタブではブラウザーがタイマーを最大で 1 分に 1 回まで遅らせるので、隠れているあいだだけ Worker の時計を使う（`js/timers.js`）。

### CheerpJ をよけているところ

- `ExecutorService` を `shutdown` するとページごと固まる。boolean の `VarHandle.compareAndSet` が終わらないためで、`Pools.java` でよけている
- Tomcat の弱参照の表の中身が、入れた直後に消えることがある（`Web.java` の `StrongMap`）
- 基本型の配列を `Serializable[]` に入れると `ClassCastException` になる。JUnit の `@ValueSource` がこれに当たるので、そのクラスだけ `java/src/org/junit` のものに差し替えている
- `Class.isRecord` がいつも false、`Parameter` の名前がいつも `arg0` になる。Jackson が record を `{}` にし、Spring が引数の名前を見つけられないので、
  利用者のクラスと jar のクラスを読むときに、呼び出しを `Reflect.java` の実装に置き換える（`isSealed` と `getNestHost` は直していない）。`Field.getAnnotatedType`（Bean Validation が使う）も同じ
- `/files`（IndexedDB）をいくつものスレッドが同時に読むと、あるファイルを「ない」と答えたり、メモリーを何 GB も使ってタブが落ちたりする。`pom.xml` の jar は、そこに置かずに `/str` に置く
- Mockito は自分の JVM にエージェントを付けようとして止まるので、付けない方式を選ばせる（`Main.java` の `Loader`）
- Spring 7 のテストは JUnit 6 のメソッドを 1 つ呼ぶので、JUnit 5 の同じものに読み替える（`Reflect.java`）

## 制限

- スクリーンショットは、画面の画素ではなく、同じ HTML と CSS を同じブラウザーに描き直させたもの（`js/screenshot.js`）。`alert` などのダイアログ・開いた選択肢・ページのスクロールバー・マウスを載せたときの色・Shadow DOM・ほかのサイトの iframe は写らない
- AI からの画面の操作（`js/page.js`）は、スクリプトで起こしたイベントなので、`event.isTrusted` は false になる。マウスを載せる・ドラッグする・ページの中の iframe や Shadow DOM を操作する・`window.open` で開いた画面を操作することはできない
- PC のブラウザー向け。シークレットウィンドウなど Service Worker を使えない画面では、MySQL が動かない
- 最初に約 22 MB（MySQL）と CheerpJ の実行環境をダウンロードする。準備に十数秒かかる
- Java のスレッドは協調型。実行も普通の JVM より遅い
- テストは JUnit 5 だけ。JUnit 4 はない。Mockito と AssertJ は `pom.xml` に書けば使える（final なクラスと static メソッドはモックにできない）。最初のテストは準備に 10 秒ほどかかる
- 非同期サーブレットは使えない。外のネットワークへの接続もできない
- `NullPointerException` の詳しい説明（どの変数が null か）は出ない。`new int[-1]` は `ArithmeticException` になる
- Ctrl+N / Ctrl+W はブラウザーに取られるので、Alt+N / Alt+W を使う

## 作例

- [`examples/DeepSeaGacha`](examples/DeepSeaGacha/README.md): 深海の生き物を集めるガチャ。React + Spring Boot + MySQL。IDE の中だけで作って、テストまで通したもの

## 開発

```sh
node toys/java-dojo/tools/serve.mjs 8000     # http://localhost:8000/toys/java-ide/
node toys/java-ide/tools/e2e.mjs             # 通しの検証（Playwright）。名前を付けると、その部分だけ
sh toys/java-ide/java/build.sh               # java/ → vendor/jars/ide.jar（JDK 21）
sh toys/java-ide/tools/editor/build.sh       # vendor/codemirror.js
toys/java-ide/tools/mysql/build.sh <作業場所>  # vendor/mysql（1 時間ほど）
```

## ライセンス

- **CheerpJ**（ページから cjrtnc.leaningtech.com を読み込む）は Leaning Technologies の製品。個人・教育などの利用は無料だが、
  **会社の業務で使うにはライセンスが要る**とされている。使う前に https://cheerpj.com/licensing/ で確かめること
- ほかの部品は [vendor/README.md](vendor/README.md)
