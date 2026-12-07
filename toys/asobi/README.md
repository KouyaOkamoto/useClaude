# 遊び大全（マルチプレイ基盤）

大きな画面の **親機**（タブレット / PC）を囲み、**スマホをコントローラ**にして遊ぶゲーム集の土台です。
サーバーは一切使いません（GitHub Pages の静的ファイルだけ）。端末どうしは同じローカルネットワーク（親機のテザリングなど）で、
WebRTC の DataChannel で直接つながります。接続情報（SDP）は **QR コードを読み合って** 交換します。

入っているゲームは **早撃ち勝負**（下の説明）。ほかに、動作確認用のサンプル（早押しボタン・みんなで動かす点・部品見本）と診断画面があります。

## 遊び方

1. 親機（タブレット / PC）で `toys/asobi/host.html` を開き、ゲームを選ぶ → ロビー
2. スマホの **標準カメラ** で、親機に出ている QR を読む → ブラウザで参加画面が開き、スマホに QR が出る
3. スマホの画面を **親機のカメラ** に向ける → つながる（次の人も同じ手順。親機には「次の人（N人目）」と出る）
4. 人数がそろったら親機で「ゲーム開始」

- 親機にカメラがないとき：受付の「テキストで交換」で、URL とスマホに出たテキストをコピー＆ペーストする
- スマホがスリープで切れても、枠はしばらく（既定 5 分）残ります。スマホに出る「接続が切れました」から親機の QR をもう一度読むと、**同じプレイヤーとして** 戻れます
  （ゲーム中は親機の「＋ 参加 / 再接続」で QR を出す）
- 一度開いた端末は、インターネットのないホットスポットでもページを開けます（Service Worker）

## 構成

### つながり方（スター型）

```
                 ┌──────────────── 親機（host.html） ────────────────┐
                 │  ゲームの状態の正（authoritative）・画面の描画       │
                 └──┬───────────────┬───────────────┬────────────────┘
        DataChannel │ ctrl / input  │               │      （最大 8 台。設定で変更可）
                    │               │               │
              ┌─────┴────┐    ┌─────┴────┐    ┌─────┴────┐
              │ スマホ 1 │    │ スマホ 2 │    │ スマホ N │   play.html（汎用コントローラ）
              └──────────┘    └──────────┘    └──────────┘   入力を送り、送られた画面を描くだけ

  ctrl  : 信頼性あり・順序保証（ロビー、ゲームのイベント、画面の定義、ping/pong）
  input : ordered:false, maxRetransmits:0（スティックなどの高頻度入力）
```

### レイヤー

```
 ┌───────────────────────────────────────────────────────────────────────────┐
 │ ゲーム        src/games/<id>/index.ts（親機） + controller.ts（任意）      │
 ├───────────────────────────────────────────────────────────────────────────┤
 │ ゲーム API    src/core/game/types.ts   ← 親機: GameRunner / スマホ: 汎用コントローラ │
 ├───────────────────────────────────────────────────────────────────────────┤
 │ セッション    src/core/session/  HostSession / ControllerSession           │
 │              枠・名前・色・入室順、再接続（token）、heartbeat、クロック補正 │
 ├───────────────────────────────────────────────────────────────────────────┤
 │ プロトコル    src/core/protocol/ 封筒 {v,t,seq,ts,p}・型・シリアライザ(JSON) │
 ├───────────────────────────────────────────────────────────────────────────┤
 │ Transport    src/core/transport/ WebRTCTransport / BroadcastChannelTransport │
 │              （テスト用 LoopbackTransport）                                │
 ├───────────────────────────────────────────────────────────────────────────┤
 │ シグナリング  src/core/signaling/ SignalingMethod（今は手動交換: QR / テキスト）│
 │              SDP の符号化（最小 SDP / deflate）、親機の受付ループ             │
 └───────────────────────────────────────────────────────────────────────────┘
```

各層はインターフェースで分けてあり、差し替えられます（例：Transport を変えてもセッション層以降はそのまま。
インターネットがあるときだけ使う公開リレーを足すなら `SignalingMethod` を実装する）。

### 接続の手順（手動シグナリング）

