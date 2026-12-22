# ゲーム開発道場（C++ / C# のゲームエディタ）

ゲームエンジンのエディタのような画面で、2D・3D のゲームを作って動かすページ。コンパイルも実行もブラウザの中だけ。
learning-platform の「ゲーム開発道場」にする前の試作で、まずは自由制作とサンプルだけ（課題と採点はまだない）。
画面の作りと考え方は一般的なゲームエンジンのエディタにならったもので、見た目・名前・ロゴはこのページ独自のもの。

```
┌ ← ゲーム開発道場 [C++|C#] [プロジェクト▾]      [▶][⏸][⏭]      状態 ┐
├──────────┬──────────────────────────────┬─────────────┤
│ヒエラルキー│ # シーン │ ▶ ゲーム │ Player.cs │ ? API │インスペクター │
│ Player   │                              │ Transform    │
│ Ground   │   シーンビュー / ゲーム画面 / コード  │ Shape …      │
│ …        │                              │ スクリプトの   │
│          ├──────────────────────────────┤ フィールド     │
│          │[コンテンツブラウザ|コンソール|セーブ]  │               │
│          │ ▣コンテンツ │ ＋追加 ◀▶ コンテンツ›Scenes 🔍 │               │
│          │  ▰Scenes  │ [▰Stages] [#Stage…] …    │               │
└──────────┴──────────────────────────────┴─────────────┘
```

- **ヒエラルキー**: 開いているシーンの GameObject の一覧（見出しの横にシーンの名前）。追加（空・四角・円・テキスト・スプライト・フリップブック・タイルマップ、UI のボタン（四角 + Button + 子のテキスト）・バー・パネル・画像。UI は画面に固定して Order 150〜で作る。タイルマップはコンテンツブラウザで選んでいる画像をタイルセットにして、ペンを持った状態で作る）、複製・削除（子もいっしょ）。**親子**: 行をドラッグして別の行の真ん中に落とすとその子、上下のふちに落とすと並べかえ、何もない所に落とすと親から外す（どれも見た目の位置・回転・大きさはそのまま。自分の子孫の中には入れられない）。子は字下げして出し、▸ / ▾ で畳む・開く（選んだものが畳んだ中にあれば開く）。インスペクターの Transform は親から見た値（親の名前が出る）、シーンビューでは見た目の位置で動かす・回す・伸ばす。Ctrl + クリックで足す・外す、Shift + クリックで範囲を選ぶ。**目と鍵**（行の右。マウスを乗せると出る）: 目でシーンビューから隠す（H キーでも）、鍵でシーンビューのクリック・範囲選択で選べなくする（ヒエラルキーからは選べて、矢印で動かせる）。親を隠す・ロックすると子も（子のアイコンは薄く出る）。どちらもエディタの中だけで、ゲームには関係しない（シーンの形にも出ない。元に戻すも効く）。何もない所の右クリックの「すべて表示してロックを外す」で全部もどす。右クリックでメニュー（名前を変える・複製・削除・有効/無効・隠す/表示する・ロック・上へ/下へ（兄弟の中で）・親から外す・プレハブにする（子もプレハブの `kids` に入る）・シーンビューで見る・子オブジェクトを作る）。再生中は、動いているオブジェクト（Instantiate したものは `(Clone)`。親子は木で）と、いまのシーンの名前が出る。DontDestroyOnLoad したものは「DontDestroyOnLoad」の下にまとめて出る（選ぶとインスペクターで値を変えられるので、クリアの記録などのデバッグに使える）。
- **シーンビュー**: クリックで選ぶ（Shift / Ctrl + クリックで足す・外す）、ドラッグで移動（複数選んでいればまとめて）、何もない所のドラッグで範囲選択、角で大きさ、○で回転（1 つだけ選んでいるとき）、右ドラッグ（中ボタン・Alt + ドラッグでも）で視点移動、ホイールでズーム。指で操作するときは、何もない所のドラッグが視点移動。複数選ぶと、インスペクターには個数が出る。**スナップ**: 上のバーで、そろえるかどうかと刻み（移動 1〜32px・回転 1〜90°。大きさは見た目の大きさを移動の刻みにそろえる）を選ぶ（エディタの設定なので、このブラウザに覚える。2D と 3D で移動の刻みは別）。当たり判定の表示。プレハブをドロップすると置ける。画像をドロップすると、その画像の Sprite のオブジェクトができる。アニメをドロップすると Sprite + Flipbook のオブジェクトができる（Flipbook の付いた Sprite は、シーンビューでアニメの最初のコマをかく）。画像のない Sprite（名前が変わった・消した）はピンクの点線の四角でかく。再生中は最新のゲーム画面の上に、選んだものの枠が出る（ドラッグで動かせる）。
- **タイルマップを塗る**（シーンビュー。タイルマップを 1 つ選んでいるとき）: マス目と、ペンの下に置くタイルの影が出る。インスペクターのパレットでタイルを選んで、クリック・ドラッグで塗る（速く動かしても途中のマスを塗る。1 回のドラッグが Ctrl + Z 1 回分）。道具は B ペン / E 消しゴム / G 塗りつぶし（つながった同じタイルのマスを全部）/ I スポイト（Alt + クリックでもそのマスのタイルを拾ってペンに戻る）/ Esc で塗るのをやめて、ふつうに選ぶ・動かすに戻る。タイルマップの中で選べるのはタイルのあるマスだけ（空のマスをクリックすると後ろのものを選ぶ）。
- **3D のシーンビュー**（3D のプロジェクト）: クリックで選ぶ、赤緑青の矢印のドラッグでその軸の向きに動かす、本体のドラッグで床と平行に動かす、矢印のあいだのアーチ（分度器）のドラッグでその色の軸のまわりに回す。**ワールド / ローカル**（上のバーのボタンか X キー）: 矢印とアーチをワールドの軸にするか、そのもの自身の軸にするか（ローカルで動かすと、そのものの向いている方へ。まとめて選んでいれば、それぞれ自分の向きへ）。スナップの刻みは移動 0.05〜2・回転 1〜90°・大きさ 0.01〜1 から選ぶ。**End キー**で、選んでいるものを真下にある面（ほかの形の上か、床 y = 0）まで落とす（形の底を面に乗せる。子もいっしょ）。Shift を押している間は矢印がそのものの向きの四角い矢印になり、ドラッグでその向きの大きさ、中心の四角のドラッグで形を保ったまま全体の大きさを変える（右か上で大きく）、何もない所のドラッグで範囲選択、右ドラッグ（Alt + ドラッグでも）で視点を回す、中ドラッグ（Shift + 右）で平行移動、ホイールで近づく。**飛ぶ**: 右ボタンを押しながら W / S で前・後ろ、A / D で左・右、E / Q で真上・真下（Shift で 3 倍）。飛びはじめると、ボタンを放すまでマウスはその場で首を振る動きになる（それまでは見ている所のまわりを回る）。速さは上のバーの「速さ」（1 秒に動く長さ 0.5〜50。ブラウザに覚える）か、右ボタンを押しながらホイール。正投影では画面の上下左右に動く。指のドラッグは視点を回す。カメラ（四角すい）・光（太陽と向きの線）・空のオブジェクト（十字）は線でかく。「表示 ▾」の「当たり判定」で Collider を緑の線（Trigger は点線）でかく。箱・球・板・円柱を置くと Collider も付く（板は厚さ 0 の箱、円柱は箱で近似）。画面に重ねるもの（Shape か Label があって、Mesh・Light・Camera のないオブジェクト）は、となりの「# 2D（画面）」タブの 2D のシーンビューで編集する（ヒエラルキーでダブルクリック・F を押すと、そのものを編集する方のタブになる。タブを行き来しても、それぞれの視点は残る）。
- **3D のシーンビューの見る向き・見え方・表示**（上のバー）: 見る向きは「透視」と、上・前・横から見た「正投影」（遠くても同じ大きさで、並びや高さをそろえやすい）。右上の軸の印の X・Y・Z をクリックしても横・上・前になり、同じ文字をもう一度で透視にもどる。正投影で右ドラッグすると、その向きから透視で回しはじめる。正投影のとき本体のドラッグは見ている面と平行（前なら x と y、横なら z と y）で、画面で点や線にしか見えない矢印とアーチは出さない。見え方は「光あり」「光なし」（色そのまま）「ワイヤーフレーム」（線だけ。重なって隠れたものも見える）。「表示 ▾」でグリッド・当たり判定・カメラや光などの印・右上の軸の印を出し入れする。どれもエディタだけでゲームには関係しない（見え方と表示はこのブラウザに覚える。再生中のシーンビューにも効く）
- **インスペクター**: 名前・Tag（`Enemy,Boss` のように , でいくつも。プロジェクトで使っているタグが候補に出る）・有効、Transform、各コンポーネント（Sprite は画像を選ぶ欄・使う範囲の小さな絵・大きさ・Color・Order・反転・Region・画面に固定と、「画像の大きさにする」ボタン。Flipbook はアニメを選ぶ欄・Speed・Auto Play と「アニメを開く」ボタン。再生中はいまのコマと流れているか。Tilemap はタイルセットの画像・Tile Size・Map Size（列・行。変えても左上のタイルはそのまま。再生中は変えられない）・Order・当たり判定・Layer と、道具のボタン・パレット（タイルセットをマスに切った絵。クリックでそのタイルを持つ）・「全部消す」）、Collider の Friction・Rigidbody の Drag、Button（Interactable と 4 つの色）・Bar（Value・Size・色・向き・Order・画面に固定）、スクリプトの public フィールド（C++ は `REGISTER_SCRIPT` に書いたもの）。項目名を左右にドラッグすると数が変わる。何も選ばないとシーンの設定（背景色・重力の倍率・Kill Z）。
  - **検索**（いちばん上の欄。インスペクターの中で Ctrl + F）: 項目の名前（`color`・`size` など）かコンポーネントの名前（`当たり` など）でしぼる。コンポーネントの名前に合えば、その中は全部出す。Esc で消す。選びなおしても残る。
  - **複数同時編集**: ヒエラルキーやシーンビューで 2 つ以上選ぶと、全部が持っているコンポーネントと、全部に付いているスクリプトだけを出す（いちばん上は最後に選んだものの値）。値がちがう欄は `—`（チェックは半分の印、点線のふち）で、変えると全部その値にそろう（Vector の欄は、変えた成分だけそろう）。コンポーネントを追加すると持っていないものにだけ付き、× で全部から外す。Anchor はそれぞれの見た目を保って切りかえる（親のあるものが入っていれば出さない）。「Shape に合わせる」「画像の大きさにする」もそれぞれに。どれも Ctrl + Z で一度に戻る。タイルマップの塗る道具・Map Size と「プレハブにする」は 1 つ選んだときだけ。
