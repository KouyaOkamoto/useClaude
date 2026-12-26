# 深海カプセル

カプセルを引き上げて、深海の生き物の図鑑を埋めるガチャ。React の画面、Spring Boot の API、MySQL のデータベースがつながっている。
ブラウザー Java IDE の「React + Spring Boot プロジェクト」のひな形から、IDE の中だけで作って動かした見本。

## 動かす

1. IDE（PC の Chrome / Edge）で「プロジェクトを取り込む」から、このフォルダーを取り込む
2. `src/main/resources/application.properties` の `spring.datasource.password` を、IDE で決めた MySQL のパスワードに変える
3. `frontend/src/App.jsx` を開いて ▶ を押す。データベース `deepsea` は自動で作られる

## 決まり

- 1 回 10 枚。出やすさは N 60%・R 28%・SR 9.5%・SSR 2.5%（`Rarity.java`）
- 10 回まとめて引くと、R 以上が 1 つは出る。SSR が 49 回出なければ、50 回目は必ず SSR（`GachaMachine.java`）
- 持っているものが出ると、めずらしさに応じてコインが戻る
- コインが 100 枚より少なくなると、300 枚もらえる
- 抽選はサーバーで行う。財布の行を `SELECT … FOR UPDATE` でロックするので、同時に押しても払った分しか引けない（`GachaService.java`）

最初からやり直すときは、SQL で `DROP DATABASE deepsea` してから、サーバーを再始動する。

## API

| メソッド | URL | 働き |
| --- | --- | --- |
| GET | `/api/sea` | コイン・図鑑・出やすさ |
| POST | `/api/draws` | 引く。`{"count": 1}` か `{"count": 10}` |
| POST | `/api/allowance` | コインをもらう |

引けない回数は 400、コインの過不足は 409 と `{"message": "…"}` を返す。

## テスト

- `src/test/java/app/gacha/GachaMachineTest.java`: 抽選の決まり（JUnit 5）
- `test/IT1.scenario`: 画面・API・データベースを通した確認。1 回も引いていない状態で `db save start --db deepsea` してから動かす
