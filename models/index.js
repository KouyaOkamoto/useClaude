// 再利用できる 3D モデルの一覧。モデル鑑賞（toys/model-viewer）はここから読む。
// 新しいモデルを足したら1行追加する。
export const MODELS = [
  { id: "strider", load: () => import("./strider.js").then(m => ({ meta: m.meta, palettes: m.PALETTES, create: m.createStrider })) },
  { id: "strider-mk2", load: () => import("./strider-mk2.js").then(m => ({ meta: m.meta, palettes: m.PALETTES, create: m.createStriderMk2 })) },
  { id: "kestrel", load: () => import("./kestrel.js").then(m => ({ meta: m.meta, palettes: m.PALETTES, create: m.createKestrel })) },
  { id: "goshawk", load: () => import("./goshawk.js").then(m => ({ meta: m.meta, palettes: m.PALETTES, create: m.createGoshawk })) },
  { id: "aquila", load: () => import("./aquila.js").then(m => ({ meta: m.meta, palettes: m.PALETTES, create: m.createAquila })) },
];
