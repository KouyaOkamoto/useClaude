# models/ — 再利用できる 3D モデル

おもちゃから読み込んで使う 3D モデル置き場です。画像やモデルファイルは使わず、
three.js のコードで形を組み立てます（面取りした箱などの凸多面体を重ねて作る）。
見た目は `toys/model-viewer/`（モデル鑑賞）で確認できます。

| ファイル | 中身 |
| --- | --- |
| `index.js` | モデルの一覧。モデル鑑賞はここを読む |
| `kit.js` | 形を作る小道具（`cbox` 面取り箱、`shell` 曲面の殻（`clip` で継ぎ目ごとの板に切れる）、`hull`、`cyl`、`lathe`、`joint`、`decal`、`vents` など） |
| `greeble.js` | 細部の部品（放熱器・浮いた板・点検口・センサー・小型ノズル・配管・蛇腹・ボルト列）と、光線で装甲の表面を探して部品を貼る `stick` |
| `paint.js` | 機械向けの塗装（汚れ・角の塗装ハゲ・パネルライン）と噴射炎のマテリアル |
| `strider.js` | STRIDER — 中量二脚の人型兵器（全高およそ 9 m）。第一号として当時のまま残している |
| `strider-mk2.js` | STRIDER Mk-II — STRIDER の改良型。塗装の質感、作り込んだ造形、歩行と射撃 |
| `mech.js` | 人型機械に共通の部品と動き（ノズル・噴射の粒子・油圧シリンダー・手・脚の IK・腕を伸ばす IK・たわむケーブル・砂ぼこり・ホバー移動）。KESTREL から使用 |
| `biped.js` | 二脚の機体に共通の動き（ホバー移動・QB・BD・歩行・射撃とリロード・2 段斬り）。機体ごとの形（`build`）と数値を渡して使う |
| `kestrel.js` | KESTREL — 軽量二脚・高機動型。浮いて滑るホバー移動とクイックブースト、バッテリー交換式のパルスガン |
| `goshawk.js` | GOSHAWK — 中量二脚・汎用型。KESTREL と同じ動きで、見た目を作り込んだ機体（ガラスのバイザー、浮いた部品なし） |
| `aquila.js` | AQUILA — 中量二脚・強襲型。設計図（三面図と部品表）から起こした機体。板を継ぎ目で組んだ殻、前へ尖る胸の楔と低く鋭い頭、後ろへ流れる V 字の翼と盾、鉤爪の脚、ロングバレルのショットガン 2 丁 |

## 使い方

ページに three.js の import map を置く（`three` と `three/addons/` を同じ版で）。

```html
<script type="importmap">
  { "imports": {
      "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js",
      "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/" } }
</script>
```

```js
import { createStrider } from "../../models/strider.js";

const robot = createStrider({ palette: "gunmetal" }); // gunmetal / desert / arctic / crimson / olive
scene.add(robot.object);          // 足の裏が y = 0、正面が +z、単位はメートル

// 毎フレーム（待機モーション・噴射炎のゆらぎ）
robot.update(time, dt);

robot.setBoost(true);             // 背中と脚のブースターを噴かす
robot.setBlade(true);             // 左腕のブレードを出す
robot.setIdle(false);             // 待機モーションを止める
robot.setPalette("arctic");       // 塗装を変える

// 関節を直接動かす（userData.base が既定の姿勢）
robot.joints.head.rotation.y = 0.5;
```

関節の名前: `pelvis` `waist` `chest` `neck` `head`、
`hipL/R` `kneeL/R` `ankleL/R`、`shoulderL/R` `upperArmL/R` `elbowL/R` `wristL/R`、
`rifle` `missileMount` `missilePod` `radar` `backpack`（L が機体の左 = +x）。

モデル鑑賞の「GLB で保存」で .glb に書き出せるので、three.js 以外でも使えます
（汚れのシェーダーと噴射炎は書き出されません）。

### STRIDER Mk-II

