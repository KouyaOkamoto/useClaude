# 素材づくり（木と岩）

Poly Haven（CC0）のモデルから、ゲームで使う軽い素材を作る。結果は `../assets/trees/` と `../assets/rocks/` に入る（コミット済みなので、普段は作り直さなくてよい）。

元のモデルは重い（木は数十万〜数百万の三角形）ので、そのままは使わない。

- **木**: ヘッドレスの Chromium で、半球を 8×8 の方向に分けて写真を撮り（八面体インポスター）、色と法線＋陰りのアトラスにする。ゲームではカメラを向く板にこれを貼り、見る方向に近い写真を混ぜて描く
- **岩**: meshoptimizer で約 1,400 三角形まで減らし、写真テクスチャを 512 に縮める

## 手順

```sh
WORK=/tmp/planets-bake
mkdir -p $WORK && (cd $WORK && npm init -y && npm install meshoptimizer@0.22.0)
# Playwright（Chromium）が要る: npm install playwright（または入っているものを使う）

python3 fetch-models.py $WORK island_tree_02 fir_sapling_medium quiver_tree_01 quiver_tree_02 searsia_lucida othonna_cerarioides \
  boulder_01 moon_rock_01 moon_rock_03 namaqualand_boulder_04 rock_07 rock_09 stone_01 rock_moss_set_01

# 木（"名前#番号" は、まとめて入っているうちの大きい順に何番目か）
WORK=$WORK node harness.cjs bake-impostor.js '{"names":["island_tree_02","fir_sapling_medium#0","fir_sapling_medium#1","quiver_tree_01","quiver_tree_02","searsia_lucida#0","searsia_lucida#1","othonna_cerarioides#0"],"cell":256,"grid":8}'
# 岩（boulder_01 と moon_rock_01 は三角形ごとに頂点が分かれているので weld でつないでから減らす）
WORK=$WORK node harness.cjs bake-rock.js '{"names":["moon_rock_03","namaqualand_boulder_04","rock_07","rock_09","stone_01","rock_moss_set_01"],"target":1400}'
cp $WORK/out/rock/info.json $WORK/out/rock/info_a.json
WORK=$WORK node harness.cjs bake-rock.js '{"names":["boulder_01","moon_rock_01"],"target":1400,"weld":true}'
python3 -c "import json;a=json.load(open('$WORK/out/rock/info_a.json'));a.update(json.load(open('$WORK/out/rock/info.json')));json.dump(a,open('$WORK/out/rock/info.json','w'))"

python3 process.py $WORK ../assets 8
```

見た目を確かめるだけなら `WORK=$WORK node harness.cjs preview.js '["boulder_01"]'`（`out/preview/` に画像）。
