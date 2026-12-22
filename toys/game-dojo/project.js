// プロジェクト（シーン・プレハブ・スクリプト）の形と、エンジンに渡す「シーンの形」への書き出し。
//
// project = {
//   version: 3, lang: 'cpp' | 'csharp', sample, dim: 2 | 3（2D か 3D か。作るときに選ぶ。プロジェクトの設定で変えられる）
//   scenes: [{ name, background, gravity?, killZ?, objects: [GameObject...] }]   シーン（objects はヒエラルキーの並び順）。一番上が「最初のシーン」
//     gravity は重力の倍率（なければ 1）、killZ は Rigidbody のあるものを消す高さ（null・なしなら使わない）
//   scene: 開いているシーンの番号
//   （project.objects / project.background は、開いているシーンのものを指す。attachScenes で付ける）
//   prefabs: [GameObject...]   Instantiate("名前") で作れるもの（どのシーンからでも使える）。子のあるプレハブは kids: [子孫...] を持つ
//   scripts: [{ name: 'Player.cs', code }]   C++ はこの順に #include する
//   folders: ['Scenes', 'Scenes/Stages', ...]  コンテンツブラウザのフォルダ（整理のためだけ。'' がいちばん上の「コンテンツ」）
//   シーン・スクリプト・プレハブは folder: 'Scenes/Stages' のように、入っているフォルダを持つ（'' は「コンテンツ」の直下）
//   名前はフォルダをまたいでも同じにはできない（LoadScene・Instantiate・クラス名は名前だけで探すので、フォルダを動かしてもスクリプトは変えなくてよい）
//   meta: { Player: [{ name, type, def }] }  最後にコンパイルしたときのスクリプトのフィールド（インスペクター用）
//   nextId      オブジェクトの番号はシーンをまたいでかさならない
//   layers: ['Default', 'Player', ...]  コリジョンのレイヤー（Collider の layer はこの番号。0 の Default は消せない）
//   collision: { '0,2': 1, ... }  レイヤーの組（小さい番号, 大きい番号）ごとの応答。1 重なるだけ / 2 無視（書いていない組はぶつかる）
//   images: [{ uid, name, folder, w, h, filter: 'pixel' | 'smooth', data: 'data:image/png;base64,…' }]  インポートした画像
//     （Sprite は name でさす。エンジンには Q 行で名前と大きさだけ渡し、IMAGE 命令はこの並びの番号でさす。uid は元に戻すときの目印）
//   inputs: [{ name: 'Jump', axis: false, keys: ['Space', 'PadA'], neg: [], stick: 0 }]  入力アクション（Input.GetAction / GetAxis の名前）
//     axis が true なら軸（keys が ＋側、neg が －側、stick は 0 なし / 1 左スティックの X / 2 Y）。キーの名前は runtime.js の KEY_NAMES。エンジンには E 行で渡す
//   anims: [{ name, folder, image: 画像の名前, fps: 1 秒のコマ数, loop: くり返すか, frames: [{ x, y, w, h }] }]  パラパラアニメ
//     （コマは画像の中の範囲。Flipbook は name でさす。エンジンには K 行で渡す）
//   sounds: [{ uid, name, folder, dur: 秒, data: 'data:audio/wav;base64,…' }]  インポートした音（Audio.Play("名前")・AudioSource の clip でさす。
//     エンジンには SND 行で名前と長さだけ渡し、PLAY 命令はこの並びの番号でさす）
//   gameMode?: { player?: プレハブの名前, mode?: プレハブの名前 }  Game Mode。シーンが始まるとき、player は PlayerStart（ps）に、mode（ルール）は 1 つ作る
//     scenes[i].gameMode に同じ形で書くと、そのシーンだけ変えられる（'' なら「なし」、書かなければプロジェクトと同じ）。エンジンには N 行で渡す
//   screen?: { w, h }  ゲーム画面の大きさ（なければ 480 × 360。64〜1920。エンジンには SCREEN 行で渡す）
// }
// version 2（シーンが 1 つ: objects / background）は、読み込むときに migrate で直す
// GameObject = { id, name, tag, active, tf: { x, y, z, rot, rx, ry, sx, sy, sz, anchor?: 0〜8, stretch?: 0〜3 }, shape?, spr?, fb?, tm?, label?, col?, rb?, mesh?, light?, cam?,
//               scripts: [{ name, fields: { 名前: 値の文字列 } }], parent?: 親の id, hide?: true, lock?: true }
//   hide / lock はエディタだけ（シーンビューで隠す・選べなくする）。シーンの形には書かない
//   parent があれば tf は親からの値（親の回転・大きさの中で）。objects は親のすぐあとに子孫が続く並び（tree.js の normalizeTree）
//   tf.rot は 2D の回転（3D では z 軸のまわり）。rx・ry は 3D の x・y 軸のまわりの回転。2D では z・rx・ry・sz は使わない
//   shape = { kind: 0 四角 | 1 円, w, h, color, order, screen }   label = { text, size, color, order, align: 0 左 | 1 中央, screen }
//     screen: 画面に固定（2D でカメラが動いても動かない。3D ではいつも画面に固定）
//   spr = { image: 画像の名前, w, h, color: かける色, order, flipx, flipy, rx, ry, rw, rh: 画像の中の使う範囲（rw・rh が 0 なら全部）, screen }
//   fb = { anim: アニメの名前, speed: 速さの倍率, auto: はじめから再生 }（Flipbook。同じオブジェクトの spr の image と rx〜rh をコマに合わせて書きかえる）
//   tm = { image: タイルセットの画像, tw, th: 1 マスの大きさ, cols, rows, order, solid: 当たり判定, layer, tiles: [番号 | -1 空き]（cols × rows。左上から右へ、下の段へ） }
//     （Tilemap。2D だけ。位置はマップ全体の中心。エンジンには U 行で、タイルは .*40,1*10,2 のようにまとめて渡す）
//   col = { kind: 0 四角（箱）| 1 円（球）, w, h, d, trigger, layer, friction? }   rb = { vx, vy, vz, gravity, bounciness, drag? }（d・vz は 3D 用）
//   mesh = { kind: 0 箱 | 1 球 | 2 板 | 3 円柱, color }  light = { color, intensity }（この 2 つは 3D だけ）
//   au = { clip: 音の名前, volume, pitch, loop, start: 有効になったら鳴らす, spatial: 距離で小さくする, min, max: その距離 }（AudioSource）
//   ps = {}（PlayerStart。プレイヤーの始まる所の印）
//   cam = { fov, near, far, follow: 追いかけるオブジェクトの名前, ox, oy, oz: 相手からのずれ, lag: 遅れ（秒）, look: 3D で相手を向く,
//           ortho: 正投影（3D）, owidth: そのとき画面の横幅に入る長さ,
//           limit: 2D で映す範囲を限る, minx, miny, maxx, maxy: その範囲 }（fov・near・far・look は 3D、limit〜maxy は 2D だけ使う）
// 値の書きかえはインスペクターと同じ「パス」で行う（再生中は同じパスをエンジンに送る）。README の「パス」を参照
import { normalizeTree } from './tree.js';