```js
import { createStriderMk2 } from "../../models/strider-mk2.js";

const robot = createStriderMk2({ palette: "gunmetal" }); // 上の 5 色 + night
robot.setWalk(true);   // その場で歩く。足首は IK で地面に置くので滑らない
robot.speed;           // 歩いて前へ進む速さ (m/s)。床を後ろへ流すときに使う
robot.setFire(true);   // ライフルを撃つ（反動・発射炎・薬莢、肩のミサイルのふたが開く）
robot.setBoost(true);  // ブースト。背中の装甲と翼が開く
```

STRIDER の関節に加えて `toeL/R`（つま先）、`skirtL/R`（腰の側面装甲）、`gunBody`（反動で下がる銃本体）、
`podHatch`、`radarDish` がある。

### KESTREL（ホバー移動）

```js
import { createKestrel } from "../../models/kestrel.js";

const robot = createKestrel({ palette: "falcon" }); // falcon / navy / graphite / sand / black
scene.add(robot.object);
robot.setHover(true);        // 浮く（足裏・背中のノズルが噴き、地面が照らされ砂ぼこりが舞う）
robot.steer(x, z);           // 進みたい向き（object の座標、長さ 0..1 で速さの割合）。毎フレーム呼ぶ
robot.quickBoost(x, z);      // その向きへ一瞬で飛ぶ（噴く向きのノズルだけ強く光り、背中から光の軌跡が伸びる）
robot.position;              // 今の位置（object の座標）。カメラを追従させるときに使う
robot.velocity; robot.heading;
robot.setBoostDash(on);      // ブーストダッシュ（押している間 true）。背中を全開にして速く飛び、高度も保つ
robot.boostDashing;          // ブーストダッシュの強さ (0..1)
robot.setLift(rise, hold);   // 上下: rise = 上昇、hold = 高度を保つ（押している間 true）。どちらも false なら降りる
robot.altitude; robot.climbRate; // 地面からの高さ (m) と上下の速さ (m/s)
robot.setSparks(false);      // 噴射の火花を止める（光る粒は出たまま）。損傷の演出に火花を取っておきたいとき用
robot.slash();               // レーザーブレードで斬る。振っている間にもう一度呼ぶと 2 段目につなぐ
robot.slashing;              // 斬っている最中か
robot.setBlade(true);        // ブレードを出しっぱなしにする（眺める用）
robot.reload();              // 左手で銃のバッテリーを抜いて捨て、腰の予備を差し込む（約 2 秒）
robot.ammo; robot.clip;      // 残り弾数 / 1 本のバッテリーで撃てる数（撃ち切ると自動でリロード）
robot.shake;                 // クイックブースト直後に大きく、すぐ 0 へ。カメラを揺らすのに使う
robot.dash;                  // クイックブーストの残り (1 → 0)。画角を広げるなどカメラの演出に使う
robot.arena;                 // 動き回れる広さ（中心からの半径 70 m）
```