```
 親機                                                  スマホ
  │ カメラを起動（許可を取る → 実 IP の候補が出る）
  │ RTCPeerConnection を作り offer → ICE 収集の完了を待つ（trickle なし、3 秒で打ち切り）
  │ offer を最小 SDP に符号化し、QR に URL として表示
  │      play.html#o=M……（約 140 文字・QR version 7 前後）
  │ ───────────────────────── QR ─────────────────────────▶ 標準カメラ / ページ内カメラで読む
  │                                                       answer を作る → ICE 収集の完了を待つ
  │ ◀──────────────────────── QR ────────────────────────── answer（約 120 文字）を QR で表示
  │ カメラで読む（tag が今の offer と同じか確かめる）
  │ ════════════════ DataChannel が開く（ctrl / input）════════════════
  │ ◀── hello { token, name, build, protocol }
  │ ──▶ welcome { player, token } / ui / roster / ping …
  │ すぐ「次の人」用の offer を作る
```

- **最小 SDP（M 形式）**：ice-ufrag・ice-pwd・fingerprint（32 バイト）・候補（IP:port、mDNS 名は 16 バイト）だけを
  バイナリにして base64url。受け取った側で SDP を組み立て直す。mid が 0 でないなど最小にできない SDP は
  **D 形式**（不要な行を削った SDP を `CompressionStream('deflate-raw')` で圧縮）に自動で切り替える
- offer ごとに 16bit の **tag** を付け、answer はその tag を持つ。古い QR に答えたスマホは「もう一度読んで」と案内する

### ディレクトリ

```
toys/asobi/
  index.html host.html play.html avatar.html build/ sw.js   ビルド結果（GitHub Pages はこれを配信するだけ。コミットする）
  README.md
  app/                                          ソース（Vite + TypeScript）
    index.html host.html play.html              各ページの入口
    avatar.html                                 アバターの確認用ページ（全パーツ × 全表情・32px の見え方）
    sw-plugin.ts                                ビルド結果の一覧から sw.js を作る
    src/
      core/
        config.ts                               設定値（最大人数 8・枠の保持時間など）と URL パラメータ
        protocol/  messages.ts（型の唯一の定義） serializer.ts link.ts
        transport/ types.ts base.ts webrtc.ts broadcast.ts loopback.ts
        signaling/ types.ts sdp.ts rtc.ts manual.ts host-acceptor.ts
        session/   host-session.ts controller-session.ts player-state.ts clock.ts token-store.ts
        avatar/    parts.ts（パーツと色） schema.ts（データと正規化） render.ts（SVG）
        game/      types.ts                     ゲームモジュール API
        ui/        types.ts（宣言的 UI） qr.ts dom.ts
        util/      wakelock.ts device.ts（振動・全画面・向き） sound.ts sw.ts emitter.ts
        diagnostics.ts
      host/        親機アプリ（app.ts 画面遷移、join-panel.ts 参加受付、game-runner.ts、diagnostics.ts）
      play/        コントローラアプリ（app.ts、connect-view.ts、generic-controller.ts、avatar-editor.ts、diagnostics.ts）
      games/       registry.ts controllers.ts と、ゲーム1つにつき1ディレクトリ
        buzzer/ dots/ ui-gallery/                 動作確認用のサンプル
        quickdraw/  早撃ち勝負（index.ts 画面と進行、round.ts 1 回の判定、free-for-all.ts、tournament.ts、figures.ts 人影の SVG、settings.ts）
    test/          vitest（*.test.ts）と e2e.cjs（Playwright）
```

## 新しいゲームの追加手順

1. `app/src/games/<id>/index.ts` を作り、`GameModule` を `export default` する（ディレクトリを足すだけで一覧に出る）

