// 再利用できる 3D モデルの一覧。モデル鑑賞（toys/model-viewer）はここから読む。
// 新しいモデルを足したら1行追加する。
export const MODELS = [
  { id: "strider", load: () => import("./strider.js").then(m => ({ meta: m.meta, palettes: m.PALETTES, create: m.createStrider })) },
];
