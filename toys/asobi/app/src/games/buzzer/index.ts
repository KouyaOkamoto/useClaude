// 早押しボタン（基盤の検証用サンプル）
// 親機に「押せ！」が出た瞬間からの反応時間を、2通りで比べる:
//   補正あり: コントローラで押した時刻（event.at）をクロックオフセットで親機の時計に直したもの
//   補正なし: 親機に届いた時刻（通信の遅れがそのまま乗る）
// 「受信を遅らせる（実験）」で、特定のプレイヤーの通信が遅い状況を作って比べられる。
import type { GameInput, GameModule, GamePlayer, HostGame, HostGameContext } from "../../core/game/types";
import type { UiScreen } from "../../core/ui/types";
import { clear, h } from "../../core/ui/dom";

type Phase = "ready" | "armed" | "open" | "judged";

interface Press {
  player: GamePlayer;
  /** 補正ありの反応時間（ms、負ならフライング）。推定できなければ null */
  corrected: number | null;
  /** 補正なしの反応時間（ms） */
  raw: number;
}

class Buzzer implements HostGame {
  private ctx!: HostGameContext;
  private phase: Phase = "ready";
  private signalAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private presses: Press[] = [];
  private points = new Map<string, number>();
  private useCorrection = true;
  private fakeDelay = new Map<string, number>();
  private round = 0;
  private readonly el = h("div", { class: "buzzer" });

  init(ctx: HostGameContext): void {
    this.ctx = ctx;
    ctx.root.append(this.el);
    this.render();
    this.sendUi();
  }

  private start(): void {
    this.round++;
    this.presses = [];
    this.phase = "armed";
    this.render();
    this.sendUi();
    const wait = 1500 + Math.random() * 2500;
    this.timer = setTimeout(() => {
      this.phase = "open";
      this.signalAt = this.ctx.now();
      this.ctx.sound("go");
      this.render();
      // 全員押すか、最初の押下から 2 秒で締める
      this.timer = setTimeout(() => this.judge(), 5000);
    }, wait);
  }