// dims: どちらのプロジェクトで付けられるか。make(o, dim) は付けるオブジェクトとプロジェクトの次元から初めの値を作る
export const COMPONENTS = {
  shape: { title: 'Shape', dims: [2, 3], make: () => ({ kind: 0, w: 32, h: 32, color: 0xffffff, order: 0 }) },
  spr: { title: 'Sprite', dims: [2, 3], make: (o) => spriteDefaults(o?.shape) },
  fb: { title: 'Flipbook', dims: [2, 3], make: () => ({ anim: '', speed: 1, auto: true }) },
  tm: { title: 'Tilemap', dims: [2], make: () => tilemapDefaults() },
  label: { title: 'Label', dims: [2, 3], make: () => ({ text: 'テキスト', size: 16, color: 0xffffff, order: 100, align: 0 }) },
  button: { title: 'Button', dims: [2, 3], make: (o) => buttonDefaults(o?.shape?.color ?? (o?.spr ? 0xffffff : undefined)) },
  bar: { title: 'Bar', dims: [2, 3], make: () => barDefaults() },
  col: { title: 'Collider', dims: [2, 3], make: (o, dim = 2) => (dim === 3 ? meshCollider(o?.mesh) : { kind: o?.shape?.kind ?? 0, w: o?.shape?.w ?? o?.spr?.w ?? 32, h: o?.shape?.h ?? o?.spr?.h ?? 32, d: 32, trigger: false }) },
  rb: { title: 'Rigidbody', dims: [2, 3], make: (o, dim = 2) => ({ vx: 0, vy: 0, vz: 0, gravity: dim === 3 ? 20 : 0, bounciness: 0 }) },
  mesh: { title: 'Mesh', dims: [3], make: () => ({ kind: 0, color: 0xd1d5db }) },
  light: { title: 'Light', dims: [3], make: () => ({ color: 0xffffff, intensity: 1 }) },
  cam: { title: 'Camera', dims: [2, 3], make: (o, dim = 2) => camDefaults(dim) },
  au: { title: 'AudioSource', dims: [2, 3], make: (o, dim = 2) => audioDefaults(dim) },
  ps: { title: 'PlayerStart', dims: [2, 3], make: () => ({}) },
};
export function audioDefaults(dim = 2, clip = '') {
  return { clip, volume: 1, pitch: 1, loop: false, start: false, spatial: false, min: dim === 3 ? 2 : 100, max: dim === 3 ? 30 : 600 };
}
// normal を決めると、乗った色は少し明るく、押した色は少し暗くする
export function buttonDefaults(normal) {
  if (normal === undefined) return { interactable: true, normal: 0x3b82f6, hover: 0x60a5fa, pressed: 0x1d4ed8, disabled: 0x4b5563 };
  const mix = (c, t, k) => [16, 8, 0].reduce((v, sh) => v | (Math.round(((c >> sh) & 255) * (1 - k) + ((t >> sh) & 255) * k) << sh), 0);
  return { interactable: true, normal, hover: mix(normal, 0xffffff, 0.25), pressed: mix(normal, 0x000000, 0.3), disabled: 0x4b5563 };
}
// ボタンの付いた形の色（エンジンは Shape / Sprite の色をボタンの色にする）
export const buttonColor = (o, fallback) => (o?.button ? (o.button.interactable === false ? o.button.disabled : o.button.normal) : fallback);
export function barDefaults() {
  return { value: 1, w: 120, h: 12, fill: 0x22c55e, back: 0x1f2937, dir: 0, order: 100, screen: true };
}
export function spriteDefaults(shape, image = '') {
  return { image, w: shape?.w ?? 32, h: shape?.h ?? 32, color: 0xffffff, order: shape?.order ?? 0, flipx: false, flipy: false,
    rx: 0, ry: 0, rw: 0, rh: 0, screen: false };
}
export function tilemapDefaults(image = '', tw = 16, th = 16, cols = 30, rows = 22) {
  return { image, tw, th, cols, rows, order: -10, solid: true, layer: 0, tiles: new Array(cols * rows).fill(-1) };
}
export function camDefaults(dim = 2) {
  return { fov: 60, near: 0.1, far: 1000, ortho: false, owidth: 16, follow: '', ox: 0, oy: dim === 3 ? 3 : 0, oz: dim === 3 ? -8 : 0, lag: 0, look: true,
    limit: false, minx: 0, miny: 0, maxx: 480, maxy: 360 };
}
export const dimOf = (project) => (project?.dim === 3 ? 3 : 2);
// ゲーム画面の大きさ（project.screen = { w, h }。なければ 480 × 360）
const clampSide = (v, def) => (Number.isFinite(+v) && +v > 0 ? Math.min(1920, Math.max(64, Math.round(+v))) : def);
export const screenOf = (project) => ({ w: clampSide(project?.screen?.w, 480), h: clampSide(project?.screen?.h, 360) });

// パスごとの型（float / int / bool / string / Color / enum）
const PATH_TYPES = {
  name: 'string', tag: 'string', active: 'bool',
  'tf.x': 'float', 'tf.y': 'float', 'tf.rot': 'float', 'tf.sx': 'float', 'tf.sy': 'float',
  'tf.z': 'float', 'tf.rx': 'float', 'tf.ry': 'float', 'tf.sz': 'float', 'tf.anchor': 'int', 'tf.stretch': 'int',
  'mesh.kind': 'int', 'mesh.color': 'Color', 'light.color': 'Color', 'light.intensity': 'float',
  'cam.fov': 'float', 'cam.ortho': 'bool', 'cam.owidth': 'float', 'cam.near': 'float', 'cam.far': 'float', 'cam.follow': 'string', 'cam.ox': 'float', 'cam.oy': 'float', 'cam.oz': 'float',
  'cam.lag': 'float', 'cam.look': 'bool', 'cam.limit': 'bool', 'cam.minx': 'float', 'cam.miny': 'float', 'cam.maxx': 'float', 'cam.maxy': 'float',
  'shape.kind': 'int', 'shape.w': 'float', 'shape.h': 'float', 'shape.color': 'Color', 'shape.order': 'int', 'shape.screen': 'bool',
  'spr.image': 'string', 'spr.w': 'float', 'spr.h': 'float', 'spr.color': 'Color', 'spr.order': 'int', 'spr.flipx': 'bool', 'spr.flipy': 'bool',
  'spr.rx': 'float', 'spr.ry': 'float', 'spr.rw': 'float', 'spr.rh': 'float', 'spr.screen': 'bool',
  'fb.anim': 'string', 'fb.speed': 'float', 'fb.auto': 'bool',
  'tm.image': 'string', 'tm.tw': 'float', 'tm.th': 'float', 'tm.order': 'int', 'tm.solid': 'bool', 'tm.layer': 'int',
  'button.interactable': 'bool', 'button.normal': 'Color', 'button.hover': 'Color', 'button.pressed': 'Color', 'button.disabled': 'Color',
  'bar.value': 'float', 'bar.w': 'float', 'bar.h': 'float', 'bar.fill': 'Color', 'bar.back': 'Color', 'bar.dir': 'int', 'bar.order': 'int', 'bar.screen': 'bool',
  'label.text': 'string', 'label.size': 'float', 'label.color': 'Color', 'label.order': 'int', 'label.align': 'int', 'label.screen': 'bool',
  'col.kind': 'int', 'col.w': 'float', 'col.h': 'float', 'col.d': 'float', 'col.trigger': 'bool', 'col.layer': 'int', 'col.friction': 'float',
  'au.clip': 'string', 'au.volume': 'float', 'au.pitch': 'float', 'au.loop': 'bool', 'au.start': 'bool', 'au.spatial': 'bool', 'au.min': 'float', 'au.max': 'float',
  'rb.vx': 'float', 'rb.vy': 'float', 'rb.vz': 'float', 'rb.gravity': 'float', 'rb.bounciness': 'float', 'rb.drag': 'float',
};

// project.objects / project.background を、開いているシーンのものにつなぐ（JSON には出ない）
export function attachScenes(project) {
  for (const key of ['objects', 'background']) {
    Object.defineProperty(project, key, {
      configurable: true, enumerable: false,
      get() { return this.scenes[this.scene][key]; },
      set(v) { this.scenes[this.scene][key] = v; },
    });
  }
  return project;
}

// 古い形（version 2）やファイルから読んだものを、今の形にする。おかしければ null
export function migrate(p) {
  if (!p || typeof p !== 'object') return null;
  if (p.version === 2 && Array.isArray(p.objects)) {
    p.scenes = [{ name: 'Main', background: p.background ?? 0, objects: p.objects }];
    p.scene = 0;
    delete p.objects;
    delete p.background;
    p.version = 3;
  }
  if (p.version !== 3 || !Array.isArray(p.scenes) || !p.scenes.length) return null;
  p.scene = Math.min(Math.max(0, p.scene | 0), p.scenes.length - 1);
  p.dim = p.dim === 3 ? 3 : 2;
  for (const o of allObjects(p)) {
    fillTransform(o);
    if (o.tm) fillTilemap(o.tm);
  }
  p.prefabs ??= [];
  for (const sc of p.scenes) normalizeTree(sc.objects ??= []);
  for (const o of p.prefabs) fillPrefabKids(o);
  p.scripts ??= [];
  p.meta ??= {};
  fillImages(p);
  fillSounds(p);
  fillAnims(p);
  fillFolders(p);
  fillLayers(p);
  fillInputs(p);
  return attachScenes(p);
}

// プレハブの子孫（kids）を、親のすぐあとに子が続く並びにそろえる（いちばん上は親なし）
export function fillPrefabKids(o) {
  delete o.parent;
  if (!Array.isArray(o.kids) || !o.kids.length) { delete o.kids; return o; }
  const list = normalizeTree([o, ...o.kids]);
  o.kids = list.filter((x) => x !== o && x.parent); // 親がつながらなくなったものは捨てる
  if (!o.kids.length) delete o.kids;
  return o;
}

// ---- 画像 ----
export const MAX_IMAGE_SIDE = 1024; // これより大きい画像は、インポートするときに縮める
export const validImageName = (s) => !!s && !/[\t\n\\]/.test(s) && s.trim() === s;
export const newImageUid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
// 画像の一覧を直す（形のおかしいものは捨てる。名前がかさなれば (1) を付ける）
export function fillImages(p) {
  const names = new Set();
  p.images = (Array.isArray(p.images) ? p.images : []).filter((im) => im && typeof im.data === 'string' && im.data.startsWith('data:image/'))
    .map((im) => {
      let name = validImageName(im.name) ? im.name : 'Image';
      for (let i = 1; names.has(name); i++) name = `${im.name} (${i})`;
      names.add(name);
      return { uid: typeof im.uid === 'string' && im.uid ? im.uid : newImageUid(), name, folder: typeof im.folder === 'string' ? im.folder : '',
        w: Math.max(1, im.w | 0), h: Math.max(1, im.h | 0), filter: im.filter === 'smooth' ? 'smooth' : 'pixel', data: im.data };
    });
  return p;
}
// 画像の名前を変える（シーンとプレハブの Sprite も書きかえる）
export function renameImage(p, oldName, newName) {
  const im = p.images.find((x) => x.name === oldName);
  if (!im) return;
  im.name = newName;
  for (const o of allObjects(p)) {
    if (o.spr?.image === oldName) o.spr.image = newName;
    if (o.tm?.image === oldName) o.tm.image = newName;
  }
  for (const a of p.anims ?? []) if (a.image === oldName) a.image = newName;
}
// 画像を使っている Sprite の数
// プロジェクトで使っているタグ（, で分けたもの。全部のシーンとプレハブ）。インスペクターの候補に出す
export function allTags(project) {
  const set = new Set();
  for (const o of allObjects(project)) for (const t of String(o.tag ?? '').split(',')) if (t.trim()) set.add(t.trim());
  return [...set].sort();
}
export const imageUses = (p, name) => allObjects(p).filter((o) => o.spr?.image === name || o.tm?.image === name).length;
// 画像を使っているアニメの数
export const imageAnimUses = (p, name) => (p.anims ?? []).filter((a) => a.image === name).length;
// 画像だけでどれくらいの大きさか（文字数 ≒ バイト）
export const imagesSize = (p) => (p.images ?? []).reduce((n, im) => n + im.data.length, 0);

