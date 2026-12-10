# models/ — 再利用できる 3D モデル

おもちゃから読み込んで使う 3D モデル置き場です。画像やモデルファイルは使わず、
three.js のコードで形を組み立てます（面取りした箱などの凸多面体を重ねて作る）。
見た目は `toys/model-viewer/`（モデル鑑賞）で確認できます。

| ファイル | 中身 |
| --- | --- |
| `index.js` | モデルの一覧。モデル鑑賞はここを読む |
| `kit.js` | 形を作る小道具（`cbox` 面取り箱、`hull`、`cyl`、`lathe`、`joint`、`decal`、`vents` など） |
| `strider.js` | STRIDER — 中量二脚の人型兵器（全高およそ 9 m） |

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

## モデルを足すとき

1. `models/<id>.js` を作り、`meta` と `create...()` を export する
   （`create` は `{ object, update(time, dt), meta }` を返す。`setPalette` `setBoost` などは任意）
2. `models/index.js` の `MODELS` に1行足す