- **コンテンツブラウザ**（下のパネルの最初のタブ）: シーン・スクリプト・プレハブ・画像・アニメ（アセット）を、自分で作ったフォルダで整理する所。ヒエラルキー（開いているシーンの中身）とは別のもの。
  - 左はフォルダの木（いちばん上が「コンテンツ」）。右の上に ＋ 追加・戻る / 進む（Alt + ← / →）・パンくず（コンテンツ › Scenes › …）・検索（いまのフォルダとその下。書き方は下）・種類でしぼる。右はタイル（フォルダ、シーンは中身の小さな絵、スクリプトはコードと C# / C++ の印、プレハブは見た目の小さな絵）。シーンには「最初」「開いている」、開いているコード・インスペクターに出ているプレハブには「編集中」の印が付く。
  - ＋ 追加（右クリックでも）: いまのフォルダにフォルダ・シーン・スクリプト・空のプレハブ・選んでいるオブジェクトからプレハブを作る。
  - ダブルクリック（Enter）: フォルダは入る、シーンは開く、スクリプトはコードのタブ、プレハブはインスペクター。
  - ドラッグ: タイルをフォルダ（タイル・木・パンくず）へ落とすとそこへ動かす。プレハブはシーンビューへ落とすと置ける。スクリプトはヒエラルキーのオブジェクトへ落とすと付く。
  - 右クリック: 開く・このシーンから再生・最初のシーンにする・シーンに置く・選んでいるオブジェクトに付ける・名前を変える（F2）・複製（Ctrl + D）・削除（Delete。フォルダは中身ごと）・新しいフォルダ。Ctrl / Shift + クリックや、何もない所からのドラッグで複数選んで、まとめて動かす・消す。
  - **どこで使っているか**（右クリック）: そのアセットを使っている所をコンソールに 1 行ずつ出す。クリックでそこへ飛ぶ（シーンのオブジェクトはそのシーンを開いて選ぶ・プレハブとアニメはインスペクターで開く・スクリプトはその行を開く）。探すのは、シーンとプレハブ（子も）のコンポーネント（画像 → Sprite・Tilemap、音 → AudioSource、アニメ → Flipbook、スクリプト → 付いているオブジェクト）、画像を使うアニメ、最初のシーン、スクリプトの中の `"名前"` という文字列（`Instantiate("Coin")`・`LoadScene("Stage2")`・`Audio.Play("jump")`・`Play("Run")` など。`"Stage" + n` のように組み立てた名前は見つからない）。スクリプトは、ほかのスクリプトでクラスの名前を書いている所（`GetComponent<Player>()` など）。名前を変える・消すときも同じように調べて、コンポーネントは書きかえ（消したときは数を知らせ）、スクリプトの中の文字列は自動では直らないので、その行を警告に出す（クリックで開く）。
  - **画像**: ＋ 追加 →「画像をインポート…」か、パソコンの画像ファイル（PNG・JPEG・GIF・WebP など）をタイルの所やフォルダへドロップすると、そのフォルダに入る。名前はファイル名から（同じ名前があれば `hero (1)` のように変える）。長い辺が 1024 ピクセルより大きい画像は縮める。プロジェクトの中に data URL で入るので、localStorage（だいたい 5MB）に入りきらなくなりそうなら警告を出す。タイルは画像の小さな絵（透明な所は市松模様）。ダブルクリック・右クリックの「シーンに置く」で Sprite を置く。右クリックの「ドット絵（ぼかさない）」で、拡大したときにぼかすかどうかを切りかえる（両辺 256 ピクセル以下の画像は、はじめからぼかさない）。名前を変えると、それを使っている Sprite も書きかわる。消すと、使っていた Sprite は「画像なし」になる（同じ名前でもう一度取りこめば元に戻る）。
  - **アニメ**（パラパラアニメ）: ＋ 追加 →「新しいアニメ」か、画像を右クリック →「この画像でアニメを作る」（画像の短い辺の正方形のマス目で切っておく）。1 枚の画像（シート）と、その中の範囲（コマ）の並び、fps、くり返すかでできている。ダブルクリックでインスペクターが**アニメの編集**になる: 動くプレビュー（▶ / ⏸、コマの絵をクリックするとそのコマで止まる）・画像・fps・くり返す・「マス目で切る」（マスの W / H と、何マス目からいくつ。「コマを作り直す」/「後ろに足す」。マスは左上から右へ、下の段へと数える）・シートの絵（マスをクリックするとそのコマを後ろに足す）・コマの並び（◀ ▶ で並べかえ、× で消す）。どれも Ctrl + Z で戻せる。タイルは最初のコマの絵。シーンビューへドラッグ・右クリックの「シーンに置く」で Sprite + Flipbook を置く。名前を変えると、それを使っている Flipbook も書きかわる。画像の名前を変えるとアニメの画像も書きかわる。
  - **名前はフォルダをまたいでも同じにできない**。`LoadScene("Stage1")`・`Instantiate("Coin", 位置)`・スクリプトのクラス名は名前だけで探すので、フォルダを動かしたり名前を変えたりしてもスクリプトを書きかえなくてよい（シーンの名前を変えたときの `LoadScene` は自分で書きかえる）。
  - 動かす・名前を変える・フォルダを作る / 消す・シーンとプレハブの削除は Ctrl + Z で元に戻せる。スクリプトの削除は元に戻せない（たずねる）。画像の取りこみ・名前・削除も Ctrl + Z で戻せる（元に戻す記録には画像の中身を入れず、名前と番号だけを入れる）。
  - **検索の書き方**（欄の横の「?」に例。押すと欄に足す）: ふつうの言葉は名前。`type:prefab`（scene・script・prefab・image・sound・anim・folder。`種類:プレハブ` でも）、`tag:Enemy`（そのタグのものが入っているシーン・プレハブ。`Enemy.Boss` も）、`has:Rigidbody`（そのコンポーネントかスクリプトを使っているシーン・プレハブ）、`code:LoadScene`（コードの中の文字）、`in:Prefabs`（その名前のフォルダの中）、`is:unused` / `is:used`（参照ビューアと同じ調べ方）。空白で区切ると全部に合うもの、`OR` か `|` でどちらか、頭に `-` で「でない」、`type:prefab,scene` はどちらか、`"..."` は空白も入れて 1 つの言葉。OR は空白より弱い（`a b OR c` は「a と b」か「c」）。
  - Ctrl + Space で「コンテンツドロワー」（コードを書いているときは補完なので開かない）: 下のパネルが大きくせり上がって検索欄に入る。もう一度 Ctrl + Space か Esc・外のクリックで閉じる。
  - 前の形（フォルダのない）プロジェクトは、全部「コンテンツ」の直下に入る。サンプルは Scenes / Scripts / Prefabs に分けてある（ステージセレクトは Scenes/Stages も、スプライトは Textures も）。