// ---- 音 ----
// 音の一覧を直す（形のおかしいものは捨てる。名前がかさなれば (1) を付ける）
export function fillSounds(p) {
  const names = new Set();
  p.sounds = (Array.isArray(p.sounds) ? p.sounds : []).filter((a) => a && typeof a.data === 'string' && a.data.startsWith('data:audio/'))
    .map((a) => {
      let name = validImageName(a.name) ? a.name : 'Sound';
      for (let i = 1; names.has(name); i++) name = `${a.name} (${i})`;
      names.add(name);
      return { uid: typeof a.uid === 'string' && a.uid ? a.uid : newImageUid(), name, folder: typeof a.folder === 'string' ? a.folder : '',
        dur: Number.isFinite(+a.dur) && +a.dur > 0 ? +a.dur : 0, data: a.data };
    });
  return p;
}
// 音の名前を変える（シーンとプレハブの AudioSource も書きかえる）
export function renameSound(p, oldName, newName) {
  const a = p.sounds.find((x) => x.name === oldName);
  if (!a) return;
  a.name = newName;
  for (const o of allObjects(p)) if (o.au?.clip === oldName) o.au.clip = newName;
}
export const soundUses = (p, name) => allObjects(p).filter((o) => o.au?.clip === name).length;
export const soundsSize = (p) => (p.sounds ?? []).reduce((n, a) => n + a.data.length, 0);
// WAV の長さ（秒。読めなければ 0）
export function wavSeconds(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || v.getUint32(0) !== 0x52494646 || v.getUint32(8) !== 0x57415645) return 0;
  let rate = 0;
  for (let i = 12; i + 8 <= bytes.length;) {
    const id = v.getUint32(i), size = v.getUint32(i + 4, true);
    if (id === 0x666d7420) rate = v.getUint32(i + 16, true); // fmt: 1 秒のバイト数
    else if (id === 0x64617461) return rate ? size / rate : 0;
    i += 8 + size + (size & 1);
  }
  return 0;
}

// ---- アニメ（Flipbook）----
export const validAnimName = (s) => !!s && !/[\t\n\\]/.test(s) && s.trim() === s;
const frameOf = (f) => ({ x: Math.max(0, +f?.x || 0), y: Math.max(0, +f?.y || 0), w: Math.max(1, +f?.w || 1), h: Math.max(1, +f?.h || 1) });
export const newAnim = (name, folder = '', image = '') => ({ name, folder, image, fps: 8, loop: true, frames: [] });
// アニメの一覧を直す（形のおかしいものは捨てる。名前がかさなれば (1) を付ける）
export function fillAnims(p) {
  const names = new Set();
  p.anims = (Array.isArray(p.anims) ? p.anims : []).filter((a) => a && typeof a === 'object').map((a) => {
    let name = validAnimName(a.name) ? a.name : 'Anim';
    for (let i = 1; names.has(name); i++) name = `${a.name} (${i})`;
    names.add(name);
    return { name, folder: typeof a.folder === 'string' ? a.folder : '', image: typeof a.image === 'string' ? a.image : '',
      fps: +a.fps > 0 ? Math.min(120, +a.fps) : 8, loop: a.loop !== false, frames: (Array.isArray(a.frames) ? a.frames : []).map(frameOf) };
  });
  return p;
}
// アニメの名前を変える（シーンとプレハブの Flipbook も書きかえる）
export function renameAnim(p, oldName, newName) {
  const a = p.anims.find((x) => x.name === oldName);
  if (!a) return;
  a.name = newName;
  for (const o of allObjects(p)) if (o.fb?.anim === oldName) o.fb.anim = newName;
}
export const animUses = (p, name) => allObjects(p).filter((o) => o.fb?.anim === name).length;
// 画像をマス目で切ったコマ（左上から右へ、行が終われば下の行へ）。start は何マス目から（0 から）、count はいくつ（0 なら最後まで）
export function gridFrames(iw, ih, cw, ch, start = 0, count = 0) {
  cw = Math.max(1, Math.floor(cw)); ch = Math.max(1, Math.floor(ch));
  const cols = Math.max(1, Math.floor(iw / cw)), rows = Math.max(1, Math.floor(ih / ch));
  const total = cols * rows, from = Math.min(Math.max(0, start | 0), total - 1);
  const n = count > 0 ? Math.min(count | 0, total - from) : total - from;
  return Array.from({ length: n }, (_, i) => ({ x: ((from + i) % cols) * cw, y: Math.floor((from + i) / cols) * ch, w: cw, h: ch }));
}
// Flipbook の付いたオブジェクトの Sprite を、アニメの最初のコマにそろえる（エディタで見せるため。再生するとエンジンが同じことをする）
export function syncFlipbooks(p) {
  for (const o of allObjects(p)) {
    if (!o.fb || !o.spr) continue;
    const a = (p.anims ?? []).find((x) => x.name === o.fb.anim), f = a?.frames[0];
    if (!f) continue;
    Object.assign(o.spr, { image: a.image, rx: f.x, ry: f.y, rw: f.w, rh: f.h });
  }
  return p;
}
// エディタで見せるときの Sprite（Flipbook があれば、アニメの frame 番目のコマにした spr。なければ元の spr）
export function shownSprite(p, o, frame = 0) {
  if (!o.spr || !o.fb?.anim) return o.spr;
  const a = (p.anims ?? []).find((x) => x.name === o.fb.anim);
  const f = a?.frames[Math.min(frame, (a?.frames.length ?? 1) - 1)];
  return f ? { ...o.spr, image: a.image, rx: f.x, ry: f.y, rw: f.w, rh: f.h } : o.spr;
}

// ---- コリジョンのレイヤー ----
export const MAX_LAYERS = 16;
export const validLayerName = (s) => !!s && !/[\t\n\\]/.test(s) && s.trim() === s;
export const RESPONSES = [[0, 'ぶつかる'], [1, '重なるだけ'], [2, '無視']];
const pairKey = (a, b) => (a <= b ? `${a},${b}` : `${b},${a}`);
export const getResponse = (p, a, b) => p.collision?.[pairKey(a, b)] ?? 0;
export function setResponse(p, a, b, r) {
  const k = pairKey(a, b);
  if (r) p.collision[k] = r;
  else delete p.collision[k];
}
// レイヤーがない（古い）プロジェクトに Default だけ足す。おかしな名前・番号は直す
export function fillLayers(p) {
  const names = (Array.isArray(p.layers) ? p.layers : []).filter((n, i, a) => typeof n === 'string' && validLayerName(n) && a.indexOf(n) === i);
  if (names[0] !== 'Default') { const i = names.indexOf('Default'); if (i > 0) names.splice(i, 1); names.unshift('Default'); }
  p.layers = names.slice(0, MAX_LAYERS);
  const coll = {};
  for (const [k, v] of Object.entries(p.collision && typeof p.collision === 'object' ? p.collision : {})) {
    const [a, b] = k.split(',').map(Number);
    if (a >= 0 && b >= 0 && a < p.layers.length && b < p.layers.length && (v === 1 || v === 2)) coll[pairKey(a, b)] = v;
  }
  p.collision = coll;
  for (const o of allObjects(p)) {
    if (o.col && !(o.col.layer >= 0 && o.col.layer < p.layers.length)) o.col.layer = 0;
  }
  return p;
}
// ---- 入力アクション ----
export const KEY_LIST = ['Left', 'Right', 'Up', 'Down', 'Space', 'Enter', 'Z', 'X', 'C', 'A', 'S', 'D', 'W', 'Shift', 'Escape',
  'PadA', 'PadB', 'PadX', 'PadY', 'PadL', 'PadR', 'PadStart', 'PadSelect', 'PadUp', 'PadDown', 'PadLeft', 'PadRight'];
// 画面に出すキーの名前
export const keyLabel = (k) => ({ Left: '←', Right: '→', Up: '↑', Down: '↓', Escape: 'Esc', PadA: 'パッド A', PadB: 'パッド B', PadX: 'パッド X', PadY: 'パッド Y',
  PadL: 'パッド L', PadR: 'パッド R', PadStart: 'パッド Start', PadSelect: 'パッド Select', PadUp: 'パッド ↑', PadDown: 'パッド ↓', PadLeft: 'パッド ←', PadRight: 'パッド →' })[k] ?? k;