```ts
import type { GameModule, HostGame, HostGameContext, GameInput } from "../../core/game/types";

class MyGame implements HostGame {
  private ctx!: HostGameContext;
  private turn = 0;

  init(ctx: HostGameContext) {
    this.ctx = ctx;
    ctx.root.textContent = "ゲーム画面（親機）";       // 親機の描画先（DOM でも canvas でも）
    this.sendUi();
  }

  // 手番の人だけ「ルーレットを回す」ボタン、ほかの人は待機画面
  private sendUi() {
    const cur = this.ctx.players()[this.turn % this.ctx.players().length];
    this.ctx.setUi("all", (p) => p.id === cur.id
      ? { key: "turn", body: [{ type: "button", id: "spin", label: "ルーレットを回す", size: "xl", tone: "primary" }] }
      : { key: "wait", body: [{ type: "wait", text: `${cur.name} さんの番` }] });
  }

  onInput({ player, event, hostAt }: GameInput) {
    // event: press / release / dpad / stick / submit / change。hostAt は押した瞬間（親機の時計に補正済み）
    if (event.kind === "press" && event.id === "spin") {
      this.turn++;
      this.sendUi();
      if (this.turn >= 10) this.ctx.end({ title: "おわり", ranking: this.ctx.players().map((p) => ({ player: p.id })) });
    }
  }

  onPlayerLeave(p, reason) { /* "disconnected"（戻るかも）/ "left" */ }
  onPlayerReturn(p) { /* 画面は基盤が送り直す */ }
  tick(dt: number) { /* 毎フレーム（秒） */ }
  dispose() { /* タイマーなどの後片付け */ }
}

const mod: GameModule = {
  meta: { id: "<id>", name: "なまえ", icon: "🎲", description: "説明", minPlayers: 2, maxPlayers: 6 },
  create: () => new MyGame(),
};
export default mod;
```

2. 宣言的 UI で足りなければ `app/src/games/<id>/controller.ts` に `CustomController` を書き、画面に
   `{ type: "custom", game: "<id>", props }` を置く（スマホ側で必要になったときだけ読み込まれる）。
   カスタム画面は `api.send(data)` → `HostGame.onCustom`、`ctx.sendCustom(target, data)` → `api.onMessage` でやりとりする。
   例：`src/games/ui-gallery/controller.ts`
3. `app/build.sh` でビルドしてコミットする

### 基盤が受け持つこと

- 画面遷移（ゲーム選択 → ロビー → ゲーム → 結果 → ロビー）、開始時の人数チェック（`minPlayers`〜`maxPlayers`）
- 参加・切断・再接続・退室。切断中に送った画面は、戻ったときに送り直す
- 途中参加：`meta.joinInProgress: true` なら `onPlayerJoin`。そうでなければその人は観戦（待機画面）になり、次のゲームから参加する
- 結果画面（`ctx.end({ ranking })` を親機と各スマホに表示）

### 宣言的 UI の部品

| type | 内容 | 送られるイベント |
| --- | --- | --- |
| `button` | ボタン。`size` m / l / xl / fill（画面いっぱい）、`tone`、`disabled`、`hold`、`haptic`（押したときの振動 ms か配列。0 で振動なし。既定 12） | `press`（`hold` なら `release` も）。pointerdown で送る（振動より先に送る） |
| `dpad` | 十字キー | `dpad`（up / down / left / right / none） |
| `stick` | アナログスティック（-1〜1）。`rate` Hz（既定 30） | `stick`（input チャネル。離したときの 0,0 は ctrl） |
| `choices` | 選択肢。`multi` で複数選択 | `submit`（単一）/ `change`（複数、値は配列） |
| `text` / `number` | テキスト / 数値の入力 | `submit` |
| `message` / `wait` | 文字 / 待機中のくるくる | — |
| `avatar` | プレイヤーのアバター。`player`（省くと自分）・`expression`・`size` s / m / l / xl・`label` | — |
| `row` / `column` | 並べる | — |
| `custom` | カスタムコントローラ画面（逃げ道） | 自由 |

`UiScreen` には `key`（同じ key の再送では入力中の値を残す）・`title`・`orientation`（合わないと回転の案内）・`accent`（色）を付けられる。

### アバターを使う

```ts
ctx.root.append(ctx.avatar(p, { size: 96, expression: "joy" }));     // 親機の DOM に（プレイヤー色つき）
const img = ctx.avatarImage(p, { size: 64 });                         // canvas 用（tick で描き直す）
if (img.complete) g.drawImage(img, x, y, 48, 48);
ctx.setUi(p, { body: [{ type: "avatar", expression: "sad", size: "l" }] });  // スマホに表情つきで
```

表情は `normal`（ふつう）/ `joy`（よろこび）/ `sad`（かなしみ）/ `surprised`（おどろき）。`p.avatar` はデータ（正規化済み）。
例：`games/buzzer`（1着を喜び顔に）、`games/dots`（canvas に描く）。結果画面の 1 位は基盤が喜び顔にする。