- **入力（アクション）**（何も選んでいないときのインスペクターのいちばん下）: `Jump` のような名前に、キーボードのキーとゲームパッドのボタン・左スティックを割り当てる（`project.inputs`）。スクリプトは `Input.GetAction("Jump")` / `GetActionDown` / `GetActionUp` / `GetAxis("Horizontal")`（C++ は `Input::get_action` など）で名前だけを見るので、割り当てを変えてもスクリプトはそのまま。キーの ＋ を押してから、キーかゲームパッドのボタンを押すと登録（右クリックで一覧から）。軸は ＋1・－1 のキーとスティック。新しいプロジェクトと、前の形のプロジェクトには Horizontal・Vertical・Jump・Fire を入れる。ゲームパッドは Gamepad API の標準の並びで、毎フレーム読んで、ボタンをキーと同じビット（15〜26）にしてエンジンに渡す（スティックは別に lx・ly。0.25 より小さく倒したときは 0）。
- **プロジェクトの設定**（何も選んでいないときのインスペクター）: 2D / 3D と、「画面の大きさ」（480 × 360・640 × 480・640 × 360・960 × 540・360 × 640（縦長）・400 × 400 から選ぶか、幅と高さを 64〜1920 で書く。`project.screen`（`{ w, h }`。480 × 360 なら書かない）。ゲームビューのキャンバス・シーンビューの白い枠・エンジンの `Screen.Width / Height`（C++ は `Screen::WIDTH / HEIGHT`）が変わる。Ctrl + Z で戻せる）と、「最初のシーン」（ゲームを始めるシーン。コンテンツブラウザの「最初のシーンにする」と同じ）と、C++ の「スクリプトの順番」（この順に `#include` する。↑↓ で並べかえ。フォルダとは関係ない）と、「コリジョンのレイヤー」（名前・足す・消す。その下の表のボタンを押すたびに、その組が ■ ぶつかる → ◩ 重なるだけ → · 無視 と変わる。Ctrl + Z で戻せる）。
- **カメラ**（2D のシーンビュー）: カメラが見る所を青い点線、`範囲を限る` の四角を紫でかく。白い枠は「画面に固定」するものをかく画面（プロジェクトの設定の画面の大きさ。はじめは 480 × 360）。2D のプロジェクトでもヒエラルキーの追加からカメラを置ける。
- **セーブ**（下のパネルのタブ）: スクリプトの `Save` で書いた値の一覧。書きかえ・消す・全部消す。スロット 0 のほかにも値があるときは、スロットごとに見出しを付けて分け、見出しの「スロットを消す」でそのスロットだけ消せる。「＋ 値を足す」は左で選んだスロットに足す。再生中に変えるとゲームにすぐ届く（本物のエディタには標準でない、この道場だけの手助け）。
- **コンソール**（下のパネルのタブ。見ていないときは警告・エラーの数がタブに出て、エラーが出るとこのタブになる）: `Debug.Log` / `Debug::log`、コンパイルのエラー（クリックでその行へ）、実行時のエラー。同じ行が続くと回数でまとめる。
- **Anchor**（親のないオブジェクトの 2D の Transform。3D のプロジェクトでは画面に重ねる 2D）: 3 × 3 の点で、Position をどこから測るか選ぶ（右上なら右上の角から）。「横に伸ばす」「縦に伸ばす」で画面の幅・高さに合わせて伸ばす（Shape・Sprite・Bar の Size は画面との差）。プロジェクトの設定で画面の大きさを変えても、UI が角や真ん中についてくる。切りかえたときは、見た目の位置・大きさが変わらないように Position と Size をつけかえる（`tf.anchor` / `tf.stretch`）。
- **Stat**（ゲームタブの右上のボタン。スクリプトの `Debug.ShowStats = true` でも）: ゲーム画面の右上に FPS・オブジェクトの数・スクリプトの時間（物理をのぞいた 1 フレームの時間）・物理の時間（当たり判定と OnCollision などの呼び出し）・描画の時間を出す。ボタンのオン / オフは localStorage（`game-dojo:v2:stats`）に残る。
- **▶ / ⏸ / ⏭ / ▾**: 再生・停止（Ctrl + P）、一時停止、一時停止中に 1 フレーム。▶ は**開いているシーンから**再生する（ステージ 2 を開いて ▶ を押せば、ステージセレクトを通らずにステージ 2 を試せる）。▾ で「最初のシーンから再生」。**再生中にインスペクターやシーンで変えた値は、停止すると元に戻る**（シーンの元のデータはさわらず、動いているエンジンに値を送るだけなので）。
- **変更をシーンに残す（K）**: 再生中・シミュレート中にオブジェクトを選ぶと、インスペクターの上にボタンが出る。押すと（K キーでも）、そのオブジェクトのいまの値（名前・Tag・有効、Transform、コンポーネント、スクリプトのフィールド）をシーンに書き戻す。停止しても元に戻らず、停止したあと Ctrl + Z で取り消せる。動いている途中の Rigidbody の速さは残さない（インスペクターで変えたときだけ残す）。Instantiate で作ったもの・再生中に親が変わったものは残せない（ボタンの横に理由が出る）。再生中の id がシーンのオブジェクトの id と同じなので、別のシーンに移ったあとでも、そのシーンのオブジェクトに書き戻せる。
- **シミュレート（Alt + S）**: ▶ の横のボタンか ▾ のメニューから。ゲームタブに切りかえず、シーンビュー（エディタの視点）のまま動かす。キー・マウス・ゲームパッドはゲームに届かない（物理とスクリプトだけ動く）。落ちる・転がる・回る様子を見ながら、ヒエラルキーで選んでシーンビューでドラッグしたりインスペクターで値を変えたりして、よい所で K で残す。もう一度押すか ■ で止める。
- Ctrl + S でコンパイルだけする（インスペクターのフィールドが新しくなる）。Ctrl + Z / Y でシーンの変更を元に戻す / やり直す。Ctrl + D 複製、Delete 削除、Ctrl + A すべて選ぶ、F2 名前を変える、F で選んだものに寄る。エディタの中ではブラウザの右クリックメニューは出さない（文字を書く所・コード・コンソール・API の説明では出る）。
- **新しいプロジェクト**（プロジェクト ▾）: 2D か 3D を選ぶ。エンジンは同じで、はじめの中身・シーンビュー・追加できるものが変わるだけ（`project.dim`。シーン設定の「種類」であとから変えられる）。3D は Main Camera・Light・Ground（板）・Cube から始まる。
- スマホ・せまい画面では、下のタブで ヒエラルキー / インスペクター / コンテンツ / コンソール を切りかえる（フォルダの木は出さず、パンくずで行き来する）。
- プロジェクトは言語ごとに localStorage（`game-dojo:v2:cpp` / `game-dojo:v2:csharp`）。JSON に書き出し・読み込みもできる。シーンが 1 つだった前の形（version 2）は、読み込むときに「Main」というシーン 1 つに直す。画像は `project.images`（`{ uid, name, folder, w, h, filter: 'pixel' | 'smooth', data: data URL }`）に入る。アニメは `project.anims`（`{ name, folder, image, fps, loop, frames: [{ x, y, w, h }] }`。名前で引く）。
- セーブは言語ごとに localStorage（`game-dojo:v2:save:cpp` / `game-dojo:v2:save:csharp`）。スロット（`Save.Slot`）はキーの頭に付ける: スロット 0 はキーそのまま（前からのセーブはスロット 0 になる。ただし `@` で始まるキーは `@0:キー`）、スロット 1〜99 は `@2:キー` のように。プロジェクトの JSON には入らない。サンプルを開く・新しいプロジェクト・読み込みのときは消す（別のゲームなので）。