export const defaultInputs = () => [
  { name: 'Horizontal', axis: true, keys: ['Right', 'D', 'PadRight'], neg: ['Left', 'A', 'PadLeft'], stick: 1 },
  { name: 'Vertical', axis: true, keys: ['Down', 'S', 'PadDown'], neg: ['Up', 'W', 'PadUp'], stick: 2 },
  { name: 'Jump', axis: false, keys: ['Space', 'Z', 'PadA'], neg: [], stick: 0 },
  { name: 'Fire', axis: false, keys: ['X', 'Enter', 'PadB'], neg: [], stick: 0 },
];
export const validActionName = (s) => typeof s === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(s);
// 入力アクションがない（古い）プロジェクトにはいつものものを入れる。おかしなものは直す
export function fillInputs(p) {
  if (!Array.isArray(p.inputs)) p.inputs = defaultInputs();
  const keys = (l) => [...new Set((Array.isArray(l) ? l : []).filter((k) => KEY_LIST.includes(k)))];
  p.inputs = p.inputs.filter((a, i, all) => a && validActionName(a.name) && all.findIndex((b) => b?.name === a.name) === i)
    .map((a) => ({ name: a.name, axis: !!a.axis, keys: keys(a.keys), neg: a.axis ? keys(a.neg) : [], stick: a.axis ? [0, 1, 2].includes(a.stick) ? a.stick : 0 : 0 }));
  return p;
}

// レイヤーを消す（そのレイヤーの Collider は Default に。うしろの番号は 1 つずつ詰める）
export function removeLayer(p, index) {
  if (index <= 0 || index >= p.layers.length) return;
  p.layers.splice(index, 1);
  const shift = (i) => (i > index ? i - 1 : i);
  const coll = {};
  for (const [k, v] of Object.entries(p.collision)) {
    const [a, b] = k.split(',').map(Number);
    if (a !== index && b !== index) coll[pairKey(shift(a), shift(b))] = v;
  }
  p.collision = coll;
  for (const o of allObjects(p)) {
    if (o.col) o.col.layer = o.col.layer === index ? 0 : shift(o.col.layer ?? 0);
  }
}

// フォルダの名前（/ で区切った 1 つ分）
export const validFolderName = (s) => !!s && !/[\t\n\\/]/.test(s) && s.trim() === s && s !== '.' && s !== '..';
export const parentFolder = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
export const folderName = (path) => path.slice(path.lastIndexOf('/') + 1);
// path が folder の中（下の下も含む）か。folder 自身も入る
export const inFolder = (path, folder) => !folder || path === folder || path.startsWith(folder + '/');

// フォルダがない（古い）プロジェクトは、全部「コンテンツ」の直下に置く。親のフォルダが抜けていれば足す
export function fillFolders(p) {
  const set = new Set((Array.isArray(p.folders) ? p.folders : []).filter((f) => typeof f === 'string' && f && f.split('/').every(validFolderName)));
  const items = [...p.scenes, ...p.scripts, ...p.prefabs, ...(p.images ?? []), ...(p.sounds ?? []), ...(p.anims ?? [])];
  for (const it of items) {
    if (typeof it.folder !== 'string' || (it.folder && !it.folder.split('/').every(validFolderName))) it.folder = '';
    if (it.folder) set.add(it.folder);
  }
  for (const f of [...set]) for (let q = parentFolder(f); q; q = parentFolder(q)) set.add(q);
  p.folders = [...set].sort();
  return p;
}

export const validSceneName = (s) => !!s && !/[\t\n\\]/.test(s) && s.trim() === s;

// 3D の値がない（古い）Transform・Collider・Rigidbody に足す
export function fillTransform(o) {
  o.tf = { x: 0, y: 0, z: 0, rot: 0, rx: 0, ry: 0, sx: 1, sy: 1, sz: 1, ...o.tf };
  if (o.col) o.col = { d: 32, layer: 0, ...o.col };
  if (o.rb) o.rb = { vz: 0, ...o.rb };
  if (o.cam) o.cam = { ...camDefaults(3), ...o.cam };
  return o;
}

// 3D の形に合う当たり判定（大きさ 1 × Scale。球は球、板は厚さ 0 の箱、円柱は箱で近似）
export function meshCollider(mesh) {
  const kind = mesh?.kind ?? 0;
  return { kind: kind === 1 ? 1 : 0, w: 1, h: kind === 2 ? 0 : 1, d: 1, trigger: false, layer: 0 };
}

export function newObject(id, name, x = 240, y = 180, z = 0) {
  return { id, name, tag: '', active: true, tf: { x, y, z, rot: 0, rx: 0, ry: 0, sx: 1, sy: 1, sz: 1 }, scripts: [] };
}

export const clone = (v) => structuredClone(v);
// シーンとプレハブ（プレハブの子も）の全部のオブジェクト
export const allObjects = (p) => [...p.scenes.flatMap((sc) => sc.objects ?? []), ...(p.prefabs ?? []).flatMap((o) => [o, ...(o.kids ?? [])])];

// ---- 値と文字列 ----
export function num(s) {
  const v = Number.parseFloat(s);
  return Number.isFinite(v) ? v : 0;
}
// 小数は短く（float の誤差で 0.30000001 のようにならないように 6 桁で丸める）
export function fmt(v) {
  if (typeof v === 'boolean') return v ? '1' : '0';
  if (typeof v !== 'number') return String(v ?? '');
  return String(Math.round(v * 1e4) / 1e4);
}
export function parseTyped(type, s) {
  switch (type) {
    case 'float': return num(s);
    case 'int': case 'Color': return Math.trunc(num(s));
    case 'bool': return s === '1' || s === 'true';
    default: return String(s);
  }
}

// パスの値を読む / 書く（スクリプトのフィールドは B.番号.名前。値は文字列のまま持つ）
export function getPath(obj, path) {
  if (path.startsWith('B.')) {
    const [, i, ...rest] = path.split('.');
    return obj.scripts[+i]?.fields[rest.join('.')];
  }
  const [a, b] = path.split('.');
  if (!b) return obj[a];
  if (a === 'tf') return obj.tf[b];
  return obj[a]?.[b];
}
export function setPath(obj, path, value) {
  if (path.startsWith('B.')) {
    const [, i, ...rest] = path.split('.');
    const s = obj.scripts[+i];
    if (!s) return;
    // フィールド名@k: Vector2 / Vector3 の k 番目だけ書きかえる（複数選んだとき、ほかの成分はそれぞれのまま）
    const [name, part] = rest.join('.').split('@');
    if (part === undefined) { s.fields[name] = String(value); return; }
    const v = String(s.fields[name] ?? '').split(',');
    v[+part] = String(value);
    const n = Math.max(v.length, +part + 1);
    s.fields[name] = Array.from({ length: n }, (_, k) => v[k] || '0').join(',');
    return;
  }
  const type = PATH_TYPES[path];
  if (!type) return;
  const v = typeof value === 'string' ? parseTyped(type, value) : value;
  const [a, b] = path.split('.');
  if (!b) obj[a] = v;
  else if (a === 'tf') obj.tf[b] = v;
  else if (obj[a]) obj[a][b] = v;
}

