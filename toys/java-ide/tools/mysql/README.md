`vendor/mysql` の作り直し方。`build.sh` を参照。`patches/` は MySQL 本体への変更で、mysql-wasm が持つパッチの後に当てる。

- 0030: 接続を閉じるときの再帰で落ちるのを直す
- 0031: スレッドを前もって用意しておく
- 0032: スレッドの計測なしで Performance Schema をビルドできるようにする
- 0033: `SHOW VARIABLES LIKE 'port'` に設定した値を返す