## スクリプトの書き方

GameObject にコンポーネント（Shape・Label・Collider・Rigidbody）とスクリプトを付けて作る。
スクリプトは `Behaviour` を継承したクラスで、ファイル名とクラス名をそろえる（`Player.cs` なら `class Player`）。

```csharp
public class Player : Behaviour
{
    public float speed = 150;   // インスペクターで変えられる
    Rigidbody? rb;
    public override void Start() { rb = GetComponent<Rigidbody>(); }
    public override void Update() { rb!.Velocity = new Vector2(Input.Horizontal * speed, rb.Velocity.Y); }
    public override void OnTrigger(GameObject other) { if (other.Tag == "Coin") Destroy(other); }
}
```

```cpp
#include "engine.h"
class Player : public Behaviour {
 public:
  float speed = 150;
  void start() override { rb = get_component<Rigidbody>(); }
  void update() override { rb->velocity.x = Input::horizontal() * speed; }
  void on_trigger(GameObject* other) override { if (other->tag == "Coin") destroy(other); }
 private:
  Rigidbody* rb = nullptr;
};
REGISTER_SCRIPT(Player, speed);  // 登録と、インスペクターに出すフィールド
```

C++（`cpp/engine.h`）と C#（`csharp/src/Api.cs`）は同じしくみ・同じ並びで、名前の付け方だけ各言語に合わせてある（`GetComponent<T>()` ↔ `get_component<T>()`、`Time.DeltaTime` ↔ `Time::delta_time()` など）。
一覧はエディタの「? API」タブ（`api.js`）。

1 フレームの順番: 入力 → `Start`（まだのもの）→ `Update` → タイマー → Tween → 物理（Collider どうしのあとに、タイルマップのタイル。そのあと離れた組の Exit、Kill Z）→ カメラの追従（揺れも減らす）→ アニメのコマを進める（Flipbook が Sprite の画像と Region を書きかえる）→ Destroy したものを消す →（LoadScene されていれば）シーンを切りかえる → 音（AudioSource の出入り・距離で音量と左右）→ かく（Debug.Draw… はいちばん最後）。

- シーン: `SceneManager.LoadScene("名前")`（C++ は `SceneManager::load_scene`）で切りかえる。フレームの終わりに、`DontDestroyOnLoad` したもの以外を全部消して、そのシーンのオブジェクトを作る（Start は次のフレーム）。同じシーンを読み直すとやりなおしになる。ないシーンの名前を書くと、その場でエラーになる。プレハブはどのシーンからでも使える。
- シーンをまたいで値を持つには、`DontDestroyOnLoad` したオブジェクトのフィールドか、`Save`（再生を止めても残る）。DontDestroyOnLoad したオブジェクトがいるシーンに戻ると、そのシーンのものがもう 1 つ作られるので、サンプル（stages の GameManager）のように「前からいるなら自分を消す」を書く。
- Game Mode（何も選んでいないときのインスペクター）: 「プレイヤー」と「ルール」のプレハブを選ぶと、シーンが始まるとき（オブジェクトを作ったあと、Start の前）に自動で出す。プロジェクト全体の設定を、シーンごとに変えられる（「同じ」「（なし）」か別のプレハブ）。
  - プレイヤーは `PlayerStart` コンポーネントの付いたオブジェクト（ヒエラルキーの ＋ →「プレイヤースタート」）の位置と回転に出る。いくつもあれば、ヒエラルキーでいちばん上の有効なもの。`SceneManager.LoadScene("シーン", "名前")` なら、その名前のもの（ないとコンソールに知らせて、いちばん上のものから）。PlayerStart のないシーンではプレイヤーは出ない（タイトル画面など）。
  - ルールは、プレハブに書いた位置に 1 つ出る。
  - `GameMode.Player`・`GameMode.Current`（ルール）・`GameMode.Respawn()`・`GameMode.StartName`（次の Respawn で使う PlayerStart の名前。シーンを切りかえるともどる）。C++ は `GameMode::player()`・`current()`・`respawn()`・`set_start_name()`。
  - `DontDestroyOnLoad` で残っているものが同じプレハブなら、新しく作らずにそれを使う（プレイヤーは PlayerStart に動かして、速さを 0 にする）。ちがうプレハブのシーンに入ったら、残っていたものを消して作りなおす。
  - プレハブの名前を変えると設定も書きかわる。消すとコンソールで知らせる（ないプレハブは出さない）。
- C# の static フィールドは、スクリプトを変えずに再生しなおすと前の再生の値が残ることがある（コンパイルの結果を使い回すため）。前の再生のオブジェクトは `IsDestroyed` が true になる。