結果（`ctx.end`）には `winner`（大きく出す優勝者）と、各行の `rank`（同順位はゲームが決める）・`expression`（表情）も渡せる。
省くと、`ranking` の並び順が順位、1 位が喜び顔・ほかはふつうの顔になる。スマホには自分のアバターと「優勝！」/「N 位」が出る。

### 共通ユーティリティ

`core/util/` に、振動（`vibrate`）・全画面（`toggleFullscreen`）・向きの固定と案内（`orientationGuard`）・
Screen Wake Lock（`wakeLock`、親機とスマホの両方で自動）・効果音（`sound.play("ok")`。合成音つき。
iOS の自動再生制限は最初のタップで解除。`ok` / `ng` / `buzz` / `go` / `tick` / `win` / `join` / `leave` / `click` と、命中の電撃 `zap`・誤射 `miss`・反則 `foul`）がある。どれも非対応の環境では黙って何もしない。

## 早撃ち勝負

親機の画面に人影（シルエット）が出て、ランダムな時間の後に正体（**一般人** か **不審者**）が分かる（＝解禁）。
不審者をいちばん早くスマホのボタンで撃った人が +1。カウントダウンはなく、解禁の瞬間にはスマホに何も送らず音も鳴らさない。

- 1 回につき 1 人 1 発。一般人を撃つ（誤射）・解禁前に撃つ（フライング）と -1 で、その回は撃てない（スマホに「誤射！」「フライング！」）
- 一般人は一定時間で退場し、次の人影が出る。不審者が出るまで 1 回は続く。不審者が一定時間撃たれなければ逃げられて得点なし
- 全員が誤射・フライングで撃てなくなったら、その時点の減点だけで回が終わる。不審者が撃たれたら全員の入力を締め切る
- **全員一緒**：既定 3 回の合計で 1 位が 1 人なら優勝。1 位が並んだら、その人たちだけで 1 回の再戦（再戦の点だけで比べる）。決まるまで繰り返す。出ない人は観戦画面
- **トーナメント（1 対 1）**：対戦表はランダム＋親機で 2 つの枠をタップして入れ替え。2 の累乗でなければ上のシードが不戦勝。
  1 試合 3 回で点の多い方が勝ち、同点はサドンデス（1 回ずつ、差がつくまで）。3 位決定戦はなく、同じ回戦で負けた人は同じ順位。
  観戦中のスマホには、誰の試合か・自分の次の試合まであと何試合かが出る
- 設定（親機のゲームの最初の画面。端末に保存）：解禁までの待ち 1.5〜5 秒、一般人の確率 40%、一般人の退場 1.5 秒、不審者が逃げるまで 3 秒、回数 3 回、トーナメントの不戦敗まで 60 秒

**判定のしくみ**（`games/quickdraw/round.ts`。DOM を使わないので単体テストできる）

- 撃った時刻は、スマホが押した瞬間（pointerdown の `event.timeStamp`）を時計合わせで親機の時計に直したもの（`GameInput.hostAt`）。
  親機は人影の出現・解禁・退場を描いた時刻（requestAnimationFrame の時刻）で記録し、撃った時刻がどの区間に当たるかで判定する。届いた順ではない
- 最初の命中が届いてから **猶予**（参加者の RTT の最大 + 50ms、100〜300ms）だけ待ってから勝者を決める。その間に届いた、より早く押した命中が勝つ
- 1ms 未満の差は同着で、両方 +1。回を始める前に、撃つ人全員の時計合わせが済むのを待つ（最大 5 秒）
- 反応時間（解禁から押すまでの ms）を回の結果に出す。画面の表示の遅れ（親機のディスプレイ・描画）も含むので、絶対値は実際の反応より少し大きい。比べるのには使える
- 人影は一般人と不審者で同じ形（`figures.ts`）。見分ける特徴（明るい服と帽子・買い物袋 / 黒いフードと目元のマスク・お金の袋）は解禁で初めて描く

**切断**：全員一緒では、切断した人はその回だけ不参加になり、戻れば次の回から参加する。トーナメントで試合中の人が切断すると、
その回を無かったことにして一時停止し、設定の時間内に戻れば同じ回からやり直す。戻らなければ不戦敗（親機の「手動で判定」でも決められる）。
退出（「退出する」）した人は、その場で不戦敗。

