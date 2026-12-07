// コントローラ用：カスタムコントローラ画面（src/games/<id>/controller.ts）を必要なときだけ読み込む
import type { CustomController } from "../core/game/types";

const loaders = import.meta.glob<{ default: CustomController }>("./*/controller.ts");

export async function loadCustomController(game: string): Promise<CustomController | null> {
  const load = loaders[`./${game}/controller.ts`];
  return load ? (await load()).default : null;
}