- 物理: Rigidbody は `Velocity` と `Gravity`（下向き。3D では -Y）で動く。`Collider.Size`・`Rigidbody.Velocity`・`Collision.Normal` は `Vector3`（2D では Z を使わず、`Vector2` のままでも書ける）。Collider どうしが重なると、どちらかに Rigidbody があれば押し返して（`Bounciness` で跳ね返る）、重なった瞬間に `OnCollision`。どちらかが Trigger なら押し返さずに `OnTrigger`。下から押し返されたら `Grounded`。
- 離れた瞬間: 前のフレームで触れていて、このフレームで触れていない組に `OnCollisionExit(相手)` / `OnTriggerExit(相手)`（C++ は `on_collision_exit` / `on_trigger_exit`）。相手が Destroy された・無効になったときも呼ばれる（消えた側・無効な側には呼ばない）。シーンを切りかえたときは呼ばない。順番は、触れた組を見つけた順（C# と C++ で同じ）。
- 摩擦と空気の抵抗: `Collider.Friction`（0〜1。2 つのうち大きい方）があると、押し返したときに、押し返した強さ（めり込む向きの速さ）× Friction だけ面に沿った速さを落とす。重力で床に乗っていれば、だいたい Gravity × Friction の減速になる（0 なら氷のようにすべる。はじめは 0）。`Rigidbody.Drag` は毎フレーム速さに (1 − Drag × 秒) をかける（重力で落ちる速さにも効くので、ふわふわ落ちる）。
- シーンの設定（N 行）: 重力の倍率（`Physics.GravityScale`。全部の Rigidbody の Gravity にかける）と Kill Z（`Physics.KillZEnabled` / `Physics.KillZ`。Rigidbody のあるものが、2D は Y が KillZ より大きく、3D は小さくなったら Destroy）。スクリプトで変えても、シーンを切りかえるとそのシーンの設定にもどる。
- 正投影のカメラ（3D）: `Camera.Orthographic` を true にすると遠近がなくなり、画面の横に `OrthoWidth`（はじめは 16）の長さが入る（縦は画面の形で決まる。C++ は `orthographic` / `ortho_width`）。Fov は使わない。`Camera.SwitchTo` のつなぎは、正投影どうしなら幅もなめらかに変わり、透視とのあいだは半分の所で切りかわる。2D では何もしない。
- 乱数: `Rand.Seed(種)` のあとの `Rand` は毎回同じ並び（決めなければ再生するたびに変わる。シーンを切りかえても並びは続く）。`new RandomStream(種)`（C++ は `RandomStream r(種)`）は自分だけの並びで、`Range` / `Int` / `Chance` / `Reset()`（はじめから）/ `Reset(種)`。C# と C++ は同じ計算（混ぜた種から xorshift32）なので、同じ種なら同じ並びになる。
- 画面の揺れ: `Camera.Shake(強さ, 秒)` で、かく見え方を強さ（2D はピクセル、3D は長さ）から 0 までだんだん小さく揺らす。乱数は使わない（`Rand` の並びは変わらない）。画面に固定したものと、ボタンの当たる所は揺れない。
- タグ: `Tag` は `"Enemy,Boss"` のように , でつないでいくつも付けられる。`HasTag("Enemy")` は `Enemy` と、`.` でつないだ下の階層（`Enemy.Flying`）に当たる（`EnemyBoss` には当たらない）。`AddTag` / `RemoveTag` / `Tags`（C++ は `has_tag` / `add_tag` / `remove_tag` / `tags()`）。`FindWithTag` / `FindAllWithTag` も HasTag と同じ当たり方。
- デバッグ描画: `Debug.DrawLine(始点, 終点, 色, 秒)`・`DrawBox(真ん中, 大きさ, 色, 秒)`・`DrawText(位置, 文字, 色, 秒)`（C++ は `Debug::draw_line` など。色を省くと黄色）。ワールドの位置でかき、いちばん手前に重なる。秒を省くか 0 ならそのフレームだけ。3D の線はほかの形に隠れない。いちどに 4096 個まで。
- 当たり判定は軸にそろった四角と円（回転は効かない）。大きさは Size × Transform.Scale、円の半径は幅の半分。
- タイルマップ（2D だけ）: 1 マスの大きさは TileSize × Transform.Scale、Transform.Position がマップ全体の中心（回転は効かない）。マス (x, y) は左上が (0, 0)。タイルの番号 i はタイルセットの画像を TileSize のマスに切って、左上から右へ、下の段へと数えたもの（-1 は空）。`Solid` なら、Rigidbody のある Collider をタイルのあるマスから押し返す。となりのマスもタイルなら、その面からは押さない（タイルのつなぎ目に引っかからない）。レイヤーの応答表も効く（重なるだけなら OnTrigger）。OnCollision / OnTrigger はタイルマップごとに 1 回（相手はタイルマップのオブジェクト）。レイキャストもタイルに当たる。描くのは画面に見えるマスだけで、マスのふちを画面のピクセルにそろえる（すき間が出ない）。
- 座標は左上が (0, 0)、右が +X、下が +Y。画面ははじめ 480 × 360（プロジェクトの設定で変えられる。`Screen.Width / Height`）。回転は度で時計回り。
- 3D（`D 3` の行があるとき）: 右が +X、上が +Y、奥が +Z（左手系。2D と上下が反対）。回転は度で、z → x → y の順にまわす（`Transform.EulerAngles`）。`Transform.Rotation` は 2D の回転のままで、3D では z 軸のまわり。Position / Scale は `Vector3` で、`Vector2` とは暗黙に変換できる（2D のスクリプトもそのままコンパイルできる）。いちばん上の有効な Camera から見てかき、Light（最大 4 つ）はどこでも同じ向きから当たる光。Shape・Label は画面に重ねてかく（座標は 2D のまま）。物理と当たり判定は 2D と同じ計算を 3 次元にしたもの（軸にそろった箱と球。回転は効かない）で、重力は -Y の向き、`Grounded` は下（+Y の向き）から押し返されたとき。大きさの単位はだいたいメートル（2D の 900 px/s² のかわりに Gravity 20 くらい）。
- タイマー: `SetTimer(秒, 関数, くり返すか)`（C++ は `set_timer(秒, [this] { … }, true)`）で、あとで・くり返し関数を呼ぶ。返す番号で `ClearTimer` / `IsTimerActive` / `GetTimerRemaining`（止まっていれば -1）。そのオブジェクトが無効でも進み、Destroy されたとき・シーンが変わったときに消える。くり返しは 1 フレームに 1 回まで。
- Tween: `Tween.Move(obj, 先, 秒, Ease.OutBack)` / `Rotate` / `Scale` / `Color`（Shape・Sprite・Label の色）/ `Value(from, to, 秒, v => …)`（C++ は `Tween::move(obj, {x, y, z}, 秒, Ease::OutBack)`、`Tween::value(from, to, 秒, [this](float v) { … })`）で、値を秒数をかけてなめらかに変える。返す `TweenHandle` に `.Delay(秒).Loop(回数, yoyo).OnComplete(…)` と続けて書け、`Cancel()` / `IsActive` で止める・調べる。`Tween.Cancel(obj)` でそのオブジェクトの分を全部止める。変わり方（Ease）は Linear・In/Out/InOut の Quad と Cubic・InBack・OutBack・OutBounce・OutElastic。決まりごと: 動き始めるのは次のフレームから（待ち時間が終わったときの値から）。同じオブジェクトの同じ種類を作りなおすと前のものは止まる。対象が Destroy されたら止まる（Value は作ったスクリプトのオブジェクトが消えたら。シーンを切りかえても DontDestroyOnLoad したものは続く）。オブジェクトが無効でも進む。`Tween.Evaluate(ease, t)` で変わり方の値だけ使える。
- 音: コンテンツブラウザに WAV / MP3 / OGG（1 つ 2 MB まで）をインポートして、名前で鳴らす。`Audio.Play("名前", 音量, ピッチ)`（ピッチは速さ。2 で 1 オクターブ高い）・`Audio.PlayAt("名前", 位置)`（カメラから遠いほど小さく、左右にも分かれる）・`Audio.PlayMusic("名前", 音量, fade)`（BGM。くり返し鳴らし、前の BGM は fade 秒で小さくして止める。同じ BGM なら音量だけ変える。シーンを切りかえても続く）・`Audio.StopMusic(fade)`・`Audio.Music` / `MusicVolume`・`Audio.Length`・`Audio.StopAll`（C++ は `Audio::play` `play_at` `play_music` `stop_music` `music()` `music_volume()` / `set_music_volume` `length` `stop_all`）。ない名前はエラー（入っている名前を出す）。AudioSource コンポーネント: Clip・Volume・Pitch・Loop・PlayOnStart（有効になったときに鳴らす）・Spatial・MinDistance / MaxDistance と `Play()` / `Stop()` / `IsPlaying` / `PlayOneShot(名前, 音量)`。オブジェクトが無効になる・Destroy されると止まる。Spatial の音量はカメラ（3D はカメラの位置、2D は見ている所の真ん中）からの距離で、MinDistance まではそのまま、MaxDistance で 0 に向かってまっすぐ下がる。左右は 2D では横のずれ ÷ MaxDistance、3D ではカメラの右の向きとの内積で、±0.8 まで。同時に鳴るのは 32 まで（あふれたら BGM 以外の古いものを止める）。音の中身はエンジンに送らない（`SND` 行で名前と長さだけ）。
- イベント: `Event` / `Event<T>` / `Event<T1, T2>` / `Event<T1, T2, T3>`（C++ は `Event<Args...>`）を起きた側のフィールド（メンバー）にして、知りたい側が `ev += OnHit` / `ev.Add(this, …)`（C++ は `ev.add(this, &Hud::on_hit)` か `ev.add(this, [this](int v) { … })`）で登録し、起きた側が `ev.Invoke(…)`（`invoke`）で全員を呼ぶ。登録した順に呼び、呼んでいる途中で足したものは次の Invoke から、外したものはもう呼ばない。持ち主（C# は `Add(this, …)` の this か、メソッドやラムダの `this`。C++ は add の最初の引数）のオブジェクトが Destroy されたら自動で外れる（C++ の `add(fn)` は持ち主なしで、外すまで残る）。`Remove` / `RemoveAll(owner)` / `Clear` / `Count`（C++ は add の番号で `remove(id)`、`remove_all` `clear` `count()`）。
- インターフェース: C# は `interface`、C++ は純粋仮想関数だけのクラスを、スクリプトに `class Enemy : Behaviour, IDamageable`（`public Behaviour, public IDamageable`）で実装する。`GetComponent<IDamageable>()` / `GetComponents<T>()`（そのオブジェクトの全部）/ `FindAllOfType<T>()`（シーンの全部。Destroy されたものは入らない、無効なものは入る。並びはオブジェクトの順）でインターフェースや共通の親クラスでも探せる（C++ は `dynamic_cast`）。C++ でほかのファイルのクラスを使うときは、そのファイルに `#pragma once` を書いて `#include "IDamageable.cpp"` する（スクリプトは全部まとめて 1 回でコンパイルする）。
- レイキャスト: `Physics.Raycast(始点, 向き, 長さ, out hit, "レイヤー"…)`（C++ は `Physics::raycast(始点, 向き, 長さ, hit, {"Ground"})`）で、線に最初に当たった Collider を調べる。`hit` に `GameObject`・`Point`・`Normal`（当たった面の向き）・`Distance`。`Linecast(始点, 終点, …)` は 2 つの点で書く形。Trigger と、始点を中に含む Collider（自分）には当たらない。レイヤーを書かなければ全部のレイヤー。2D では Z を使わない。
- コリジョンのレイヤー: プロジェクトの設定で最大 16 個のレイヤーを作り、組ごとに「ぶつかる（押し返して OnCollision）」「重なるだけ（押し返さずに OnTrigger。Is Trigger と同じ）」「無視（何も起きない）」を決める。表に書いていない組はぶつかる。Collider のインスペクターでレイヤーを選ぶ。スクリプトからは `Collider.Layer = "Enemy"`（ないレイヤーはエラー）。
- カメラ: `Camera.Target`（追いかけるもの。インスペクターの Follow は名前で書く）・`Offset`・`Lag`（秒。0 ならぴったり、大きいほどゆっくり追いつく）。3D は `LookAtTarget` で相手を向く。2D のカメラは画面の真ん中に来る点で、`LimitBounds` と `BoundsMin` / `BoundsMax` で見える所をその四角の中にとどめる。`Camera.SwitchTo(カメラ, 秒)` で、そのカメラに切りかえる（秒をかけるとなめらかに移る。`Camera.Current` がいまのカメラ）。切りかえていなければ、いちばん上の有効なカメラ。2D はカメラがなければ前と同じ（画面がそのままワールド）。
- 2D の Shape・Label の「画面に固定」（`Screen`）: カメラが動いても画面の同じ所にかく（スコアなど）。座標は画面のピクセル。
- C++ で nullptr を使ってしまっても止まらないことがある（WebAssembly ではアドレス 0 の近くも読み書きできるため）。エンジンが見つけたまちがい（ないプレハブなど）はコンソールに出して止める。

