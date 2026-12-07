// 部品見本：汎用コントローラの全部品・手番の人だけ違う画面・カスタムコントローラを試すサンプル
import type { GameModule, GamePlayer, HostGame, HostGameContext } from "../../core/game/types";
import type { UiScreen } from "../../core/ui/types";
import { clear, h } from "../../core/ui/dom";

const PAGES = ["ボタン", "十字キー・スティック", "選択・入力", "手番", "カスタム"] as const;

class Gallery implements HostGame {
  private ctx!: HostGameContext;
  private page = new Map<string, number>();
  private turn = 0;
  private readonly log = h("ol", { class: "gal-log", reversed: true });
  private readonly turnEl = h("div", { class: "gal-turn" });

  init(ctx: HostGameContext): void {
    this.ctx = ctx;
    ctx.root.append(
      h(
        "div",
        { class: "gallery" },
        h("p", { class: "muted" }, "スマホの上のタブで部品を切り替えて触ってみる。届いたイベントがここに出ます。"),
        this.turnEl,
        h("button", { onclick: () => ctx.end({ title: "部品見本 おわり", message: "動作確認用のサンプルです", ranking: ctx.players().map((p) => ({ player: p.id })) }) }, "終わる（結果画面へ）"),
        this.log,
      ),
    );
    this.refresh();
  }

  private screen(p: GamePlayer): UiScreen {
    const i = this.page.get(p.id) ?? 0;
    const tabs: UiScreen["body"][number] = {
      type: "row",
      children: PAGES.map((name, k) => ({ type: "button", id: `tab:${k}`, label: name, size: "m", tone: k === i ? "primary" : "normal" })),
    };
    const body: UiScreen["body"] = [tabs];
    switch (i) {
      case 0:
        body.push(
          { type: "button", id: "big", label: "押す", size: "xl", tone: "primary" },
          { type: "row", children: [{ type: "button", id: "hold", label: "長押し", hold: true }, { type: "button", id: "danger", label: "赤", tone: "danger" }, { type: "button", id: "off", label: "押せない", disabled: true }] },
        );
        break;
      case 1:
        body.push({ type: "row", children: [{ type: "dpad", id: "pad" }, { type: "stick", id: "stick", rate: 20 }] });
        break;
      case 2:
        body.push(
          { type: "choices", id: "pick", options: [{ value: "a", label: "りんご" }, { value: "b", label: "みかん" }, { value: "c", label: "ぶどう（売り切れ）", disabled: true }] },
          { type: "choices", id: "multi", multi: true, options: [{ value: "x", label: "X" }, { value: "y", label: "Y" }, { value: "z", label: "Z" }] },
          { type: "text", id: "text", label: "ひとこと", placeholder: "なにか書く", maxLength: 20 },
          { type: "number", id: "num", label: "数", min: 0, max: 10, value: 3 },
        );
        break;
      case 3: {
        const players = this.ctx.players();
        const cur = players[this.turn % Math.max(1, players.length)];
        body.push(
          cur?.id === p.id
            ? { type: "button", id: "roll", label: "🎲 ルーレットを回す", size: "xl", tone: "primary" }
            : { type: "wait", text: `${cur?.icon ?? ""} ${cur?.name ?? ""} さんの番です` },
        );
        break;
      }
      case 4:
        body.push({ type: "message", text: "下はゲームが自前で描く画面（controller.ts）", size: "s" }, { type: "custom", game: "ui-gallery", props: { color: p.color } });
        break;
    }
    return { key: `gal${i}`, accent: p.color, body };
  }

  private refresh(): void {
    this.ctx.setUi("all", (p) => this.screen(p));
    const players = this.ctx.players();
    const cur = players[this.turn % Math.max(1, players.length)];
    clear(this.turnEl);
    if (cur) this.turnEl.append(`手番: ${cur.icon} ${cur.name}`);
  }

  private add(text: string, p: GamePlayer): void {
    this.log.prepend(h("li", { style: `color:${p.color}` }, `${p.icon} ${p.name}: ${text}`));
    while (this.log.childElementCount > 40) this.log.lastElementChild?.remove();
  }

  onInput({ player, event, channel }: Parameters<HostGame["onInput"]>[0]): void {
    if (event.kind === "press" && event.id.startsWith("tab:")) {
      this.page.set(player.id, Number(event.id.slice(4)));
      this.ctx.setUi(player, this.screen(player));
      return;
    }
    if (event.kind === "press" && event.id === "roll") {
      this.add(`ルーレット → ${1 + Math.floor(Math.random() * 6)}`, player);
      this.turn++;
      this.ctx.sound("ok");
      this.refresh();
      return;
    }
    if (event.kind === "stick") return void (this.turnEl.dataset.stick = `${event.x},${event.y}`);
    const { kind, id, at, ...rest } = event as unknown as Record<string, unknown>;
    void at;
    this.add(`[${channel}] ${kind} ${id} ${Object.keys(rest).length ? JSON.stringify(rest) : ""}`, player);
    if (kind === "press" && id === "big") this.ctx.vibrate(player, 80);
  }

  onCustom(p: GamePlayer, data: unknown): void {
    this.add(`custom ${JSON.stringify(data)}`, p);
    this.ctx.sendCustom(p, { echo: data, at: Math.round(this.ctx.now()) });
  }

  onPlayerLeave(): void {
    this.refresh();
  }

  dispose(): void {}
}

const mod: GameModule = {
  meta: { id: "ui-gallery", name: "部品見本", icon: "🧩", description: "汎用コントローラの部品・手番の切り替え・カスタム画面を試す", minPlayers: 1, maxPlayers: 8, joinInProgress: true, sample: true },
  create: () => new Gallery(),
};
export default mod;