機体は `robot.object` の中で動く（`object` 自体は動かない）。加速すると前のめりに、横へ曲がると内側へ傾く。
ふだんは最高 26 m/s。広場から出ないよう、中心から 70 m で押し戻す。歩行（`setWalk`）と射撃（`setFire`、光弾）もある。
クイックブーストは 0.16 秒だけ 80 m/s で一直線に飛び、その後 0.4 秒ほど操作がほとんど効かないまま滑って減速する。
ばねで体が大きく傾いてひねられ、脚が遅れてついてきて、噴いたノズルから光の粒と火花がはじけ、砂ぼこりと背中の噴射の軌跡が出る。
ふだんのホバー中も、各ノズルから少しだけ光の粒と火花が出る（`mech.js` の `createExhaust` と `nozzleExits`）。
光る粒は芯のある小さい粒で、冷えながら縮んで消える。火花は速さの向きに伸びた太さ数ピクセルの板（画面に向けて張る）。
上昇は最高 14 m/s、高さ 45 m まで。落ちている最中に上昇すると、すぐには上がらず、
腿を上げて膝を深く曲げ、足のノズルを全開にして落ちる勢いを打ち消し、一瞬ためてから上昇に変わる。
着地の勢いに応じて沈み込み、砂ぼこりと足裏からの火花が出る。空中でクイックブーストすると上下の勢いはほとんど消える。
ブーストダッシュ（BD）は押している間ずっと最高 46 m/s で飛び続ける（向きの入力がなければ前へ、曲がりはゆるやか）。
点火の瞬間に一気に加速し、背中から粒がはじける。やめると急には止まらず、惰性で滑りながらふだんの速さへ戻る。
クイックブーストは瞬間的な回避、ブーストダッシュは接近や移動に使う想定。
近接攻撃は左腕のレーザーブレード（前腕の外側の発振器から刃が伸びる。光るのは刃だけ）。
1 段目は左上から右下へ袈裟に、2 段目は右から左へ横に払う。振るたびに前へクイックブーストで踏み込み（浮いていないときは上体だけ突っ込む）、
刃の根元と先を結んだ扇形の跡（`mech.js` の `createSwordTrail`）が一瞬残る。リロード中は斬らない。
動きはメリハリ重視: ゆっくり溜めてほぼ止まる → 一瞬で振り抜く → いちばん速いところでヒットストップ（0.065 秒、時間を 5% に落として画面を揺らす）
→ 少し行き過ぎて戻る → ゆっくり構えを解く。関節は腰 → 肩 → 肘 → 手首の順に少しずつ遅れて動き、最後に手首で刃が返る。
振り始めに肩・腰のスラスターを短く噴き、構えを解く間はブレードの放熱フィンから排気が出る。
刃の跡は刃先の速さで太さと明るさが変わり、振り抜きの最速区間でいちばん太く明るい。
速さや飛び方は `createHoverDrive({ maxSpeed, accel, arena, dashSpeed, bdSpeed, bdAccel, bdTurn, climb, climbAccel, brakeAccel, gravity, fallMax, ceiling })` で決める。軌跡は `mech.js` の `createTrail`。

銃は背中の発電機からケーブルで電気をもらう設定で、首・腰・股・膝・肘の配線も外に出している。
ケーブルは `mech.js` の `makeCable(M, list, root, a, b, opts)` で2点をつなぎ、毎フレーム `updateCables(list)` で
関節の動きに合わせてたわませる。銃そのものは光らせていない（光るのは発射の瞬間の閃光と弾だけ）。

### GOSHAWK（見た目を作り込んだ中量機）

```js
import { createGoshawk } from "../../models/goshawk.js";
const robot = createGoshawk({ palette: "gunmetal" }); // gunmetal / arctic / olive / crimson
```

操作と API は KESTREL と同じ（どちらも `biped.js` の `createBiped` で動く）。KESTREL より一回り厚い装甲で、少し重い
（最高 23 m/s、QB 72 m/s、BD 42 m/s）。見た目で気をつけたこと:

- 頭は、傾けたガラスのバイザー（`MeshPhysicalMaterial` の透明な板。周りの光が映り込み、奥が透けて見える）の奥に、
  2 眼のカメラ（筒・締め付けの輪・絞り・レンズ・瞳）と測距センサーが並ぶ。カメラは待機中に別々に見回し、絞りが動き、撃つときは正面へ寄る
- 装甲は必ず芯の骨組みに食い込ませて付ける。細部（色の線・ボルト・スリット）は付ける板の上に子として置き、面から浮かないようにする
- 背中の推進器や肩の装甲も、取り付け台を胸や肩の軸に食い込ませる

### AQUILA（設計図から起こした強襲機）

```js
import { createAquila } from "../../models/aquila.js";
const robot = createAquila({ palette: "hero" }); // hero / knight / crimson / azure
```

先にメカデザインシート（三面図・部品表）で形を決めてから作った最初の機体。操作と API は KESTREL と同じ。
第1版は箱を積んだ地上の重量機になったので、第2版で次の原則に沿って作り直した:
重さは肩・胸・背中に集めて腰を細く絞り、脚は先を尖らせる。装甲の端は前で尖って後ろへ流れる。
細い紺の骨格に白い曲面の殻を被せ、殻と殻の間に隙間を残す。