## しくみ

```
エディタ（main.js）── シーンの文字列（toSceneText）──┐
                                                   ▼
          ┌ C++: cpp-compile-worker（clang = YoWASP）: scripts.cpp（スクリプトを #include）→ scripts.o
          │      + engine.o（前もってコンパイルしたエンジン）→ game.wasm → cpp-game-worker で動かす
コンパイル ┤
          └ C#:  csharp-game-worker（.NET browser-wasm の上の Roslyn）→ Scripts{n}.dll を読み込んで動かす

毎フレーム: メインスレッド ─ 入力 → Worker ─ エンジン（Engine.cs / engine.cpp）が 1 フレーム進める
                         ← 描く命令の列（＋ 6 フレームごとに「いまの様子」）
```

- エンジンは C#（`csharp/src/Engine.cs`）と C++（`cpp/engine.cpp`）で同じものを 2 つ書いてある。エディタからは同じ文字列の形でやりとりする。
- ゲームは Web Worker の中で動く。1 フレームの返事が 3 秒来なければ（無限ループなど）Worker ごと捨てて止める。
- C++ は再生のたびに新しい Worker を作る。C# はコンパイルと実行が同じ Worker（.NET を毎回読み込むと遅いので）で、止まったときだけ捨てて読み込み直す。
- コンパイルの結果は、スクリプトが変わっていなければ使い回す（2 回目からの ▶ は速い）。
- C++ のエンジン（`engine.cpp`、約 10 秒かかる）は `cpp/engine.o` に前もってコンパイルしてある。ブラウザは `cpp/engine.json` の鍵（clang のバージョン・オプション・`engine.h`・`engine.cpp` のハッシュ。`cpp/engine-key.js`）が合うときだけ使い、合わなければ自分で 1 回コンパイルする。毎回はスクリプトだけをコンパイルしてリンクする（2 秒ほど）。

### シーンの形（エディタ → エンジン）

