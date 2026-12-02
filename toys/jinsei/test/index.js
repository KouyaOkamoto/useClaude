// `node --test toys/jinsei/test/` のようにディレクトリを渡すと、Node はこのファイルを実行する。
// ここから全部のテストを読み込む（個別に `node --test toys/jinsei/test/*.test.mjs` でも動く）。
import './rng.test.mjs';
import './board.test.mjs';
import './game.test.mjs';
import './cpu.test.mjs';
import './purity.test.mjs';
