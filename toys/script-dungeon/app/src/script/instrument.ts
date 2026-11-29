// ユーザースクリプトの検査と書き換え。
// - AST ノード数の上限を確かめる
// - ループの本体と関数の入口に __sd_tick() を差し込み、ステップ数を数えられるようにする
import { parse, type Node } from "acorn";
import { AST_NODE_LIMIT } from "../sim/data";

export interface Prepared { code: string; nodes: number }
export class ScriptError extends Error {}

const RESERVED = /^__sd_/;

export function prepare(src: string): Prepared {
  let ast: Node;
  try {
    ast = parse(src, { ecmaVersion: 2022, sourceType: "script", locations: true });
  } catch (e) {
    const err = e as SyntaxError & { loc?: { line: number; column: number } };
    const where = err.loc ? `${err.loc.line}行目 ${err.loc.column + 1}文字目` : "";
    throw new ScriptError(`構文エラー ${where}: ${err.message.replace(/\s*\(\d+:\d+\)$/, "")}`);
  }

  const inserts: { at: number; text: string; order: number }[] = [];
  let nodes = 0;
  let order = 0;
  const ins = (at: number, text: string) => inserts.push({ at, text, order: order++ });
  const tickBody = (body: Node) => {
    if (body.type === "BlockStatement") ins(body.start + 1, "__sd_tick();");
    else { ins(body.start, "{__sd_tick();"); ins(body.end, "}"); }
  };

  const visit = (n: Node) => {
    nodes++;
    const any = n as unknown as Record<string, unknown>;
    if (n.type === "Identifier" && RESERVED.test(any.name as string)) throw new ScriptError(`__sd_ で始まる名前は使えない（${any.name}）`);
    switch (n.type) {
      case "ForStatement": case "ForInStatement": case "ForOfStatement": case "WhileStatement": case "DoWhileStatement":
        tickBody(any.body as Node);
        break;
      case "FunctionDeclaration": case "FunctionExpression":
        ins((any.body as Node).start + 1, "__sd_tick();");
        break;
      case "ArrowFunctionExpression": {
        const b = any.body as Node;
        if (b.type === "BlockStatement") ins(b.start + 1, "__sd_tick();");
        else { ins(b.start, "(__sd_tick(),"); ins(b.end, ")"); }
        break;
      }
    }
    for (const k of Object.keys(any)) {
      if (k === "loc") continue;
      const v = any[k];
      if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === "string") visit(c); }
      else if (v && typeof v === "object" && typeof (v as Node).type === "string") visit(v as Node);
    }
  };
  visit(ast);
  if (nodes > AST_NODE_LIMIT) throw new ScriptError(`スクリプトが大きすぎる（AST ノード ${nodes} 個 / 上限 ${AST_NODE_LIMIT}）`);

  // 後ろから差し込む。同じ位置では、閉じ括弧は内側（後に登録したもの）を先に、開き括弧は外側を先に置く
  inserts.sort((a, b) => b.at - a.at || b.order - a.order);
  let code = src;
  for (const i of inserts) code = code.slice(0, i.at) + i.text + code.slice(i.at);
  return { code, nodes };
}
