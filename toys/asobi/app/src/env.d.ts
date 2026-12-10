/** ビルドごとの id（親機とコントローラの版の食い違いを見つけるため） */
declare const __BUILD_ID__: string;

/** 3D モデル（OBJ）の文字列 */
declare module "*.obj?raw" {
  const text: string;
  export default text;
}