## アバター

コントローラで作る、パーツを選んで組み合わせる似顔絵。絵柄はすべてこのリポジトリ用の単純な図形（円・弧・角丸など）。

- **データ**：パーツの ID と色の番号だけの小さな JSON（画像は持たない）。プレイヤー色は含めず、描くときに渡す（服・背景・枠の色）
  `{"v":1,"face":2,"skin":1,"hair":5,"hairColor":3,"eyes":4,"brows":1,"mouth":2,"acc":0,"accColor":0}`
- **正規化**（`normalizeAvatar`）：どんな入力でも表示できるアバターにする。壊れた JSON・オブジェクトでない → 既定のアバター。
  欠けた項目・範囲外や整数でない ID → その項目だけ既定値。知らない項目は捨てる。版のないものは版 1、新しすぎる版は知っている項目だけ使う。
  親機は受け取ったアバターを必ずこれに通し、スマホも保存したものを読むときに通す
- **描画**：`renderAvatar(data, { size, expression, color })`（`core/avatar/render.ts`）。親機・スマホ・確認用ページで共通
- **流れ**：スマホの localStorage（`asobi.avatar`。保存スロットは 1 つ。タブ分割モードでは sessionStorage）→
  参加時に `hello.avatar` で送る → 親機が正規化して `PlayerView.avatar` として全員に配る（`roster`）。
  ロビーで変えるたびに `avatar` メッセージで送り、親機の一覧にすぐ出る。ゲーム中・結果画面の間に届いた変更は親機が無視し、
  ロビーに戻ったときにスマホが送り直す。再接続では、スマホのアバター（無ければ親機が覚えているもの）を使う
- **編集できるとき**：参加前（接続画面の「アバターと名前を変える」）と、ロビーにいる間（「アバターと名前を変える」・メニュー）。
  初めての人はランダムなアバターですぐ参加し、参加するとロビーで編集画面が開く（QR の受付を止めないため）
- 3D 化はデータの形を変えずに描画だけ差し替えられるようにしてある（`renderAvatar` の口は同じまま）

### 新しいパーツを足す手順

1. `app/src/core/avatar/parts.ts` の該当する配列（`FACES` / `HAIRS` / `EYES` / `BROWS` / `MOUTHS` / `ACCESSORIES`、色は `SKIN_COLORS` / `HAIR_COLORS` / `ACC_COLORS`）の**末尾に**追記する。
   配列の位置がそのまま保存データの ID なので、途中に挟む・並べ替える・消すのは禁止（保存済みのアバターの見た目が変わる）。
   使わなくなったパーツは `hidden: true` にして選択肢から隠す
2. 座標は viewBox `0 0 100 100`。頭の中心 (50, 46)・目 y=48（x=40 / 60）・眉 y=39・口 y=62。
   丸い枠（半径 50）からはみ出さないように描く。色は `c.hair` / `c.hairShade` / `c.acc` などを使う（直接の色はなるべく使わない）
3. 表情はレンダラが目・眉・口を共通のやり方で変える（よろこび：目を ^ に・口を開く、かなしみ：眉の内側を上げる・涙、おどろき：目を大きく・口を o に）。
   新しい目や眉もそのまま表情に対応する
4. `npm test`（全パーツ × 全表情で SVG が壊れないか・種類の数）と、`npm run dev` で `avatar.html` を開いて
   全表情・32px での見え方を確かめる
5. 項目そのもの（例：鼻）を足すときは、`schema.ts` の `AvatarData` と `AVATAR_FIELDS`・`DEFAULT_AVATAR` に足し、`render.ts` で描く。
   足すだけなら古いデータは既定値で埋まる。項目の意味を変えるときは `AVATAR_VERSION` を上げて `MIGRATIONS` に変換を書く

## 開発

```sh
cd toys/asobi/app
npm ci
npm run dev          # http://localhost:5173/ （親機は /host.html、コントローラは /play.html）
npm run dev:https    # 実機から LAN で開くとき（自己署名の HTTPS。カメラと Wake Lock に HTTPS が要る）
npm test             # vitest（プロトコル・SDP の符号化と復元・セッションの状態遷移など）
./build.sh           # ビルドして toys/asobi/ 直下に配置（コミットする）
node test/e2e.cjs    # ビルド結果をブラウザで確かめる（--dist で app/dist を使う。ONLY=webrtc などで一部だけ）
```

