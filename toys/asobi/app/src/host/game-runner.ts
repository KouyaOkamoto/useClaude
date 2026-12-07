// 親機でゲームモジュールを動かす係：コンテキストを作り、セッションの出来事をゲームに渡し、毎フレーム tick を呼ぶ
import type { GameModule, GamePlayer, GameResult, HostGame, HostGameContext, UiTarget } from "../core/game/types";
import type { HostPlayer, HostSession } from "../core/session/host-session";
import type { UiScreen } from "../core/ui/types";
import type { Unsubscribe } from "../core/util/emitter";
import { sound } from "../core/util/sound";
import { clear } from "../core/ui/dom";
import { avatarImage, renderAvatar } from "../core/avatar/render";

export class GameRunner {
  private game: HostGame | null = null;
  private readonly participants = new Set<string>();
  private unsubs: Unsubscribe[] = [];
  private raf = 0;
  private ended = false;

  constructor(
    readonly module: GameModule,
    private readonly session: HostSession,
    private readonly root: HTMLElement,
    private readonly onEnd: (r: GameResult) => void,
  ) {}

  private resolve(t: UiTarget): HostPlayer[] {
    if (t === "all") return this.players();
    const list = Array.isArray(t) ? t : [t];
    return list.map((p) => this.session.players.get(p.id)).filter((p): p is HostPlayer => !!p && this.participants.has(p.id));
  }

  private players(): HostPlayer[] {
    return this.session.list().filter((p) => this.participants.has(p.id));
  }

  isParticipant(p: HostPlayer): boolean {
    return this.participants.has(p.id);
  }

  async start(): Promise<void> {
    const s = this.session;
    for (const p of s.active()) this.participants.add(p.id);
    const ctx: HostGameContext = {
      root: this.root,
      meta: this.module.meta,
      players: () => this.players(),
      player: (id) => (this.participants.has(id) ? s.players.get(id) : undefined),
      setUi: (t, screen) => {
        for (const p of this.resolve(t)) s.setUi(p, typeof screen === "function" ? screen(p) : screen);
      },
      sendCustom: (t, data) => {
        for (const p of this.resolve(t)) s.send(p, "custom", { game: this.module.meta.id, data });
      },
      vibrate: (t, pattern) => {
        for (const p of this.resolve(t)) s.send(p, "vibrate", { pattern });
      },
      sound: (name, t) => {
        if (!t) sound.play(name);
        else for (const p of this.resolve(t)) s.send(p, "sound", { name });
      },
      avatar: (p, o) => renderAvatar(p.avatar, { ...o, color: p.color, title: p.name }),
      avatarImage: (p, o) => avatarImage(p.avatar, { ...o, color: p.color }),
      now: () => performance.now(),
      rtt: (p) => s.players.get(p.id)?.clock.rtt ?? null,
      clock: (p) => {
        const c = s.players.get(p.id)?.clock;
        return { offset: c?.offset ?? null, uncertainty: c?.uncertainty ?? null };
      },
      end: (r) => this.finish(r),
    };
    const game = this.module.create();
    this.game = game;
    clear(this.root);

    this.unsubs.push(
      s.control.on((i) => this.participants.has(i.player.id) && this.safe(() => game.onInput({ ...i, player: i.player as GamePlayer }))),
      s.custom.on((p, id, data) => id === this.module.meta.id && this.participants.has(p.id) && this.safe(() => game.onCustom?.(p, data))),
      s.statusChanged.on((p, st) => {
        if (!this.participants.has(p.id)) return;
        if (st === "disconnected") this.safe(() => game.onPlayerLeave?.(p, "disconnected"));
      }),
      s.resumed.on((p) => this.participants.has(p.id) && this.safe(() => game.onPlayerReturn?.(p))),
      s.left.on((p) => {
        if (!this.participants.delete(p.id)) return;
        this.safe(() => game.onPlayerLeave?.(p, "left"));
      }),
      s.joined.on((p) => {
        if (this.module.meta.joinInProgress && this.players().length < this.module.meta.maxPlayers) {
          this.participants.add(p.id);
          this.safe(() => game.onPlayerJoin?.(p));
        } else s.setUi(p, waitingScreen(this.module.meta.name));
      }),
    );
    // 参加していない人（途中参加不可）は待機画面
    for (const p of s.list()) if (!this.participants.has(p.id)) s.setUi(p, waitingScreen(this.module.meta.name));

    await game.init(ctx);
    let last = performance.now();
    const loop = (now: number) => {
      if (this.ended) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (game.tick) this.safe(() => game.tick!(dt, now));
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private safe(f: () => void): void {
    try {
      f();
    } catch (e) {
      console.error(`[${this.module.meta.id}]`, e);
    }
  }

  private finish(r: GameResult): void {
    if (this.ended) return;
    this.stop();
    this.onEnd(r);
  }

  /** 中断・終了。ゲームを片付け、全員の画面をロビーに戻す */
  stop(): void {
    if (this.ended) return;
    this.ended = true;
    cancelAnimationFrame(this.raf);
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
    if (this.game) this.safe(() => this.game!.dispose());
    this.game = null;
    clear(this.root);
  }
}

export function waitingScreen(gameName: string): UiScreen {
  return { key: "waiting", body: [{ type: "wait", text: `「${gameName}」の最中です。次のゲームから参加できます` }] };
}
