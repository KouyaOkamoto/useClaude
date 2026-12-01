# 星めぐり

無数の惑星を巡る観光旅行。シードから惑星の性格（大気・太陽・衛星・地形・植物）を決め、地形は Rust（WebAssembly）で作る。

## 遊び方

- **ツアー**: 名所（山頂・火山・クレーター・湖・滝・峡谷・石柱群・台地・岩の門・遺跡・浮島・結晶林）を順に巡る。自分で動くと自由飛行になる
- **飛行**: WASD / 矢印で飛ぶ。Space 上昇 / Shift 下降、F で速く
- **散歩**: 地上に降りて歩く。Space でジャンプ、Shift で走る。深い水では泳ぐ
- 名所ガイド（G）・地図（押した場所へ飛ぶ）・写真（P で PNG を保存）
- URL: `?planet=シード`、`&t=0〜1`（時刻）、`&sight=番号`（その名所から始める）

## ファイル

| ファイル | 中身 |
|---|---|
| `index.html` | 画面・操作・ツアー・地図・写真 |
| `planet.js` | シードから惑星の性格を決める（7つの型） |
| `world.js` | 地面・水（海・湖・川）・空・雲・山の影 |
| `props.js` | 木・草・岩と、名所の置物（岩の門・遺跡・浮島・結晶林）と名所の一覧 |
| `shaders.js` | シェーダーの共通部品と、同じ計算をする JS 版 |
| `models.js` | Poly Haven のモデルから作った木（インポスター）と岩を読み込んで描く |
| `tools/` | 木と岩の素材を作る道具（`tools/README.md`） |
| `worker.js` | Wasm で地形を作るワーカー |
| `rust/` | 地形の生成（ノイズ・火山・浸食・クレーター・石柱・湖と川・名所の位置） |
| `assets/` | 地面の写真テクスチャ、木（`trees/`）と岩（`rocks/`） |

Rust を直したら `./build.sh` で `terrain.wasm` を作り直す。
地形を画像で確かめるには `cd rust && cargo run --release --example preview -- 7 desert > out.ppm`。

## 素材

`assets/ground*.jpg` は [Poly Haven](https://polyhaven.com/) のテクスチャ（CC0）を縮小したもの。`python3 fetch-assets.py` で取り直せる。

| ファイル | 元の素材 |
|---|---|
| ground0 | forrest_ground_01 |
| ground1 | rock_face_03 |
| ground2 | cliff_side |
| ground3 | coast_sand_01 |
| ground4 | snow_01 |
| ground5 | dry_ground_01 |

`assets/trees/` と `assets/rocks/` は、Poly Haven のモデル（CC0）から `tools/` で作ったもの。
木は見る方向ごとに撮った写真の束（インポスター）、岩は三角形を約 1,400 まで減らしたモデル。素材がないときは、手続きで作った形を代わりに使う。

| 用途 | 元のモデル |
|---|---|
| 広葉樹 | island_tree_02 |
| 針葉樹 | fir_sapling_medium（2本） |
| 低木 | searsia_lucida（2株）、othonna_cerarioides |
| 乾いた土地の木 | quiver_tree_01、quiver_tree_02 |
| 岩 | boulder_01、moon_rock_01、moon_rock_03、namaqualand_boulder_04、rock_07、rock_09、stone_01、rock_moss_set_01 |

異星の植物（キノコ・尖塔・結晶）とヤシは、合うモデルがないので手続きで作った形のまま。