### タブ分割モード（同じ PC だけで試す）

`?t=bc` を付けると、WebRTC の代わりに BroadcastChannel で、同じブラウザのタブどうしがつながる（QR は不要）。

- 親機：`host.html?t=bc`、コントローラ：`play.html?t=bc`（いくつでも開ける）
- `index.html` の「開発用」から、親機＋コントローラ3つをまとめて開ける
- 部屋を分けるときは `&room=名前`
- token はタブごとに sessionStorage に置く（タブを再読み込みすると同じプレイヤーに戻る）

### URL パラメータ

| パラメータ | 意味 | 既定 |
| --- | --- | --- |
| `t=bc` | タブ分割モード | WebRTC |
| `room=` | タブ分割モードの部屋 | `dev` |
| `max=` | 最大人数 | 8 |
| `hold=` | 切断後に枠を残す秒数 | 300 |
| `hbto=` | この秒数 ping/pong が途絶えたら切断とみなす | 5 |
| `ice=` | ICE 収集を待つ上限（ms） | 3000 |

## 既知の制約

- **mDNS**：ブラウザは host candidate の IP を `xxx.local` で隠す。テザリングでは mDNS の名前解決ができず、つながらないことがある。
  対策として、親機はカメラを許可してから offer を作る（許可済みのページでは実 IP が出る）。片方が実 IP なら、
  もう片方が mDNS でも通信は始められることが多い。つながらないときは、スマホの接続画面の
  「カメラ許可を取ってから接続する」をオンにするか、ページ内の「QR を読む」を使う（どちらも実 IP が出る）
- **カメラのない親機**（PC など）は mDNS の候補しか出ないことがある（テキスト交換でも同じ）。診断画面に ⚠ が出る
- **端末どうしの通信を禁止するホットスポット**（クライアント分離）では、どうやってもつながらない
- **STUN / TURN は使わない**（`iceServers: []`）。同じネットワークにいない端末とはつながらない
- 再接続には毎回 QR の読み直しが要る（サーバーがないため、親機から呼び戻せない）
- iOS Safari：振動（Vibration API）・画面の向きの固定は非対応。BarcodeDetector がないので QR は jsQR で読む。
  画面がロックされたりタブを離れると、ほぼ確実に通信が切れる（戻ったら再接続）
- 親機を再読み込みすると、全員の枠が消える（状態は親機のメモリにだけある）
- クロック補正の精度は「最小 RTT の半分」程度（Wi‑Fi の省電力で数十 ms ぶれることがある）。早押しの判定は補正ありを既定にしている
- Service Worker：一度オンラインで開いた端末だけがオフラインで使える。自動テスト（headless Chromium）では、まれに SW がページの読み込みを受け持たないことがあった（原因は未特定。実機で要確認）。ページを更新したら、親機とスマホの両方を再読み込みしないと版の違いの警告が出ることがある

## 実機確認チェックリスト

親機とスマホの組み合わせごとに確認する。診断画面（親機の「診断」、スマホのメニュー →「診断」）で、
候補の種類（mDNS / IPv4）・使っている組・RTT を記録しておくと原因を追いやすい。

### 接続

- [ ] Android（Chrome）のテザリング親機 ＋ Android スマホ：標準カメラで QR → 参加 → 親機のカメラで読む → つながる
- [ ] Android テザリング親機 ＋ iPhone（Safari）：同上（iPhone の標準カメラで URL が開くか）
- [ ] iPad / iPhone のインターネット共有を親機に（iPad が親機）＋ Android / iPhone
- [ ] PC（カメラあり）の Wi‑Fi に全員がつながった状態
- [ ] 親機の候補が「host/IPv4」になっているか（mDNS だけなら ⚠。カメラ許可の状態を確認）
- [ ] スマホの候補が mDNS のままでもつながるか。つながらなければ「カメラ許可を取ってから接続する」で改善するか
- [ ] 親機にカメラがない場合のテキスト交換
- [ ] 2人目以降も同じ手順で順に入れる（親機の「次の人（N人目）」の表示が合っている）
- [ ] 古い QR に答えた（2人が同じ QR を読んだ）とき、「もう一度読んで」と出て、読み直せば入れる
- [ ] 6 人同時接続（RTT・受信レートが落ちないか。診断画面で確認）
- [ ] 8 人（最大）で 9 人目が「満員」と断られる