タブ区切りの行。文字列の `\` `タブ` `改行` は `\\` `\t` `\n` にする。色は 0xRRGGBB の整数。

| 行 | 中身 |
| --- | --- |
| `D 次元` | 2 か 3（なければ 2） |
| `M 名前` | 再生を始めるシーン |
| `AN アンカー 伸ばす` | O 行のあと。アンカー（0 左上 / 1 上 / 2 右上 / 3 左 / 4 真ん中 / 5 右 / 6 左下 / 7 下 / 8 右下）と伸ばす（1 横 / 2 縦 / 3 両方）。親のないものだけ効く。x y はアンカーの点（画面の幅 × 0・0.5・1、高さ × 0・0.5・1。伸ばす向きは 0.5）からの位置。伸ばす向きの Shape・Sprite・Bar の幅（高さ）は 画面 + w。なければ 0 0（今までどおり） |
| `SCREEN 幅 高さ` | ゲーム画面の大きさ（なければ 480 360。64〜1920 にそろえる） |
| `N 名前 背景色 重力の倍率 KillZを使う KillZ プレイヤー ルール` | シーン（このあとの O 行がそのシーンのオブジェクト）。重力の倍率はなければ 1、KillZ を使うは 0 / 1。プレイヤー・ルールは Game Mode のプレハブの名前（シーンとプロジェクトの設定を合わせた結果。空なら出さない）。前の形の `G 背景色` だけでもよい（シーン「Main」1 つ） |
| `O id 名前 Tag 有効 x y 回転 sx sy z rx ry sz 親` | シーンのオブジェクト（このあとの行がそのコンポーネント）。id はシーンをまたいでかさならない。z〜sz は 3D 用（なくてもよい）。親は親の id（0 かなければ親なし）。親がいれば x〜sz は親から見た値。子は親より後ろに書く |
| `P …` | プレハブ（O と同じ形。名前で Instantiate する）。親がすぐ前のプレハブの中の id の P 行は、そのプレハブの子（名前では Instantiate できない。Instantiate するといっしょに新しい id で作られる） |
| `X 名前0 名前1 …` | コリジョンのレイヤーの名前（0 は Default） |
| `E 名前 軸 キー －のキー スティック` | 入力アクション（軸は 0 ボタン / 1 軸。キーは `Space,Z,PadA` のようにキーの名前をカンマでつなぐ。－のキーは軸の -1 側。スティックは 0 なし / 1 左スティックの左右 / 2 上下） |
| `Y a b 応答` | レイヤー a と b の組の応答（1 重なるだけ / 2 無視。書いていない組はぶつかる） |
| `Q 名前 w h` | 画像（並びの順番が IMAGE 命令の番号。画像の中身はエンジンに送らない。エディタと画面の側だけが持つ） |
| `SND 名前 秒` | 音（並びの順番が PLAY 命令の番号。音の中身はエンジンに送らない。秒は長さ） |
| `K 名前 画像 fps くり返す x y w h x y w h …` | アニメ（Q 行のあと。4 つずつがコマの範囲） |
| `S 形 w h 色 Order 画面` | Shape（形は 0 四角 / 1 円。画面は 1 で画面に固定） |
| `L 大きさ 色 Order そろえ 文字 画面` | Label（そろえは 0 左 / 1 中央） |
| `BN 押せる ふつう 乗った 押している 押せない` | Button（色は 4 つ。押せるは 0 / 1。同じオブジェクトの Shape か Sprite の形のところを押せる） |
| `BR 値 w h 中の色 後ろの色 向き Order 画面` | Bar（値は 0〜1。向きは 0 左から / 1 右から / 2 下から / 3 上から） |
| `I 画像 w h 色 Order 左右反転 上下反転 rx ry rw rh 画面` | Sprite（画像は名前。色は絵にかける色。rx〜rh は画像の中の使う範囲で、rw・rh が 0 なら全部） |
| `J アニメ Speed AutoPlay` | Flipbook（I 行のあと。snapshot では後ろに `いまのコマ 流れているか` が付く） |
| `U 画像 tw th 列 行 Order 当たり判定 レイヤー タイル` | Tilemap（画像は名前、tw th は 1 マスの大きさ。タイルは左上から行ごとに並べた番号を、続けて同じものを `番号*数` にまとめてカンマでつなぐ。`.` は空（-1）。例 `.*40,1*10,2`。snapshot ではいまのタイル） |
| `AU 音 音量 ピッチ くり返す 再生時に鳴らす Spatial min max` | AudioSource（音は名前。snapshot では後ろに `鳴っているか` が付く） |
| `PS` | PlayerStart（値はない） |
| `C 形 w h Trigger d レイヤー 摩擦` | Collider（d は 3D の奥行き。なければ 32。レイヤーは番号。摩擦はなければ 0） |
| `R vx vy 重力 跳ね返り vz 空気の抵抗` | Rigidbody（vz は 3D 用。空気の抵抗（Drag）はなければ 0） |
| `W 形 色` | Mesh（形は 0 箱 / 1 球 / 2 板 / 3 円柱。大きさ 1 が Scale 1） |
| `T 色 明るさ` | Light |
| `A 視野角 near far 追う相手 ox oy oz Lag 向く 範囲 minx miny maxx maxy 正投影 幅` | Camera（追う相手は名前、空なら追わない。範囲は 2D の LimitBounds。正投影と幅は 3D。なければ透視） |
| `B クラス名` / `F フィールド 値` | スクリプトと、インスペクターで変えたフィールドの値 |
| `V キー 値` | セーブの中身（再生を始めるときに渡す） |

再生中の様子（snapshot）は、`Z いまのシーン`、`H id 名前 有効 プレハブから 残す（DontDestroyOnLoad。いちばん上の先祖が残すなら 1） 親` の行の並び（ヒエラルキー。親の id で木にする）と、選んでいるオブジェクトの O〜F の行（すべてのフィールドの値つき）。

セーブが変わったフレームは、返事に `キー 値` の行（セーブの全部）が付く。エディタから書きかえるときは `{ type: 'save', op, key, value }`（op は s 書く / d 消す / c 全部消す）。
スクリプトの一覧（コンパイルのあと）は `B クラス名` と `F フィールド 型 初期値` の行。

### 値の書きかえ（パス）

インスペクターとシーンビューは、編集中も再生中も同じ「パス」で値を書きかえる（編集中は `project.js` の `setPath`、再生中はエンジンの `Set` / `gd_set`）。

`name` `tag` `active` / `tf.x` `tf.y` `tf.rot` `tf.sx` `tf.sy` / `shape.kind` `shape.w` `shape.h` `shape.color` `shape.order` /
`label.text` `label.size` `label.color` `label.order` `label.align` / `col.kind` `col.w` `col.h` `col.d` `col.trigger` `col.friction` /
`rb.vx` `rb.vy` `rb.vz` `rb.gravity` `rb.bounciness` `rb.drag` / `tf.z` `tf.rx` `tf.ry` `tf.sz` / `mesh.kind` `mesh.color` / `light.color` `light.intensity` / `cam.fov` `cam.near` `cam.far` `cam.ortho` `cam.owidth` /
`cam.follow` `cam.ox` `cam.oy` `cam.oz` `cam.lag` `cam.look` `cam.limit` `cam.minx` `cam.miny` `cam.maxx` `cam.maxy` / `shape.screen` `label.screen` `col.layer` /
`spr.image` `spr.w` `spr.h` `spr.color` `spr.order` `spr.flipx` `spr.flipy` `spr.rx` `spr.ry` `spr.rw` `spr.rh` `spr.screen` / `fb.anim` `fb.speed` `fb.auto`（`fb.anim` を変えると最初から流す）/ `tm.image` `tm.tw` `tm.th` `tm.order` `tm.solid` `tm.layer`（タイルそのものはスクリプトの SetTile。エディタではシーンビューで塗る）/ `au.clip` `au.volume` `au.pitch` `au.loop` `au.start` `au.spatial` `au.min` `au.max` / `B.<スクリプトの番号>.<フィールド>`

### 描く命令の形（エンジン → 画面）

Float32 の列（`workers/protocol.js`）。文字は (位置, 長さ) を Worker が文字列の番号に置きかえて送る。

| 命令 | 数 |
| --- | --- |
| 1 CLEAR | 色 |
| 2 RECT / 3 ELLIPSE | 中心 x y、幅、高さ、回転、色 |
| 4 TEXT | x y、大きさ、色、そろえ、文字 |
| 5 SOUND / 6 BEEP | 効果音の番号 / 周波数と秒 |
| 7 VIEW | 3D のはじめ（CLEAR のかわり）。背景色、カメラの x y z rx ry rz、視野角、near、far、正投影のとき画面の上半分に入る長さ（0 なら透視） |
| 8 LIGHT | rx ry rz、色、明るさ |
| 9 MESH | 形、x y z rx ry rz、sx sy sz、色 |
| 10 CAM2D | 2D でカメラがあるとき CLEAR のすぐあと。カメラが見ている所の左上 x y（このあとの命令は画面の座標になっている。シーンビューはこれで再生中の画面の位置を決める） |
| 11 IMAGE | 画像の番号、中心 x y、幅、高さ、回転、色、フラグ（1 左右反転 / 2 上下反転 / 4 ふちを画面のピクセルにそろえる。タイルマップのマス）、使う範囲 rx ry rw rh |
| 12 LINE | x1 y1 x2 y2、色（Debug.DrawLine・DrawBox の線。画面の座標） |
| 13 LINE3 | x1 y1 z1 x2 y2 z2、色（3D の Debug の線。ワールドの座標。VIEW のところでまとめて、ほかの形の手前にかく） |
| 15 PLAY | 声の番号、音の番号、音量、ピッチ、くり返す、左右（-1〜1）、fade（秒。0 より大きければ 0 から上げる。BGM） |
| 16 VOICE | 声の番号、音量、左右、ピッチ（鳴っている声を変える。距離で変わる音量など） |
| 17 STOP | 声の番号、fade（秒で小さくして止める） |
| 14 STATS | 出すか（Debug.ShowStats）、オブジェクトの数、スクリプトの ms、物理の ms（毎フレームいちばん最後。かくものではなく、Stat の表示に使う） |

2D でカメラがないときも、画面が揺れている（Camera.Shake）あいだは CAM2D が付く。

音は `runtime.js` の `Sounds` が鳴らす。`setClips`（`project.sounds` の順番）でデコードしておき、PLAY の音の番号で引く。デコードが終わる前の PLAY は終わってから鳴らす（くり返さない音は 0.3 秒より遅れたら鳴らさない）。一時停止で全部止まり（AudioContext の suspend）、ミュートは全体の音量を 0 にする。

画像は `runtime.js` の `setImages`（`project.images` の順番）で登録しておき、IMAGE 命令の番号で引く。色をかけた絵は（乗算してから元の形で切り抜いて）色ごとに作りおきする。ドット絵の画像は `imageSmoothingEnabled = false` でかく。
シーンビューも、シーンのデータから同じ命令を作って同じ関数（`runtime.js` の `render`）でかく。
3D のフレームは VIEW・LIGHT・MESH を WebGL のキャンバス（`render3d.js` の `Renderer3D`。自前のシェーダーで、ランバートの陰影だけ）にかき、そのほかの命令は上に重ねた透明な 2D キャンバスにかく。

## ファイル

```
index.html, style.css, main.js     エディタの画面と、全体の組み立て（状態・ヒエラルキー・下のパネル・コンソール・タブ・再生）
contentbrowser.js                  コンテンツブラウザ（フォルダの木・タイル・サムネイル・ドラッグ・右クリック）
search.js                          コンテンツブラウザの検索の書き方（type: tag: has: code: in: is: と OR・-）
project.js                         プロジェクトの形、シーンの文字列への書き出し、snapshot の読み取り、サンプルの読み込み
tree.js                            親子（木の並び・子孫・ワールドの位置 / 回転 / 大きさの計算。エンジンと同じ計算）
sceneview.js                       シーンビュー（選ぶ・動かす・大きさ・回転・視点）
sceneview3d.js                     3D のシーンビュー（視点を回す・矢印で動かす・選ぶ）
render3d.js                        3D の計算（回転・カメラ・レイの当たり）と WebGL でかく Renderer3D
inspector.js                       インスペクター
animeditor.js                      アニメの編集（インスペクターに出す。プレビュー・マス目で切る・コマの並び）
runtime.js                         入力・音・かく・言語ごとのコンパイル・再生（GameSession）
api.js                             「? API」タブ
cdn.js                             外部から読むもの（clang と WASI。バージョン固定）
workers/                           Web Worker（protocol.js、C++ のコンパイル、C++ のゲーム、C# のコンパイルとゲーム）
cpp/engine.h, engine.cpp           C++ のエンジンとスクリプトの API
cpp/engine.o, engine.json          engine.cpp をコンパイルしたもの（tools/engine/build.mjs で作る。CI が作り直す）
cpp/engine-key.js                  engine.o のオプションと鍵
csharp/src/                        C# 環境のソース（API の Api.cs、エンジンの Engine.cs、Roslyn の呼び出しの Lab.cs）
csharp/_framework/                 C# 環境のビルド結果（GitHub Actions がコミットする。手で触らない）
samples/<id>/                      サンプル（scene.json は両方の言語で共通。スクリプトは <クラス名>.cs / .cpp）
tools/samples/sounds.mjs           サンプル「sound」の WAV を合成して書き出す（node で動かす）
vendor/codemirror.js               CodeMirror 6 を1ファイルにしたもの（tools/editor/build.sh で作ってコミットする）
```

## サンプル

C++ 版と C# 版は同じ動き。

| id | 内容 |
| --- | --- |
| coin | はじめの一歩（Rigidbody で動かす・Trigger・Label にスコア） |
| platformer | ジャンプアクション（重力・Grounded・動く足場・ゴール。入力アクションの Move（軸）と Jump。ゲームパッドでも遊べる） |
| breakout | ブロック崩し（Bounciness・プレハブを並べる・スクリプトどうしの呼び出し） |
| shooter | シューティング（Instantiate で弾と敵・Destroy・だんだん難しく。入力アクションの Fire と Horizontal / Vertical） |
| walk3d | 3D のはじめの一歩（箱・球・板・円柱・カメラ・光。Transform.Forward で進む・LookAt で追いかけるカメラ・Distance でコインを拾う・2D の文字を重ねる） |
| jump3d | 3D ジャンプアクション（Rigidbody で重力・Grounded でジャンプ・壁・段差・エレベーターに乗る・Trigger でコインとゴール・跳ねる球・落ちたら LoadScene でやりなおし） |
| scroll | 横スクロール（カメラが Lag つきで追いかけ、範囲の中にとどまる・画面に固定したスコア・SetTimer で残り時間と 3 秒後のやりなおし・Raycast で敵が崖と壁で引き返す・レイヤー（Player と Item は重なるだけ、Enemy どうしは無視）・ゴールで Camera.SwitchTo） |
| sprites | スプライト（ドット絵はこのページのオリジナル。進む向きで FlipX・ダメージで Color を赤く点滅・1 枚のシート items.png から Region で切り出すアイテムと、画面に固定したライフのハート（減ると空のハートに Region を切りかえ）。scene.json の `images` に画像ファイルを書く） |
| flipbook | パラパラアニメ（ドット絵はこのページのオリジナル。1 枚のシートから、ひよこの待つ・歩く・跳ぶを状態で Play で切りかえる・回るコイン・くり返さない「キラッ」が終わったら IsPlaying で消す。scene.json の `anims` にアニメを書く。`grid: [w, h, 先, 数]` でマス目から、`frames` で範囲を直接） |
| tilemap | タイルマップ（タイルはこのページのオリジナル。90 × 23 マスの横に長いステージをカメラが追いかける。当たる地面・当たらない飾り・アイテムの 3 枚のタイルマップ。下から叩いたレンガを SetTile で壊し、？ブロックは使ったブロックに。足もとのコインやトゲは WorldToCell / GetTileAt で調べる。scene.json の `tm` に `map`（1 文字 1 マスの行の並び）と `legend`（文字 → タイルの番号）で書く） |
| parent | 親子（太陽のまわりを回る地球と、そのまわりを回る月は、空の「軌道」オブジェクトを回すだけ。戦車は本体の子の砲台を Z / X で回し、`Transform.Find("Turret/Barrel/Muzzle")` の砲口の WorldPosition から撃つ。荷物に触れると SetParent(Transform, false) で頭の上に乗せて運び、C で SetParent(null) して下ろす（見た目の位置はそのまま）。弾は子（Glow）付きのプレハブ） |
| ui | UI（タイトルのスタートボタン・HP の Bar・時間のスコア・右上の一時停止ボタン。一時停止とゲームオーバーは、子にボタンを乗せたパネルを Active で出し入れする。ボタンはどれも MenuButton スクリプトの `command` で動きを変える。ゲームオーバーのあとは一時停止ボタンを Interactable = false にする。アンカーで、画面の大きさを変えてもタイトル・ボタン・パネルは真ん中、一時停止ボタンは右上、プレイヤーは下につく。Tween で、題名は上から落ちてはね（OutBounce）、スタートボタンは大きく小さくをくり返し（Loop の yoyo）、HP のバーは Tween.Value でなめらかに減り、パネルは上からすべりこむ） |
| physics | 物理いろいろ（ふつうの床は Friction 0.8、氷は 0 で、←→ で加速するプレイヤーが氷の上ではすべる。触れている床を OnCollision / OnCollisionExit で覚えて「氷の上」などと出す（タグ `Ground` と `Ground.Ice` を HasTag("Ground") でまとめて調べる）。Drag でふわふわ落ちる葉っぱ（タグ `Item.Leaf`）を拾う。低重力ゾーンは OnTrigger で `Physics.GravityScale` を下げ、OnTriggerExit でもどす。穴に落ちるとシーンの Kill Z で消え、出しなおして Camera.Shake。C キーで当たり判定の箱・速さの線・数を Debug.Draw… で出す） |
| events | イベントとインターフェース（プレイヤーの `HealthChanged`（HP と最大 HP）・`Died`、敵の `Defeated`、箱の `Broken` を Hud が登録して、HP のバー・スコア・メッセージを変える。敵もプレイヤーの `Died` に登録してよろこぶ。倒された敵の登録は自動で外れ、画面の「Died を聞いているスクリプト」が減る。`IDamageable` をプレイヤー・敵・箱が実装し、トゲは `GetComponent<IDamageable>()`、ボムは `FindAllOfType<IDamageable>()` で相手のクラスを知らずにダメージを与える。やられたら 2 秒後に SetTimer でやりなおし） |
| sound | 音（音はこのページのオリジナル。`tools/samples/sounds.mjs` で合成した WAV。BGM を `PlayMusic` でくり返し、Z で止める・鳴らす、X で音量を変える。スペースでジャンプの音を `Rand.Range` でピッチを変えて鳴らす。コインは `PlayAt` で拾った場所から（右のコインは右から聞こえる）。ベルに触れるとベルの AudioSource を `Play`。噴水の AudioSource は Loop・再生時に鳴らす・Spatial で、近づくほど大きく聞こえる。scene.json の `sounds` に音のファイルを書く） |
| rooms | 部屋めぐり（シーンが 2 つ。プレイヤーもルールもシーンには置かず、Game Mode の設定から出す。扉には PlayerStart も付けてあり、`LoadScene(scene, door)` で向こうの扉から出てくる。旗に触れると `GameMode.StartName` が変わり、落ちて Kill Z で消えると Rules が `GameMode.Respawn()` で出しなおす。取ったコインは DontDestroyOnLoad の Rules が覚えている） |
| stages | ステージセレクト（シーンが 4 つ。LoadScene・DontDestroyOnLoad・Save でクリアを記録して次のステージを開く。↑↓ でセーブデータを 3 つ切りかえる（Save.Slot）。GameManager の unlockAll で全部開けるデバッグ） |

## ビルド（GitHub Actions）

- `csharp/src/` を変えて main 以外のブランチに push すると、`.github/workflows/game-dojo-csharp.yml` が `dotnet publish`（.NET 10、browser-wasm）をして `csharp/_framework/` をそのブランチにコミットする。失敗したときは `csharp/build-log.txt` がコミットされる。
- `cpp/engine.*` を変えて push すると、`.github/workflows/game-dojo-cpp-engine.yml` が `cpp/engine.o` と `engine.json` を作り直してコミットする（作り直す前でも、ブラウザが自分でコンパイルするので動く）。

手元で作るとき:

```sh
cd toys/game-dojo/csharp/src && dotnet publish -c Release -o /tmp/gamelab   # /tmp/gamelab/wwwroot/_framework/
cd toys/game-dojo/tools/engine && npm ci && node build.mjs                   # cpp/engine.o と engine.json
```

メモ:
- PDB（行番号の情報）は出さない。ブラウザ版 .NET では PDB を書く処理がスレッド待ちで止まるため。例外のスタックトレースはメソッド名まで。
- Worker では、.NET の読み込みが終わるまで `onmessage` を置かない（先に置くと .NET が起動の途中で止まる）。
- C# のスクリプトはコンパイルのたびに別の名前のアセンブリ（`Scripts1`, `Scripts2`, …）として読み込む（同じ名前だと古い型と混ざる）。

## ローカル確認

```sh
python3 -m http.server 8000
# http://localhost:8000/toys/game-dojo/ を開く
```

C++ のコンパイラ（約 100MB）は CDN（jsDelivr、だめなら unpkg）から読む。初回はそのぶん時間がかかる（2 回目からはブラウザのキャッシュ）。