// ---- タイルマップ ----
export const MAX_TILE_SIDE = 1000, MAX_TILES = 250000; // エンジンと同じ
// tm の形を直す（tiles の長さを cols × rows に合わせる）
export function fillTilemap(tm) {
  const d = tilemapDefaults();
  for (const k of ['tw', 'th', 'order', 'layer']) if (typeof tm[k] !== 'number' || !Number.isFinite(tm[k])) tm[k] = d[k];
  tm.image = typeof tm.image === 'string' ? tm.image : '';
  tm.solid = tm.solid !== false;
  tm.cols = Math.max(0, Math.min(MAX_TILE_SIDE, tm.cols | 0));
  tm.rows = Math.max(0, Math.min(MAX_TILE_SIDE, tm.rows | 0));
  if (tm.cols * tm.rows > MAX_TILES) tm.rows = Math.floor(MAX_TILES / Math.max(tm.cols, 1));
  const n = tm.cols * tm.rows;
  const src = Array.isArray(tm.tiles) ? tm.tiles : typeof tm.tiles === 'string' ? decodeTiles(tm.tiles, n) : [];
  tm.tiles = Array.from({ length: n }, (_, i) => (Number.isInteger(src[i]) && src[i] >= 0 ? src[i] : -1));
  return tm;
}
// エンジンに渡す形（"," で区切り、1 つは「番号」か「番号*いくつ」。空きは "."）
export function encodeTiles(tiles) {
  const out = [];
  for (let i = 0; i < tiles.length;) {
    let j = i;
    while (j < tiles.length && tiles[j] === tiles[i]) j++;
    out.push((tiles[i] < 0 ? '.' : tiles[i]) + (j - i > 1 ? `*${j - i}` : ''));
    i = j;
  }
  return out.join(',');
}
export function decodeTiles(s, n) {
  const out = new Array(n).fill(-1);
  let i = 0;
  for (const tok of s.split(',')) {
    if (!tok) continue;
    const [head, k] = tok.split('*');
    const v = head === '.' ? -1 : Math.max(-1, Math.trunc(+head) || 0);
    for (let c = k === undefined ? 1 : Math.trunc(+k) || 0; c > 0 && i < n; c--) out[i++] = v;
  }
  return out;
}
// 列・行の数を変える。左上の中身と、ワールドでの左上の位置はそのまま（中心がずれる分 tf を動かす）
export function resizeTilemap(o, cols, rows) {
  const tm = o.tm;
  cols = Math.max(1, Math.min(MAX_TILE_SIDE, cols | 0));
  rows = Math.max(1, Math.min(MAX_TILE_SIDE, rows | 0));
  if (cols * rows > MAX_TILES) rows = Math.floor(MAX_TILES / cols);
  const tiles = new Array(cols * rows).fill(-1);
  for (let y = 0; y < Math.min(rows, tm.rows); y++) for (let x = 0; x < Math.min(cols, tm.cols); x++) tiles[y * cols + x] = tm.tiles[y * tm.cols + x];
  o.tf.x += ((cols - tm.cols) * tm.tw * Math.abs(o.tf.sx)) / 2;
  o.tf.y += ((rows - tm.rows) * tm.th * Math.abs(o.tf.sy)) / 2;
  Object.assign(tm, { cols, rows, tiles });
}
// マップの左上（ワールド）と 1 マスの大きさ（エンジンの Cells と同じ）
export function tileCells(o) {
  const cw = Math.abs(o.tm.tw * o.tf.sx), ch = Math.abs(o.tm.th * o.tf.sy);
  return { l: o.tf.x - (cw * o.tm.cols) / 2, t: o.tf.y - (ch * o.tm.rows) / 2, w: cw, h: ch };
}
export function cellAt(o, wx, wy) {
  const c = tileCells(o);
  if (!(c.w > 0 && c.h > 0)) return null;
  const x = Math.floor((wx - c.l) / c.w), y = Math.floor((wy - c.t) / c.h);
  return { x, y, inside: x >= 0 && y >= 0 && x < o.tm.cols && y < o.tm.rows };
}
// 同じ番号でつながった所（上下左右）を tile にする。変えたマスの数を返す
export function floodTiles(tm, x, y, tile) {
  const { cols, rows, tiles } = tm;
  if (x < 0 || y < 0 || x >= cols || y >= rows) return 0;
  const from = tiles[y * cols + x];
  if (from === tile) return 0;
  const stack = [y * cols + x];
  let n = 0;
  while (stack.length) {
    const i = stack.pop();
    if (tiles[i] !== from) continue;
    tiles[i] = tile;
    n++;
    const cx = i % cols, cy = (i - cx) / cols;
    if (cx > 0) stack.push(i - 1);
    if (cx < cols - 1) stack.push(i + 1);
    if (cy > 0) stack.push(i - cols);
    if (cy < rows - 1) stack.push(i + cols);
  }
  return n;
}
// タイルセットの画像を切ったときのマスの数（横・全部）
export function tilesetSize(im, tw, th) {
  const per = tw > 0 ? Math.floor((im?.w ?? 0) / tw) : 0, rows = th > 0 ? Math.floor((im?.h ?? 0) / th) : 0;
  return { per, rows, count: per * rows };
}

// ---- シーンの形（エンジンに渡す文字列。README の「シーンの形」） ----
export const escape = (s) => String(s).replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n');
export function unescape(s) {
  return s.replace(/\\(.)/g, (_, c) => (c === 't' ? '\t' : c === 'n' ? '\n' : c));
}

function writeObject(lines, head, o) {
  const t = o.tf;
  lines.push([head, o.id, escape(o.name), escape(o.tag), o.active ? 1 : 0, fmt(t.x), fmt(t.y), fmt(t.rot), fmt(t.sx), fmt(t.sy),
    fmt(t.z ?? 0), fmt(t.rx ?? 0), fmt(t.ry ?? 0), fmt(t.sz ?? 1), o.parent || 0].join('\t'));
  if (t.anchor || t.stretch) lines.push(['AN', t.anchor || 0, t.stretch || 0].join('\t'));
  if (o.shape) lines.push(['S', o.shape.kind, fmt(o.shape.w), fmt(o.shape.h), o.shape.color, o.shape.order, o.shape.screen ? 1 : 0].join('\t'));
  if (o.spr) {
    const s = o.spr;
    lines.push(['I', escape(s.image ?? ''), fmt(s.w), fmt(s.h), s.color, s.order, s.flipx ? 1 : 0, s.flipy ? 1 : 0, fmt(s.rx ?? 0), fmt(s.ry ?? 0),
      fmt(s.rw ?? 0), fmt(s.rh ?? 0), s.screen ? 1 : 0].join('\t'));
  }
  if (o.tm) {
    const m = o.tm;
    lines.push(['U', escape(m.image ?? ''), fmt(m.tw), fmt(m.th), m.cols, m.rows, m.order, m.solid ? 1 : 0, m.layer ?? 0, encodeTiles(m.tiles)].join('\t'));
  }
  if (o.fb) lines.push(['J', escape(o.fb.anim ?? ''), fmt(o.fb.speed ?? 1), o.fb.auto === false ? 0 : 1].join('\t'));
  if (o.label) lines.push(['L', fmt(o.label.size), o.label.color, o.label.order, o.label.align, escape(o.label.text), o.label.screen ? 1 : 0].join('\t'));
  if (o.button) { const b = o.button; lines.push(['BN', b.interactable === false ? 0 : 1, b.normal, b.hover, b.pressed, b.disabled].join('\t')); }
  if (o.bar) { const b = o.bar; lines.push(['BR', fmt(b.value), fmt(b.w), fmt(b.h), b.fill, b.back, b.dir, b.order, b.screen === false ? 0 : 1].join('\t')); }
  if (o.col) lines.push(['C', o.col.kind, fmt(o.col.w), fmt(o.col.h), o.col.trigger ? 1 : 0, fmt(o.col.d ?? 32), o.col.layer ?? 0, fmt(o.col.friction ?? 0)].join('\t'));
  if (o.rb) lines.push(['R', fmt(o.rb.vx), fmt(o.rb.vy), fmt(o.rb.gravity), fmt(o.rb.bounciness), fmt(o.rb.vz ?? 0), fmt(o.rb.drag ?? 0)].join('\t'));
  if (o.mesh) lines.push(['W', o.mesh.kind, o.mesh.color].join('\t'));
  if (o.light) lines.push(['T', o.light.color, fmt(o.light.intensity)].join('\t'));
  if (o.cam) {
    const c = { ...camDefaults(3), ...o.cam };
    lines.push(['A', fmt(c.fov), fmt(c.near), fmt(c.far), escape(c.follow ?? ''), fmt(c.ox), fmt(c.oy), fmt(c.oz), fmt(c.lag), c.look ? 1 : 0,
      c.limit ? 1 : 0, fmt(c.minx), fmt(c.miny), fmt(c.maxx), fmt(c.maxy), c.ortho ? 1 : 0, fmt(c.owidth ?? 16)].join('\t'));
  }
  if (o.au) {
    const a = o.au;
    lines.push(['AU', escape(a.clip ?? ''), fmt(a.volume ?? 1), fmt(a.pitch ?? 1), a.loop ? 1 : 0, a.start ? 1 : 0, a.spatial ? 1 : 0, fmt(a.min ?? 100), fmt(a.max ?? 600)].join('\t'));
  }
  if (o.ps) lines.push('PS');
  for (const s of o.scripts) {
    lines.push(`B\t${s.name}`);
    for (const [k, v] of Object.entries(s.fields)) lines.push(`F\t${k}\t${v}`);
  }
}

// ---- Game Mode ----
// そのシーンで使うプレハブの名前（シーンの設定 → プロジェクトの設定。ないプレハブは ''）
export function gameModeFor(p, sc) {
  const pick = (k) => {
    const n = sc?.gameMode?.[k] ?? p.gameMode?.[k] ?? '';
    return n && p.prefabs?.some((x) => x.name === n) ? n : '';
  };
  return { player: pick('player'), mode: pick('mode') };
}
export const GAME_MODE_NAMES = { player: 'プレイヤー', mode: 'ルール' };
// プレハブ name を選んでいる Game Mode の設定の一覧 → [{ gm: 設定, key: 'player' | 'mode', scene?: シーン }]
export function gameModeUses(p, name) {
  const out = [];
  for (const [gm, scene] of [[p.gameMode], ...p.scenes.map((sc) => [sc.gameMode, sc])]) {
    for (const key of ['player', 'mode']) if (gm?.[key] === name) out.push({ gm, key, scene });
  }
  return out;
}
// 設定を変える。target はプロジェクトかシーン。value が undefined なら消す（シーンは「プロジェクトと同じ」）
export function setGameMode(target, key, value) {
  const gm = { ...target.gameMode };
  if (value === undefined) delete gm[key]; else gm[key] = value;
  if (Object.keys(gm).length) target.gameMode = gm; else delete target.gameMode;
}

