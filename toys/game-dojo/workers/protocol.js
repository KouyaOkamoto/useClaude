// ゲームを動かす Worker（C++・C#）とメインスレッド（runtime.js）のあいだの約束ごと。
//
// メインスレッド → Worker
//   { type: 'load', scene, seed }                         シーン（README の「シーンの形」）を読み込む
//   { type: 'frame', dt, down, pressed, mx, my, mflags, lx, ly, snap }  1 フレーム進める（lx, ly はゲームパッドの左スティック）。snap が 0 以上なら、そのあとの様子も返す
//   { type: 'snapshot', snap }                            いまの様子だけ返す（一時停止中に選びなおしたとき）
//   { type: 'set', id, path, value }                      再生中のオブジェクトの値を書きかえる（インスペクター）
//   { type: 'save', op, key, value }                      セーブを書きかえる（op: s 書く / d 消す / c 全部消す）
// Worker → メインスレッド
//   { type: 'loaded', out } / { type: 'frame', cmds, strings, overflow, out, snapshot?, save? } / { type: 'snapshot', snapshot }
//   save はセーブが変わったときだけ付く（キー 値 の行。project.js の parseSave で読む）
//   { type: 'error', message, out }
//
// 命令（cmds）の形。数はすべて Float32。文字は (位置, 長さ) を strings の番号に置きかえて送る
//   1 CLEAR c / 2 RECT cx cy w h rot c / 3 ELLIPSE cx cy w h rot c / 4 TEXT x y size c align str 0 / 5 SOUND id / 6 BEEP freq sec
//   3D（D 行が 3 のときだけ。CLEAR のかわりに VIEW から始まる。そのあとの 2D の命令は 3D の上に重ねてかく）:
//   7 VIEW bg x y z rx ry rz fov near far ortho（カメラ。ortho は正投影のとき画面の上半分に入る長さ、0 なら透視） / 8 LIGHT rx ry rz c intensity / 9 MESH kind x y z rx ry rz sx sy sz c
//   2D でカメラがあるとき: CLEAR のすぐあとに 10 CAM2D left top（映している範囲の左上。ワールドの座標）。
//   そのあとの命令はもう画面の座標になっている（シーンビューが、再生中のゲーム画面をワールドの位置に重ねるのに使う）
//   11 IMAGE img cx cy w h rot c flags rx ry rw rh（Sprite。img は Q 行の画像の番号、c はかける色、flags は 1 左右反転 / 2 上下反転、
//   rx ry rw rh は画像の中の使う範囲（ピクセル。大きさ 0 なら全部））
//   12 LINE x1 y1 x2 y2 c（Debug.DrawLine などの線。画面の座標） / 13 LINE3 x1 y1 z1 x2 y2 z2 c（3D の線。ワールドの座標。いちばん手前にかく）
//   14 STATS show objects scriptMs physicsMs（毎フレームのいちばん最後。Stat 表示用。show はスクリプトの Debug.ShowStats）
//   音（インポートした音。voice はエンジンが付けた番号で、鳴っているあいだ同じ）:
//   15 PLAY voice clip volume pitch loop pan fade（clip は SND 行の番号。pan は -1 左〜1 右。fade 秒で大きくする）
//   16 VOICE voice volume pan pitch（鳴っている音の音量・左右・速さを変える）
//   17 STOP voice fade（fade 秒で小さくして止める）。くり返さない音は、鳴り終わったら STOP なしで消える
export const OP = { CLEAR: 1, RECT: 2, ELLIPSE: 3, TEXT: 4, SOUND: 5, BEEP: 6, VIEW: 7, LIGHT: 8, MESH: 9, CAM2D: 10, IMAGE: 11, LINE: 12, LINE3: 13, STATS: 14, PLAY: 15, VOICE: 16, STOP: 17 };
export const LEN = { 1: 2, 2: 7, 3: 7, 4: 8, 5: 2, 6: 3, 7: 12, 8: 6, 9: 12, 10: 3, 11: 13, 12: 6, 13: 8, 14: 5, 15: 8, 16: 5, 17: 3 }; // 命令ごとの数の個数（命令の番号を含む）
export const MAX_OUT = 20000; // 1 回に送る出力の上限（出しすぎで固まらないように）

// cmds の TEXT の (位置, 長さ) を strings の番号に置きかえる。text(off, len) が文字列を返す
export function takeStrings(cmds, n, text) {
  const strings = [];
  for (let i = 0; i < n; i += LEN[cmds[i]] || n) {
    if (cmds[i] !== OP.TEXT) continue;
    strings.push(text(cmds[i + 6], cmds[i + 7]));
    cmds[i + 6] = strings.length - 1;
    cmds[i + 7] = 0;
  }
  return strings;
}

export function clip(s) {
  return s.length > MAX_OUT ? s.slice(0, MAX_OUT) + '\n（出力が多すぎるので一部を省きました）\n' : s;
}
