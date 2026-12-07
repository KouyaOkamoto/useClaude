// スマホのアバター編集画面（名前の入力もここ）。
// 上に大きなプレビュー、下（親指の届くところ）にパーツのタブと選択肢。片手・縦画面で使う。
// 変えるたびに onChange を呼ぶ（ロビーにいるなら、すぐ親機に送られる）。
import { AVATAR_FIELDS, EXPRESSIONS, EXPRESSION_LABELS, renderAvatar, randomAvatar, selectableIds, avatarEquals, type AvatarData, type AvatarField, type Expression } from "../core/avatar";
import { clear, h } from "../core/ui/dom";
import { vibrate } from "../core/util/device";

interface Tab {
  label: string;
  shape: AvatarField;
  color?: AvatarField;
  /** 選択肢の絵の見せる範囲（目・口などは顔を拡大して見せる） */
  viewBox?: string;
}

const TABS: Tab[] = [
  { label: "かお", shape: "face", color: "skin" },
  { label: "かみ", shape: "hair", color: "hairColor" },
  { label: "め", shape: "eyes", viewBox: "24 30 52 34" },
  { label: "まゆ", shape: "brows", viewBox: "24 30 52 34" },
  { label: "くち", shape: "mouth", viewBox: "30 44 40 28" },
  { label: "こもの", shape: "acc", color: "accColor" },
];

export interface AvatarEditorOptions {
  avatar: AvatarData;
  name: string;
  /** プレイヤー色（参加前は無い） */
  color?: string;
  title: string;
  doneLabel?: string;
  onChange: (a: AvatarData) => void;
  onName: (name: string) => void;
  onDone: () => void;
}

export class AvatarEditor {
  readonly el = h("section", { class: "av-editor", "data-testid": "avatar-editor" });
  private avatar: AvatarData;
  private readonly history: AvatarData[] = [];
  private tab = 0;
  private expr: Expression = "normal";
  private readonly preview = h("div", { class: "av-preview", "data-testid": "avatar-preview" });
  private readonly options = h("div", { class: "av-options" });
  private readonly tabsEl = h("div", { class: "av-tabs", role: "tablist" });
  private readonly undoBtn: HTMLButtonElement;
  private readonly nameInput: HTMLInputElement;

  constructor(private readonly opts: AvatarEditorOptions) {
    this.avatar = { ...opts.avatar };
    this.undoBtn = h("button", { class: "av-tool", "data-testid": "avatar-undo", onclick: () => this.undo() }, "↶ 元に戻す");
    this.nameInput = h("input", { class: "av-name", value: opts.name, maxLength: 12, enterKeyHint: "done", placeholder: "なまえ", "aria-label": "名前", "data-testid": "avatar-name" });
    const saveName = () => {
      const v = this.nameInput.value.trim();
      if (v) opts.onName(v);
    };
    this.nameInput.addEventListener("change", saveName);
    this.nameInput.addEventListener("keydown", (e) => e.key === "Enter" && this.nameInput.blur());

    const exprRow = h("div", { class: "av-exprs" });
    for (const e of EXPRESSIONS)
      exprRow.append(h("button", { class: `av-expr${e === this.expr ? " on" : ""}`, "data-expr": e, title: EXPRESSION_LABELS[e], onclick: () => this.setExpr(e) }, EXPRESSION_LABELS[e]));

    this.el.append(
      h("div", { class: "av-head" }, h("h2", null, opts.title)),
      h("div", { class: "av-top" }, this.preview, exprRow, h("div", { class: "av-name-row" }, this.nameInput)),
      h(
        "div",
        { class: "av-bottom" },
        h("div", { class: "av-tools" }, h("button", { class: "av-tool", "data-testid": "avatar-random", onclick: () => this.randomize() }, "🎲 ランダム"), this.undoBtn),
        this.tabsEl,
        this.options,
        h("button", { class: "primary big av-done", "data-testid": "avatar-done", onclick: () => (saveName(), opts.onDone()) }, opts.doneLabel ?? "できた"),
      ),
    );
    this.renderTabs();
    this.refresh();
  }

  get value(): AvatarData {
    return { ...this.avatar };
  }

  /** プレイヤー色が決まった・変わったとき */
  setColor(color: string | undefined): void {
    this.opts.color = color;
    this.refresh();
  }

  private setExpr(e: Expression): void {
    this.expr = e;
    this.el.querySelectorAll<HTMLElement>(".av-expr").forEach((b) => b.classList.toggle("on", b.dataset.expr === e));
    this.renderPreview();
  }

  private set(next: AvatarData): void {
    if (avatarEquals(next, this.avatar)) return;
    this.history.push(this.avatar);
    if (this.history.length > 50) this.history.shift();
    this.avatar = next;
    vibrate(8);
    this.opts.onChange({ ...next });
    this.refresh();
  }

  private pick(field: AvatarField, id: number): void {
    this.set({ ...this.avatar, [field]: id });
  }

  private randomize(): void {
    this.set(randomAvatar());
  }

  private undo(): void {
    const prev = this.history.pop();
    if (!prev) return;
    this.avatar = prev;
    this.opts.onChange({ ...prev });
    this.refresh();
  }

  private renderTabs(): void {
    clear(this.tabsEl);
    TABS.forEach((t, i) =>
      this.tabsEl.append(
        h("button", { class: `av-tab${i === this.tab ? " on" : ""}`, role: "tab", "aria-selected": String(i === this.tab), "data-tab": t.shape, onclick: () => ((this.tab = i), this.renderTabs(), this.renderOptions()) }, t.label),
      ),
    );
  }

  private refresh(): void {
    this.renderPreview();
    this.renderOptions();
    this.undoBtn.disabled = this.history.length === 0;
  }

  private renderPreview(): void {
    clear(this.preview);
    this.preview.append(renderAvatar(this.avatar, { size: 200, expression: this.expr, color: this.opts.color }));
  }

  private renderOptions(): void {
    const t = TABS[this.tab];
    const scroll = this.options.scrollTop;
    clear(this.options);
    if (t.color) {
      const colors = AVATAR_FIELDS.find((f) => f.key === t.color)!;
      const row = h("div", { class: "av-colors", "aria-label": colors.label });
      for (const id of selectableIds(t.color)) {
        const c = colors.options[id] as string;
        const on = this.avatar[t.color] === id;
        row.append(h("button", { class: `swatch${on ? " on" : ""}`, style: `background:${c}`, "aria-label": `${colors.label} ${id + 1}`, "aria-pressed": String(on), "data-field": t.color, "data-id": id, onclick: () => this.pick(t.color!, id) }));
      }
      this.options.append(row);
    }
    const shape = AVATAR_FIELDS.find((f) => f.key === t.shape)!;
    const grid = h("div", { class: "av-grid" });
    for (const id of selectableIds(t.shape)) {
      const a = { ...this.avatar, [t.shape]: id } as AvatarData;
      const svg = renderAvatar(a, { size: 64, color: this.opts.color, frame: t.viewBox ? "none" : "circle" });
      if (t.viewBox) svg.setAttribute("viewBox", t.viewBox);
      const label = (shape.options[id] as { label?: string }).label ?? String(id);
      const on = this.avatar[t.shape] === id;
      grid.append(h("button", { class: `av-opt${on ? " on" : ""}`, "aria-pressed": String(on), "data-field": t.shape, "data-id": id, onclick: () => this.pick(t.shape, id) }, svg, h("span", null, label)));
    }
    this.options.append(grid);
    this.options.scrollTop = scroll;
  }
}