// start: 再生を始めるシーンの番号 / save: セーブの中身 { キー: 値 }
export function toSceneText(project, start = project.scene ?? 0, save = {}) {
  const lines = [`D\t${dimOf(project)}`, `M\t${escape(project.scenes[start]?.name ?? '')}`];
  const scr = screenOf(project);
  if (scr.w !== 480 || scr.h !== 360) lines.push(['SCREEN', scr.w, scr.h].join('\t'));
  lines.push(['X', ...(project.layers?.length ? project.layers : ['Default']).map(escape)].join('\t'));
  for (const [k, v] of Object.entries(project.collision ?? {})) lines.push(['Y', ...k.split(','), v].join('\t'));
  for (const a of project.inputs ?? []) lines.push(['E', a.name, a.axis ? 1 : 0, a.keys.join(','), a.neg.join(','), a.stick].join('\t'));
  for (const a of project.sounds ?? []) lines.push(['SND', escape(a.name), fmt(a.dur ?? 0)].join('\t'));
  for (const im of project.images ?? []) lines.push(['Q', escape(im.name), im.w, im.h].join('\t'));
  for (const a of project.anims ?? []) {
    lines.push(['K', escape(a.name), escape(a.image ?? ''), fmt(a.fps), a.loop === false ? 0 : 1, ...a.frames.flatMap((f) => [fmt(f.x), fmt(f.y), fmt(f.w), fmt(f.h)])].join('\t'));
  }
  for (const sc of project.scenes) {
    const kz = typeof sc.killZ === 'number' && Number.isFinite(sc.killZ);
    const gm = gameModeFor(project, sc);
    lines.push(['N', escape(sc.name), sc.background, fmt(sc.gravity ?? 1), kz ? 1 : 0, fmt(kz ? sc.killZ : 0), escape(gm.player), escape(gm.mode)].join('\t'));
    for (const o of sc.objects) writeObject(lines, 'O', o);
  }
  for (const o of project.prefabs) for (const x of [o, ...(o.kids ?? [])]) writeObject(lines, 'P', x);
  for (const [k, v] of Object.entries(save)) lines.push(`V\t${escape(k)}\t${escape(v)}`);
  return lines.join('\n') + '\n';
}

// セーブの中身（エンジンから: キー 値 の行）
// セーブのキーとスロット（エンジンと同じ: スロット 0 はそのまま、ほかは "@番号:キー"）
export const MAX_SAVE_SLOT = 99;
export function saveSlotOf(k) {
  const m = /^@(\d{1,3}):/.exec(k);
  return m && +m[1] <= MAX_SAVE_SLOT ? { slot: +m[1], key: k.slice(m[0].length) } : { slot: 0, key: k };
}
export const saveFullKey = (slot, key) => (slot === 0 && !key.startsWith('@') ? key : `@${slot}:${key}`);
export function parseSave(text) {
  const out = {};
  for (const line of text.split('\n')) {
    if (!line) continue;
    const i = line.indexOf('\t');
    if (i < 0) continue;
    out[unescape(line.slice(0, i))] = unescape(line.slice(i + 1));
  }
  return out;
}

// シーンの形 → オブジェクト（再生中の様子 snapshot の読み取りにも使う）
const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.trunc(+v) || 0));
export function parseObjects(text) {
  const out = [];
  let cur = null;
  for (const raw of text.split('\n')) {
    if (!raw) continue;
    const p = raw.split('\t');
    switch (p[0]) {
      case 'O': case 'P':
        cur = { id: +p[1], name: unescape(p[2] ?? ''), tag: unescape(p[3] ?? ''), active: p[4] === '1',
          tf: { x: num(p[5]), y: num(p[6]), rot: num(p[7]), sx: num(p[8]), sy: num(p[9]),
            z: num(p[10]), rx: num(p[11]), ry: num(p[12]), sz: p[13] === undefined ? 1 : num(p[13]) }, scripts: [], prefab: p[0] === 'P' };
        if (+p[14]) cur.parent = +p[14];
        out.push(cur);
        break;
      case 'AN': if (cur) { cur.tf.anchor = clampInt(p[1], 0, 8); cur.tf.stretch = clampInt(p[2], 0, 3); } break;
      case 'S': if (cur) cur.shape = { kind: +p[1], w: num(p[2]), h: num(p[3]), color: +p[4], order: +p[5], screen: p[6] === '1' }; break;
      case 'I': if (cur) cur.spr = { image: unescape(p[1] ?? ''), w: num(p[2]), h: num(p[3]), color: +p[4], order: +p[5], flipx: p[6] === '1', flipy: p[7] === '1',
        rx: num(p[8]), ry: num(p[9]), rw: num(p[10]), rh: num(p[11]), screen: p[12] === '1' }; break;
      case 'J': if (cur) {
        cur.fb = { anim: unescape(p[1] ?? ''), speed: p.length > 2 ? num(p[2]) : 1, auto: p[3] !== '0' };
        if (p.length > 4) Object.assign(cur.fb, { frame: +p[4] || 0, playing: p[5] === '1' }); // 再生中の様子だけ
      } break;
      case 'U': if (cur) {
        const cols = +p[4] || 0, rows = +p[5] || 0;
        cur.tm = { image: unescape(p[1] ?? ''), tw: num(p[2]), th: num(p[3]), cols, rows, order: +p[6] || 0, solid: p[7] === '1', layer: +p[8] || 0,
          tiles: decodeTiles(p[9] ?? '', cols * rows) };
      } break;
      case 'BN': if (cur) cur.button = { interactable: p[1] !== '0', normal: +p[2], hover: +p[3], pressed: +p[4], disabled: +p[5] }; break;
      case 'AU': if (cur) {
        cur.au = { clip: unescape(p[1] ?? ''), volume: num(p[2]), pitch: num(p[3]), loop: p[4] === '1', start: p[5] === '1', spatial: p[6] === '1', min: num(p[7]), max: num(p[8]) };
        if (p.length > 9) cur.au.playing = p[9] === '1'; // 再生中の様子だけ
      } break;
      case 'PS': if (cur) cur.ps = {}; break;
      case 'BR': if (cur) cur.bar = { value: num(p[1]), w: num(p[2]), h: num(p[3]), fill: +p[4], back: +p[5], dir: +p[6] || 0, order: +p[7] || 0, screen: p[8] !== '0' }; break;
      case 'L': if (cur) cur.label = { size: num(p[1]), color: +p[2], order: +p[3], align: +p[4], text: unescape(p[5] ?? ''), screen: p[6] === '1' }; break;
      case 'C': if (cur) cur.col = { kind: +p[1], w: num(p[2]), h: num(p[3]), d: p.length > 5 ? num(p[5]) : 32, trigger: p[4] === '1', layer: +(p[6] ?? 0) || 0, friction: p.length > 7 ? num(p[7]) : 0 }; break;
      case 'R': if (cur) cur.rb = { vx: num(p[1]), vy: num(p[2]), vz: p.length > 5 ? num(p[5]) : 0, gravity: num(p[3]), bounciness: num(p[4]), drag: p.length > 6 ? num(p[6]) : 0 }; break;
      case 'W': if (cur) cur.mesh = { kind: +p[1], color: +p[2] }; break;
      case 'T': if (cur) cur.light = { color: +p[1], intensity: num(p[2]) }; break;
      case 'A': if (cur) cur.cam = p.length > 4 ? { fov: num(p[1]), near: num(p[2]), far: num(p[3]), follow: unescape(p[4] ?? ''), ox: num(p[5]), oy: num(p[6]), oz: num(p[7]),
        lag: num(p[8]), look: p[9] !== '0', limit: p[10] === '1', minx: num(p[11]), miny: num(p[12]), maxx: num(p[13]), maxy: num(p[14]), ortho: p[15] === '1', owidth: p[16] === undefined ? 16 : num(p[16]) }
        : { ...camDefaults(3), fov: num(p[1]), near: num(p[2]), far: num(p[3]) }; break;
      case 'B': if (cur) cur.scripts.push({ name: p[1], fields: {} }); break;
      case 'F': if (cur?.scripts.length) cur.scripts.at(-1).fields[p[1]] = p.slice(2).join('\t'); break;
    }
  }
  return out;
}

// 再生中の値をシーンのオブジェクトに書き戻す（「変更をシーンに残す」）
// live: parseSnapshot の selected。touched: 再生中にインスペクターなどで変えた値の path（Rigidbody の速さは、変えたときだけ残す）
export const KEEP_COMPONENTS = ['shape', 'spr', 'fb', 'tm', 'label', 'button', 'bar', 'col', 'rb', 'mesh', 'light', 'cam', 'au', 'ps'];
export function keepRuntime(obj, live, touched = new Set()) {
  obj.name = live.name;
  obj.tag = live.tag;
  obj.active = live.active;
  obj.tf = { ...obj.tf, ...live.tf };
  for (const k of ['anchor', 'stretch']) if (!live.tf[k]) delete obj.tf[k]; // AN 行がなければ 0（左上・伸ばさない）
  const rb = obj.rb;
  for (const k of KEEP_COMPONENTS) {
    if (live[k]) obj[k] = structuredClone(live[k]);
    else delete obj[k];
  }
  if (obj.fb) { delete obj.fb.frame; delete obj.fb.playing; }
  if (obj.au) delete obj.au.playing;
  // ボタンの形の色は、乗った・押した色になっていることがあるので、ふつうの色に戻す
  if (obj.button) { const c = buttonColor(obj); if (obj.shape) obj.shape.color = c; else if (obj.spr) obj.spr.color = c; }
  if (obj.tm) fillTilemap(obj.tm);
  // 動いている途中の速さは残さない（落ちている途中の速さが、最初の速さになってしまうので）
  if (obj.rb) for (const k of ['vx', 'vy', 'vz']) if (!touched.has(`rb.${k}`)) obj.rb[k] = rb?.[k] ?? 0;
  for (const s of obj.scripts) {
    const ls = live.scripts.find((x) => x.name === s.name);
    if (ls) s.fields = { ...s.fields, ...ls.fields };
  }
  return obj;
}

