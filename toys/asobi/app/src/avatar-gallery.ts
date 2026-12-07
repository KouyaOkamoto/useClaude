// アバターの確認用ページ（avatar.html）。パーツを足したら、ここで全表情・小さいサイズの見え方を確かめる。
import "./style/base.css";
import "./style/avatar.css";
import { AVATAR_FIELDS, DEFAULT_AVATAR, EXPRESSIONS, EXPRESSION_LABELS, randomAvatar, renderAvatar, type AvatarData, type Expression } from "./core/avatar";
import { PLAYER_COLORS } from "./core/session/host-session";
import { clear, h } from "./core/ui/dom";

const app = document.getElementById("app")!;
let base: AvatarData = { ...DEFAULT_AVATAR };
let color = PLAYER_COLORS[1];
let size = 72;

function controls(): HTMLElement {
  const colorSel = h("div", { class: "ag-colors" });
  for (const c of PLAYER_COLORS)
    colorSel.append(h("button", { class: `swatch${c === color ? " on" : ""}`, style: `background:${c}`, title: c, onclick: () => ((color = c), draw()) }));
  const sizeSel = h("select", { onchange: (e: Event) => ((size = Number((e.target as HTMLSelectElement).value)), draw()) });
  for (const s of [32, 48, 72, 120]) sizeSel.append(h("option", { value: String(s), selected: s === size }, `${s}px`));
  return h(
    "div",
    { class: "ag-controls card" },
    h("span", null, "プレイヤー色"),
    colorSel,
    h("span", null, "大きさ"),
    sizeSel,
    h("button", { onclick: () => ((base = randomAvatar()), draw()) }, "基準をランダムに"),
    h("button", { onclick: () => ((base = { ...DEFAULT_AVATAR }), draw()) }, "基準を既定に"),
  );
}

function cell(a: AvatarData, expression: Expression, s = size, c = color): HTMLElement {
  return h("div", { class: "ag-cell" }, renderAvatar(a, { size: s, expression, color: c }));
}

function draw(): void {
  clear(app);
  app.append(controls());

  // パーツごと：行 = 選択肢、列 = 表情（ほかの項目は基準のまま）
  for (const f of AVATAR_FIELDS) {
    const table = h("table", { class: "ag-table" });
    table.append(h("tr", null, h("th", null, f.label), ...EXPRESSIONS.map((e) => h("th", null, EXPRESSION_LABELS[e])), h("th", null, "32px")));
    f.options.forEach((o, id) => {
      const a = { ...base, [f.key]: id } as AvatarData;
      // 色の行は、その色が見えるように形を選んでおく（小物なしだと小物の色が見えない）
      if (f.key === "accColor" && a.acc === 0) a.acc = 4;
      if (f.key === "hairColor" && a.hair === 0) a.hair = 1;
      const name = typeof o === "string" ? o : (o.label ?? String(id));
      table.append(
        h(
          "tr",
          { class: typeof o === "object" && o.hidden ? "hidden-part" : "" },
          h("th", null, f.kind === "color" ? h("span", { class: "swatch", style: `background:${name}` }) : `${id}: ${name}`),
          ...EXPRESSIONS.map((e) => h("td", null, cell(a, e))),
          h("td", null, cell(a, "normal", 32)),
        ),
      );
    });
    app.append(h("section", { class: "card ag-section" }, h("h2", null, `${f.label}（${f.options.length} 種）`), table));
  }

  // ランダム：大きい表示と 32px（ロビーの一覧の大きさ）を並べる
  const rnd = h("div", { class: "ag-grid" });
  const small = h("div", { class: "ag-grid small" });
  for (let i = 0; i < 40; i++) {
    const a = randomAvatar();
    const c = PLAYER_COLORS[i % PLAYER_COLORS.length];
    const e = EXPRESSIONS[i % EXPRESSIONS.length];
    rnd.append(cell(a, e, size, c));
    small.append(cell(a, e, 32, c));
  }
  app.append(
    h("section", { class: "card ag-section" }, h("h2", null, "ランダムな組み合わせ ", h("button", { onclick: draw }, "振り直す")), rnd, h("h3", null, "同じものを 32px で"), small),
  );
}

draw();