  onInput({ player, event, hostAt, receivedAt }: GameInput): void {
    if (event.kind === "press" && event.id === "start" && this.phase !== "armed" && this.phase !== "open") return this.start();
    if (event.kind !== "press" || event.id !== "buzz") return;
    if (this.phase !== "armed" && this.phase !== "open") return;
    if (this.presses.some((p) => p.player.id === player.id)) return;
    const delay = this.fakeDelay.get(player.id) ?? 0;
    const doPress = () => {
      if (this.phase !== "armed" && this.phase !== "open") return;
      // armed 中（合図前）に押したら、合図の時刻が決まっていないので大きな負の値（フライング）
      const ref = this.phase === "open" ? this.signalAt : Infinity;
      const press: Press = {
        player,
        corrected: hostAt == null ? null : hostAt - ref,
        raw: receivedAt + delay - ref,
      };
      this.presses.push(press);
      this.ctx.setUi(player, { key: "pressed", accent: player.color, body: [{ type: "message", text: "押した！", size: "xl", tone: "primary" }, { type: "wait", text: "結果を待っています" }] });
      this.ctx.vibrate(player, 40);
      if (this.presses.length === 1 && this.phase === "open") {
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => this.judge(), 2000);
      }
      if (this.presses.length >= this.ctx.players().filter((p) => p.status === "connected").length) {
        if (this.timer) clearTimeout(this.timer);
        // 遅らせた受信が届くのを少し待つ
        this.timer = setTimeout(() => this.judge(), 50);
      }
      this.render();
    };
    if (delay > 0) setTimeout(doPress, delay);
    else doPress();
  }

  private score(p: Press): number | null {
    return this.useCorrection ? p.corrected : p.raw;
  }

  private ranked(): Press[] {
    const v = (p: Press) => {
      const s = this.score(p);
      return s == null || s < 0 ? Infinity : s;
    };
    return [...this.presses].sort((a, b) => v(a) - v(b));
  }

  private judge(): void {
    if (this.phase === "judged" || this.phase === "ready") return;
    if (this.timer) clearTimeout(this.timer);
    this.phase = "judged";
    const ranked = this.ranked();
    const winner = ranked.find((p) => (this.score(p) ?? -1) >= 0);
    if (winner) {
      this.points.set(winner.player.id, (this.points.get(winner.player.id) ?? 0) + 1);
      this.ctx.sound("ok");
    }
    this.ctx.setUi("all", (pl) => {
      const i = ranked.findIndex((r) => r.player.id === pl.id);
      const pr = ranked[i];
      const s = pr ? this.score(pr) : null;
      // 自分の顔を表情つきで（1着は喜び・フライングは驚き・押さなかったら悲しみ）
      const expression = !pr ? "sad" : s != null && s < 0 ? "surprised" : pr === winner ? "joy" : "normal";
      const body: UiScreen["body"] = [{ type: "avatar", expression, size: "s" }];
      if (!pr) body.push({ type: "message", text: "押しませんでした", size: "l" });
      else if (s == null) body.push({ type: "message", text: "時刻を補正できませんでした", size: "m" });
      else if (s < 0) body.push({ type: "message", text: "フライング！", size: "xl", tone: "danger" });
      else body.push({ type: "message", text: pr === winner ? "1着！" : `${i + 1}着`, size: "xl", tone: pr === winner ? "primary" : "normal" }, { type: "message", text: `${(s / 1000).toFixed(3)} 秒`, size: "l" });
      body.push({ type: "message", text: `ポイント ${this.points.get(pl.id) ?? 0}`, size: "s" }, { type: "button", id: "start", label: "次のラウンド", size: "m" });
      return { key: "judged", accent: pl.color, body };
    });
    this.render();
  }

  private sendUi(): void {
    if (this.phase === "ready") {
      this.ctx.setUi("all", (p) => ({ key: "ready", accent: p.color, body: [{ type: "message", text: "親機に「押せ！」が出たら押す", size: "m" }, { type: "button", id: "start", label: "スタート", size: "l" }] }));
    } else if (this.phase === "armed") {
      // 合図の前からボタンは出しておく（合図を見てから画面が変わるのを待たせない）
      this.ctx.setUi("all", (p) => ({ key: "buzz", accent: p.color, body: [{ type: "button", id: "buzz", label: "押す！", size: "xl", tone: "primary" }, { type: "message", text: "親機の画面を見て", size: "s" }] }));
    }
  }

  private fmt(v: number | null): string {
    if (v == null) return "—";
    if (v < 0) return "フライング";
    return `${(v / 1000).toFixed(3)} 秒`;
  }

  private render(): void {
    clear(this.el);
    const sig = h("div", { class: `bz-signal ${this.phase}`, "data-testid": "bz-signal" }, this.phase === "ready" ? `ラウンド ${this.round + 1}` : this.phase === "armed" ? "まだ…" : this.phase === "open" ? "押せ！" : "判定");
    const toggle = h("label", { class: "bz-toggle" }, h("input", { type: "checkbox", checked: this.useCorrection, "data-testid": "bz-correction", onchange: (e: Event) => ((this.useCorrection = (e.target as HTMLInputElement).checked), this.phase === "judged" ? this.rejudge() : this.render()) }), " クロック補正で判定する");
    const startBtn = h("button", { class: "primary big", disabled: this.phase === "armed" || this.phase === "open", "data-testid": "bz-start", onclick: () => this.start() }, this.round ? "次のラウンド" : "スタート");

    const ranked = this.ranked();
    const table = h("table", { class: "grid bz-table", "data-testid": "bz-table" }, h("tr", null, h("th", null, "順位"), h("th", null, "プレイヤー"), h("th", null, "補正あり"), h("th", null, "補正なし（受信時刻）"), h("th", null, "RTT"), h("th", null, "時計のずれ"), h("th", null, "受信を遅らせる（実験）"), h("th", null, "pt")));
    const players = [...this.ctx.players()].sort((a, b) => {
      const ia = ranked.findIndex((r) => r.player.id === a.id), ib = ranked.findIndex((r) => r.player.id === b.id);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    for (const p of players) {
      const pr = this.presses.find((x) => x.player.id === p.id);
      const rank = pr ? ranked.indexOf(pr) + 1 : null;
      const c = this.ctx.clock(p);
      const rtt = this.ctx.rtt(p);
      const sel = h("select", { onchange: (e: Event) => this.fakeDelay.set(p.id, Number((e.target as HTMLSelectElement).value)) }, ...[0, 50, 100, 200, 400].map((ms) => h("option", { value: ms, selected: (this.fakeDelay.get(p.id) ?? 0) === ms }, ms ? `+${ms}ms` : "なし")));
      table.append(
        h(
          "tr",
          { style: `--pc:${p.color}` },
          h("td", null, this.phase === "judged" && rank ? `${rank}` : pr ? "✔" : ""),
          h("td", null, h("span", { class: "bz-player" }, this.ctx.avatar(p, { size: 32, expression: this.phase === "judged" && rank === 1 ? "joy" : "normal" }), p.name)),
          h("td", { class: this.useCorrection ? "bz-used" : "" }, pr ? this.fmt(pr.corrected) : ""),
          h("td", { class: this.useCorrection ? "" : "bz-used" }, pr ? this.fmt(pr.raw) : ""),
          h("td", null, rtt == null ? "—" : `${Math.round(rtt)}ms`),
          h("td", null, c.offset == null ? "—" : `${Math.round(c.offset)}ms ±${Math.round(c.uncertainty ?? 0)}`),
          h("td", null, sel),
          h("td", null, String(this.points.get(p.id) ?? 0)),
        ),
      );
    }
    this.el.append(
      sig,
      h("div", { class: "bz-controls" }, startBtn, toggle, h("button", { onclick: () => this.finish() }, "終了して結果へ")),
      table,
      h("p", { class: "muted small" }, "「補正あり」は押した瞬間のスマホの時刻を、ping/pong で推定した時計のずれで親機の時刻に直して比べます。「受信を遅らせる」は親機に届いた時刻だけを遅らせる実験用の設定で、補正ありの判定には影響しないはずです。"),
    );
  }

  private rejudge(): void {
    // 判定方式を切り替えたら、同じ押下で判定し直す（ポイントは付け直さない）
    this.render();
  }

  private finish(): void {
    const ranking = [...this.ctx.players()].sort((a, b) => (this.points.get(b.id) ?? 0) - (this.points.get(a.id) ?? 0)).map((p) => ({ player: p.id, score: `${this.points.get(p.id) ?? 0} pt` }));
    this.ctx.end({ title: "早押し 結果", ranking });
  }

  onPlayerJoin(p: GamePlayer): void {
    this.render();
    if (this.phase === "ready") this.sendUi();
    else this.ctx.setUi(p, { body: [{ type: "wait", text: "次のラウンドから参加できます" }] });
  }
  onPlayerLeave(): void {
    this.render();
  }
  onPlayerReturn(): void {
    this.render();
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
  }
}

const mod: GameModule = {
  meta: { id: "buzzer", name: "早押しボタン", icon: "🔔", description: "「押せ！」が出たら早く押した人の勝ち。クロック補正の有無で判定を比べられる", minPlayers: 1, maxPlayers: 8, joinInProgress: true, sample: true },
  create: () => new Buzzer(),
};
export default mod;