// 再生中の様子: Z いまのシーン / H id 名前 有効 プレハブから 残す 親 / そのあと選んでいるオブジェクトの全部の値
export function parseSnapshot(text) {
  const list = [];
  const rest = [];
  let scene = '';
  for (const line of text.split('\n')) {
    if (line.startsWith('H\t')) {
      const p = line.split('\t');
      list.push({ id: +p[1], name: unescape(p[2] ?? ''), active: p[3] === '1', fromPrefab: p[4] === '1', persistent: p[5] === '1', parent: +p[6] || 0 });
    } else if (line.startsWith('Z\t')) scene = unescape(line.slice(2));
    else if (line) rest.push(line);
  }
  return { scene, list, selected: parseObjects(rest.join('\n'))[0] ?? null };
}

// スクリプトの一覧: B 名前 / F フィールド 型 初期値
export function parseScripts(text) {
  const meta = {};
  let cur = null;
  for (const line of text.split('\n')) {
    const p = line.split('\t');
    if (p[0] === 'B') meta[p[1]] = cur = [];
    else if (p[0] === 'F' && cur) cur.push({ name: p[1], type: p[2], def: p.slice(3).join('\t') });
  }
  return meta;
}

// スクリプトのファイル名 → クラス名（Player.cs → Player）
export const className = (file) => file.replace(/\.(cs|cpp)$/, '');
export const validName = (s) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s);

// ---- 新しいスクリプトのひな形 ----
export function scriptTemplate(lang, name, dim = 2) {
  if (dim === 3) return scriptTemplate3D(lang, name);
  if (lang === 'cpp') {
    return `#include "engine.h"

class ${name} : public Behaviour {
 public:
  float speed = 100;  // REGISTER_SCRIPT に書いたフィールドはインスペクターで変えられる

  void start() override {
    // 最初の update の前に 1 回だけ呼ばれる
  }

  void update() override {
    // 毎フレーム呼ばれる
    transform().position.x += Input::horizontal() * speed * Time::delta_time();
  }
};
REGISTER_SCRIPT(${name}, speed);
`;
  }
  return `public class ${name} : Behaviour
{
    public float speed = 100; // public のフィールドはインスペクターで変えられる

    public override void Start()
    {
        // 最初の Update の前に 1 回だけ呼ばれる
    }

    public override void Update()
    {
        // 毎フレーム呼ばれる
        Transform.Position += new Vector2(Input.Horizontal, 0) * speed * Time.DeltaTime;
    }
}
`;
}

function scriptTemplate3D(lang, name) {
  if (lang === 'cpp') {
    return `#include "engine.h"

class ${name} : public Behaviour {
 public:
  float speed = 3;     // REGISTER_SCRIPT に書いたフィールドはインスペクターで変えられる
  float turn = 90;

  void start() override {
    // 最初の update の前に 1 回だけ呼ばれる
  }

  void update() override {
    // 毎フレーム呼ばれる。←→ で向きを変えて、↑↓ で前後に進む
    transform().rotate(0, Input::horizontal() * turn * Time::delta_time(), 0);
    transform().position += transform().forward() * (-Input::vertical() * speed * Time::delta_time());
  }
};
REGISTER_SCRIPT(${name}, speed, turn);
`;
  }
  return `public class ${name} : Behaviour
{
    public float speed = 3; // public のフィールドはインスペクターで変えられる
    public float turn = 90;

    public override void Start()
    {
        // 最初の Update の前に 1 回だけ呼ばれる
    }

    public override void Update()
    {
        // 毎フレーム呼ばれる。←→ で向きを変えて、↑↓ で前後に進む
        Transform.Rotate(0, Input.Horizontal * turn * Time.DeltaTime, 0);
        Transform.Position += Transform.Forward * (-Input.Vertical * speed * Time.DeltaTime);
    }
}
`;
}

// 新しい空のプロジェクト。3D なら、カメラ・光・床・箱の入ったシーンから始める
export function emptyProject(lang, dim = 2) {
  const base = { version: 3, lang, sample: '', dim, scene: 0, prefabs: [], scripts: [], meta: {}, folders: [], layers: ['Default'], collision: {}, images: [], sounds: [], anims: [], inputs: defaultInputs() };
  if (dim === 3) {
    const cam = newObject(1, 'Main Camera', 0, 3, -8);
    cam.tf.rx = 15;
    cam.cam = COMPONENTS.cam.make(null, 3);
    const light = newObject(2, 'Light', 0, 5, 0);
    Object.assign(light.tf, { rx: 50, ry: -30 });
    light.light = COMPONENTS.light.make();
    const ground = newObject(3, 'Ground', 0, 0, 0);
    Object.assign(ground.tf, { sx: 10, sz: 10 });
    ground.mesh = { kind: 2, color: 0x6b8f71 };
    ground.col = meshCollider(ground.mesh);
    const cube = newObject(4, 'Cube', 0, 0.5, 0);
    cube.mesh = { kind: 0, color: 0x60a5fa };
    cube.col = meshCollider(cube.mesh);
    return attachScenes({ ...base, scenes: [{ name: 'Main', background: 0x9cc7e8, objects: [cam, light, ground, cube], folder: '' }], nextId: 5 });
  }
  const hello = newObject(1, 'Main');
  hello.label = { text: 'Hello!', size: 24, color: 0xffffff, order: 100, align: 1 };
  hello.tf.y = 160;
  return attachScenes({ ...base, scenes: [{ name: 'Main', background: 0x1e293b, objects: [hello], folder: '' }], nextId: 2 });
}

