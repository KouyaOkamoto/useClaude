`vendor/mysql` の作り直し方。`build.sh` を参照。`patches/` は MySQL 本体への変更で、mysql-wasm が持つパッチの後に当てる。

- 0030: 接続を閉じるときの再帰で落ちるのを直す
- 0031: スレッドを前もって用意しておく
- 0032: スレッドの計測なしで Performance Schema をビルドできるようにする
- 0033: `SHOW VARIABLES LIKE 'port'` に設定した値を返す

`clock.mjs` は、ビルドした `mysqld.js` に、時計をずらす `shiftClock(ミリ秒)` を足す（シナリオの `--today` が使う）。`build.sh` が最後に呼ぶ。MySQL は 2038 年以降の時刻を見ると自分で終了するので、呼ぶ側（`js/mysql.js`）で止めている。
