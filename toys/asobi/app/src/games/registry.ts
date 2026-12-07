// 親機用のゲーム一覧。src/games/<id>/index.ts を足すだけで登録される
import type { GameModule } from "../core/game/types";

const mods = import.meta.glob<{ default: GameModule }>("./*/index.ts", { eager: true });

export const GAMES: GameModule[] = Object.entries(mods)
  .map(([path, m]) => {
    const dir = path.split("/")[1];
    if (m.default.meta.id !== dir) console.warn(`ゲームの id（${m.default.meta.id}）とディレクトリ名（${dir}）が違う`);
    return m.default;
  })
  .sort((a, b) => Number(!!a.meta.sample) - Number(!!b.meta.sample) || a.meta.name.localeCompare(b.meta.name, "ja"));

export function findGame(id: string): GameModule | undefined {
  return GAMES.find((g) => g.meta.id === id);
}