// サンプル: samples/<id>/scene.json（両方の言語で共通）と、samples/<id>/<クラス名>.cs / .cpp
// scene.json は { scenes: [{ name, background, objects }], prefabs, scripts } か、シーン 1 つなら { background, objects, prefabs, scripts }
// フォルダ: ふつうは Scenes / Scripts / Prefabs に分ける。layout: { 'Scenes/Stages': ['Stage1', ...] } で名前ごとに変えられる
// レイヤー: layers: ['Default', 'Player', ...]、collision: [['Player', 'Coin', 'overlap' | 'ignore'], ...]、Collider の layer は名前で書く
// 画像: images: [{ name, file: 'player.png', filter? }]（samples/<id>/ の PNG。Textures フォルダに入れる）
// 入力: inputs: [{ name, axis, keys, neg, stick }]（書かなければいつもの Horizontal・Vertical・Jump・Fire）
// 音: sounds: [{ name, file: 'jump.wav' }]（samples/<id>/ の WAV。Audio フォルダに入れる）
// アニメ: anims: [{ name, image, fps, loop, frames: [[x, y, w, h], ...] }] か、frames のかわりに grid: [マスの幅, 高さ, 何マス目から, いくつ]（Animations フォルダに入れる）
export async function loadSample(entry, lang) {
  const ext = lang === 'cpp' ? 'cpp' : 'cs';
  const base = new URL(`./samples/${entry.id}/`, import.meta.url);
  const res = await fetch(new URL('scene.json', base));
  if (!res.ok) throw new Error(`サンプル ${entry.id} を読み込めませんでした`);
  const scene = await res.json();
  const scripts = await Promise.all(scene.scripts.map(async (name) => {
    const r = await fetch(new URL(`${name}.${ext}`, base));
    if (!r.ok) throw new Error(`サンプルのスクリプト ${name}.${ext} を読み込めませんでした`);
    return { name: `${name}.${ext}`, code: await r.text() };
  }));
  const images = await Promise.all((scene.images ?? []).map(async (im) => {
    const r = await fetch(new URL(im.file, base));
    if (!r.ok) throw new Error(`サンプルの画像 ${im.file} を読み込めませんでした`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    const size = pngSize(bytes);
    return { uid: newImageUid(), name: im.name, folder: 'Textures', w: size.w, h: size.h, filter: im.filter === 'smooth' ? 'smooth' : 'pixel',
      data: `data:image/png;base64,${toBase64(bytes)}` };
  }));
  const sounds = await Promise.all((scene.sounds ?? []).map(async (a) => {
    const r = await fetch(new URL(a.file, base));
    if (!r.ok) throw new Error(`サンプルの音 ${a.file} を読み込めませんでした`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    return { uid: newImageUid(), name: a.name, folder: 'Audio', dur: Math.round(wavSeconds(bytes) * 1000) / 1000, data: `data:audio/wav;base64,${toBase64(bytes)}` };
  }));
  // オブジェクトの children: [...] は、parent を付けて親のうしろに並べる
  const flat = (list, parent) => list.flatMap((o) => {
    const { children, ...v } = o;
    if (parent) v.parent = parent;
    return [v, ...flat(children ?? [], v.id)];
  });
  const scenes = (scene.scenes ?? [{ name: 'Main', background: scene.background, gravity: scene.gravity, killZ: scene.killZ, objects: scene.objects }]).map((sc) => ({ ...sc, objects: flat(sc.objects) }));
  const prefabList = scene.prefabs.map((o) => { const [root, ...kids] = flat([o]); return kids.length ? { ...root, kids } : root; });
  const all = [...scenes.flatMap((sc) => sc.objects), ...prefabList.flatMap((o) => [o, ...(o.kids ?? [])])];
  // 色は "#rrggbb" でも書ける
  const color = (c) => (typeof c === 'string' ? Number.parseInt(c.replace('#', ''), 16) : c);
  const layers = ['Default', ...(scene.layers ?? []).filter((n) => n !== 'Default')];
  const layerOf = (n) => Math.max(0, layers.indexOf(n));
  const fill = (o) => {
    const v = clone({ tag: '', active: true, scripts: [], ...o, tf: { x: 240, y: 180, z: 0, rot: 0, rx: 0, ry: 0, sx: 1, sy: 1, sz: 1, ...o.tf } });
    if (v.spr) v.spr = { ...spriteDefaults(null), ...v.spr };
    if (v.fb) v.fb = { ...COMPONENTS.fb.make(), ...v.fb };
    if (v.button) { v.button = { ...buttonDefaults(), ...v.button }; for (const k of ['normal', 'hover', 'pressed', 'disabled']) v.button[k] = color(v.button[k]); }
    if (v.bar) { v.bar = { ...barDefaults(), ...v.bar }; for (const k of ['fill', 'back']) v.bar[k] = color(v.bar[k]); }
    if (v.tm) v.tm = sampleTilemap(v.tm, layerOf);
    for (const k of ['shape', 'spr', 'label', 'mesh', 'light']) if (v[k]) v[k].color = color(v[k].color);
    if (v.col && typeof v.col.layer === 'string') v.col.layer = layerOf(v.col.layer);
    if (v.cam) v.cam = { ...camDefaults(scene.dim === 3 ? 3 : 2), ...v.cam };
    if (v.au) v.au = { ...audioDefaults(scene.dim === 3 ? 3 : 2), ...v.au };
    for (const s of v.scripts) s.fields = Object.fromEntries(Object.entries(s.fields ?? {}).map(([k, x]) => [k, String(x)]));
    return fillTransform(v);
  };
  const p = {
    version: 3, lang, sample: entry.id, dim: scene.dim === 3 ? 3 : 2,
    scenes: scenes.map((sc) => ({ name: sc.name, background: color(sc.background), ...(sc.gravity !== undefined ? { gravity: sc.gravity } : {}),
      ...(sc.killZ !== undefined ? { killZ: sc.killZ } : {}), ...(sc.gameMode ? { gameMode: sc.gameMode } : {}), objects: sc.objects.map(fill), folder: 'Scenes' })), scene: 0,
    prefabs: prefabList.map((o) => ({ ...fill(o), ...(o.kids ? { kids: o.kids.map(fill) } : {}), folder: 'Prefabs' })), scripts: scripts.map((s) => ({ ...s, folder: 'Scripts' })), meta: {},
    nextId: Math.max(0, ...all.map((o) => o.id)) + 1, layers, collision: {}, images, sounds, inputs: scene.inputs, ...(scene.gameMode ? { gameMode: scene.gameMode } : {}),
    anims: (scene.anims ?? []).map((a) => {
      const im = images.find((x) => x.name === a.image);
      const frames = a.grid ? gridFrames(im?.w ?? 0, im?.h ?? 0, ...a.grid) : (a.frames ?? []).map(([x, y, w, h]) => ({ x, y, w, h }));
      return { name: a.name, folder: 'Animations', image: a.image, fps: a.fps ?? 8, loop: a.loop !== false, frames };
    }),
  };
  for (const [a, b, r] of scene.collision ?? []) setResponse(p, layerOf(a), layerOf(b), r === 'ignore' ? 2 : r === 'overlap' ? 1 : 0);
  for (const [folder, names] of Object.entries(scene.layout ?? {})) {
    for (const it of [...p.scenes, ...p.prefabs, ...p.scripts, ...p.images, ...p.sounds, ...p.anims]) if (names.includes(it.name) || names.includes(className(it.name))) it.folder = folder;
  }
  return attachScenes(fillInputs(fillLayers(fillFolders(fillAnims(fillSounds(fillImages(p)))))));
}

// サンプルの tm は、map（1 行 1 文字列）と legend（文字 → タイルの番号。書いていない文字は空き）でも書ける
function sampleTilemap(m, layerOf) {
  const tm = { ...tilemapDefaults(), ...m, layer: typeof m.layer === 'string' ? layerOf(m.layer) : m.layer ?? 0 };
  if (Array.isArray(m.map)) {
    tm.rows = m.map.length;
    tm.cols = Math.max(0, ...m.map.map((r) => [...r].length));
    tm.tiles = m.map.flatMap((r) => { const ch = [...r]; return Array.from({ length: tm.cols }, (_, i) => m.legend?.[ch[i]] ?? -1); });
    delete tm.map;
    delete tm.legend;
  }
  return fillTilemap(tm);
}

// PNG の大きさ（IHDR）
export function pngSize(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 24 || v.getUint32(0) !== 0x89504e47) throw new Error('PNG ではありません');
  return { w: v.getUint32(16), h: v.getUint32(20) };
}
export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// ---- 参照（どこで使っているか）----
// スクリプトの中の "name" という文字列（Instantiate("Coin") / LoadScene("Stage2") / Audio.Play("jump") / Play("Run") など）
// → [{ file, line, col, text }]。// のコメントの中も数える（名前を変えたら直したい所なので）
export function stringUses(p, name) {
  const out = [];
  for (const s of p.scripts ?? []) {
    s.code.split('\n').forEach((t, i) => {
      for (const m of t.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) {
        if (m[1].replace(/\\(.)/g, '$1') === name) out.push({ file: s.name, line: i + 1, col: m.index + 1, text: t.trim() });
      }
    });
  }
  return out;
}
// ほかのスクリプトで、クラスの名前 cls を書いている所（GetComponent<Player>() / Player* p など）。自分のファイルはのぞく
export function classUses(p, cls) {
  const out = [];
  const re = new RegExp(`\\b${cls}\\b`);
  for (const s of p.scripts ?? []) {
    if (className(s.name) === cls) continue;
    s.code.split('\n').forEach((t, i) => {
      const m = re.exec(t);
      if (m) out.push({ file: s.name, line: i + 1, col: m.index + 1, text: t.trim() });
    });
  }
  return out;
}
// アセット（kind: scene / script / prefab / image / sound / anim）を使っている所の一覧
// → [{ at: 'object', scene, id, text } | { at: 'prefab', id, text } | { at: 'anim', name, text } | { at: 'script', file, line, col, text } | { at: 'start', text }
//    | { at: 'settings', scene?, text }]
export function findReferences(p, kind, name) {
  const out = [];
  const comps = (o) => {
    const c = [];
    if (kind === 'image' && o.spr?.image === name) c.push('Sprite');
    if (kind === 'image' && o.tm?.image === name) c.push('Tilemap');
    if (kind === 'sound' && o.au?.clip === name) c.push('AudioSource');
    if (kind === 'anim' && o.fb?.anim === name) c.push('Flipbook');
    if (kind === 'script' && o.scripts?.some((b) => b.name === className(name))) c.push('スクリプト');
    return c;
  };
  p.scenes.forEach((sc, i) => {
    for (const o of sc.objects ?? []) {
      const c = comps(o);
      if (c.length) out.push({ at: 'object', scene: i, id: o.id, text: `シーン「${sc.name}」の「${o.name}」（${c.join('・')}）` });
    }
  });
  for (const pf of p.prefabs ?? []) {
    for (const o of [pf, ...(pf.kids ?? [])]) {
      const c = comps(o);
      if (c.length) out.push({ at: 'prefab', id: pf.id, text: `プレハブ「${pf.name}」${o === pf ? '' : `の「${o.name}」`}（${c.join('・')}）` });
    }
  }
  if (kind === 'image') for (const a of p.anims ?? []) if (a.image === name) out.push({ at: 'anim', name: a.name, text: `アニメ「${a.name}」のコマの画像` });
  if (kind === 'scene' && p.scenes[0]?.name === name) out.push({ at: 'start', text: 'ゲームはこのシーンから始まります（最初のシーン）' });
  if (kind === 'prefab') for (const u of gameModeUses(p, name)) out.push({ at: 'settings', scene: u.scene ? p.scenes.indexOf(u.scene) : undefined, text: `${u.scene ? `シーン「${u.scene.name}」` : 'プロジェクト'}の Game Mode（${GAME_MODE_NAMES[u.key]}）` });
  const code = kind === 'script' ? classUses(p, className(name)) : stringUses(p, name);
  for (const u of code) out.push({ at: 'script', file: u.file, line: u.line, col: u.col, text: `${u.file} ${u.line} 行: ${u.text}` });
  return out;
}

// ---- 複数のオブジェクトをまとめて変える（インスペクター）----
// from のパスを to のパスに。スクリプトのフィールド（B.番号.名前）は、同じ名前のスクリプトの番号にする（なければ null）
export function pathFor(from, to, path) {
  if (!path.startsWith('B.') || from === to) return path;
  const [, i, ...rest] = path.split('.');
  const name = from.scripts[+i]?.name;
  const j = to.scripts.findIndex((s) => s.name === name);
  return j < 0 ? null : `B.${j}.${rest.join('.')}`;
}
// 見せる値を、くらべられる文字にする（ないものはその型の初めの値。スクリプトのフィールドは def。@k は k 番目の成分）
export function pathText(obj, path, def) {
  const [p, part] = path.split('@');
  let v = getPath(obj, p);
  if (v === undefined || v === null) {
    if (p.startsWith('B.')) v = def ?? '';
    else { const t = PATH_TYPES[p]; v = t === 'bool' ? false : t === 'string' ? '' : 0; }
  }
  if (part !== undefined) v = String(v).split(',')[+part] ?? '0';
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v)) v = +v;
  return fmt(v);
}