### 切断と再接続

- [ ] スマホの画面ロック → 数十秒後に解除：親機で「切断中（あと m:ss）」になり、スマホに「接続が切れました」が出る
- [ ] そのまま親機の QR を読み直すと、同じ名前・色・番号で戻る（ゲーム中ならゲームの画面に戻る）
- [ ] タブを切り替えて戻る / ブラウザをバックグラウンドにして戻る
- [ ] スマホのページを再読み込み → QR を読み直して同じプレイヤーで戻る
- [ ] 保持時間（既定 5 分）を過ぎると枠が消え、読み直すと新しいプレイヤーになる
- [ ] 親機のスリープ抑止（Wake Lock）が効いている（診断画面で on）。スマホも接続中は画面が消えない
- [ ] メニューの「退出する」で枠が空く

### 入力と表示

- [ ] 早押し：補正あり / なしで判定を比べる。「受信を遅らせる（実験）」で遅らせた人が、補正ありなら不利にならない
- [ ] 早押し：合図の前に押すとフライング
- [ ] みんなで動かす点：6 人で同時に動かして、受信/秒（約 30）・最大の間隔・順序入替を確認
- [ ] 部品見本：全部品（ボタン・長押し・十字キー・スティック・選択・テキスト・数値・カスタム画面）が動く
- [ ] 部品見本の「手番」：手番の人だけボタンが出て、押すと次の人に移る
- [ ] 振動（Android）、効果音（最初のタップの後に鳴る。iOS も）
- [ ] 全画面・画面の向きの案内

### アバター

- [ ] 初めての端末：QR を読むとすぐ参加でき、ロビーで編集画面が開く
- [ ] 片手・縦画面で、タブの切り替え・パーツ選び・色選び・「できた」まで親指が届く（小さい画面の iPhone SE などでも）
- [ ] 「ランダム」「元に戻す」（何回か続けて戻せる）
- [ ] 名前の入力（日本語入力の確定・キーボードを閉じたとき）
- [ ] ロビーで変えると、親機の一覧にすぐ（1 秒以内に）出る。ほかのスマホのロビーの一覧にも出る
- [ ] ゲーム中は編集できない（メニューに出ない）。結果 → ロビーに戻ると、また編集できる
- [ ] スマホのスリープ・再読み込み → 再接続後も同じアバター。次に開いたときも保存したアバター
- [ ] 参加前に接続画面で作ったアバターで参加できる
- [ ] 親機の 32px 前後の表示（ゲーム中の上部バー）で、誰か見分けられる
- [ ] 早押しで 1 着の人のスマホに喜び顔、結果画面で 1 位が喜び顔

### 早撃ち勝負

- [ ] 反応時間の妥当性：同じ人が何回か撃って、表示される ms がふつうの反応（200〜400ms 前後＋画面の遅れ）になっているか。極端に小さい・負の値が出ないか
- [ ] 反応時間の公平さ：親機から遠い・電波の弱いスマホ（RTT が大きい）が、同じくらいの速さで押したときに不利にならないか（診断画面で RTT を見ながら）
- [ ] 6 人で全員一緒：6 台が同時に撃っても取りこぼしがなく、回の結果に全員分が出る。誤射・フライングの人のボタンが無効になる
- [ ] 解禁の瞬間にスマホが何も変わらない（音・振動・画面）。人影の形から正体が分からない
- [ ] 撃つボタンが画面いっぱいで、押した瞬間に振動する（Android）。命中・誤射・反則の音が親機から鳴る
- [ ] 親機から 3〜4m 離れて、一般人と不審者が一目で見分けられる
- [ ] 1 位が並んだときの再戦（観戦画面）、トーナメントのシード・サドンデス・観戦画面の「次の試合まで」
- [ ] トーナメントで試合中のスマホをスリープ → 一時停止して残り秒数が出る → 戻ると再開 / 戻らなければ不戦敗

### オフライン

- [ ] 一度オンラインで親機とスマホのページを開いておき、回線のないホットスポットで開き直せる