- 首はない。胸は前へ突き出す楔で、先端は鷲のくちばしのように少し下へ曲がる。頭は楔の上の前寄りにある低く鋭い形で、庇の下の暗いバイザーに目が 2 つある。胸の上の板は左右に分かれていて、その間の溝に頭が収まり、溝の底の旋回リングの上で左右・上下に振れる
- 膝を曲げて腰を落とした前傾姿勢が基本。腿は短く（1.9 m）、すねは長い（3.0 m）。すねは横から見て裾の広がった三角の刃で、後ろの角が蹴爪になる。足は前へ伸びる鉤爪（平らな足裏はない）
- 上体と腰のあいだの関節は紺の外装の下に隠しているが、中には回転軸があり腰をひねれる
- 背中の V 字の翼は後ろへ大きく流れる刃で、ダッシュやホバーのときに開く。翼の下からメインブースター 2 基が後ろ下へ大きく突き出す。左肩だけ後ろへ流れる盾
- 殻は `kit.js` の `shell` で作る。側面の輪郭を押し出し、場所ごとに厚みを変える（`width`）。殻はその部位の関節の向きを打ち消した入れ物に置くので、構えたときの向きで輪郭を書ける
- 模様（パネルラインや縞）は描かない。細部は部品の組み方で出す: 1 つの輪郭を継ぎ目で何枚かの板に切り（`shell` の `clip`）、少し薄い暗い芯の上に並べる。板どうしの隙間から芯が見え、重なる板は一段浮かせる
- 細部は貼り付けず、装甲そのものを分割して作る。`plated` の `fins` で装甲板の一区画を放熱フィンの列に置き換え、胸の上・脇腹・背面・右肩・前腕・すね・ナセルに放熱区画を設ける。背負い物の側面は `radiator` の放熱器そのものを壁にする。すねの溝には油圧配管を通す
- 腿の後ろ、すねの溝、前腕の手首側は板を外してあり、中のシリンダーや駆動部が見える。翼は内側の桁がむき出しで、羽根の板が 3 枚
- 武器はドラム弾倉のロングバレル・ショットガン 2 丁。待機中は銃口を前下がり 35° にし、撃つときに水平へ構える
- リロードでは右の銃を体の前へ寄せ、左手で腰の予備ドラムを差し込む（`reloadArm` で寄せ方を指定）

### 二脚の動きを使い回す（biped.js）

```js
import { createBiped } from "./biped.js";
export function createMyMech({ palette } = {}) {
  return createBiped({
    meta, palettes: PALETTES, palette, makeMaterials, build,
    drive: { maxSpeed: 23, accel: 30, turnRate: 3.2, arena: 70, dashSpeed: 72, bdSpeed: 42, bdAccel: 34, bdTurn: 1.8 },
    gait: { stride: 2.3, cycle: 1.6, duty: 0.6, lift: 0.5, crouch: 0.32 },
  });
}
```

`build(ctx)` が形を作る。決まった名前の関節（`pelvis` `hipL` `kneeL` `ankleL` `toeL` `waist` `chest` `head`
`shoulderL` `elbowL` `wristL` `bladeUnit` `blade` `bladeTip` `rifle` `gunBody` `battery` `spare` など、左右とも）を `J` に作り、
脚の長さ・腰の高さ・銃口や手のひらの位置などを返す（くわしくは `biped.js` の先頭）。
ノズルは `group` の名前で噴き方が決まる（`main` 背中、`lift` 下向き、`calf` ふくらはぎ、`qbPx` / `qbNx` 横、`qbPz` 後ろ）。

## 塗装（paint.js）

```js
import { paint } from "../../models/paint.js";
const mat = paint(new THREE.MeshStandardMaterial({ color: "#5e656c", metalness: 0.4, roughness: 0.5 }),
  { grime: 1, wear: 1, panel: 0.6 }); // 汚れ・角のハゲ・パネルラインの間隔 (m)
```

角のハゲは `cbox` が付ける `edge` 属性（面取りの面だけ 1）を使うので、`cbox` で作った形にだけ出る。
模様は部品ごとのローカル座標で決まるので、関節が動いても部品に張り付いたまま。

## モデルを足すとき

1. `models/<id>.js` を作り、`meta` と `create...()` を export する
   （`create` は `{ object, update(time, dt), meta }` を返す。`setPalette` `setBoost` などは任意）
2. `models/index.js` の `MODELS` に1行足す
