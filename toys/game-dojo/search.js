// コンテンツブラウザの検索の書き方（「type:prefab tag:Enemy」「code:LoadScene OR -is:used」など）。画面には触らない
import * as P from './project.js';

// 種類の名前（日本語でもよい）
const TYPES = {
  folder: ['folder', 'フォルダ'], scene: ['scene', 'シーン'], script: ['script', 'スクリプト'], prefab: ['prefab', 'プレハブ'],
  image: ['image', '画像'], sound: ['sound', 'audio', '音'], anim: ['anim', 'animation', 'flipbook', 'アニメ'],
};
const KEYS = { type: 'type', 種類: 'type', tag: 'tag', タグ: 'tag', has: 'has', 部品: 'has', code: 'code', コード: 'code', in: 'in', フォルダ: 'in', is: 'is', name: 'name', 名前: 'name' };

// 文字列 → [[{ key, values, not }...]...]。外側はどれか 1 つ（OR か |）、内側は全部（空白）。"..." は空白も入れて 1 つの言葉。
// 書いている途中の「tag:」（値がまだない）は、ないものとして扱う
export function parseQuery(text) {
  const groups = [[]];
  // 言葉のはじめの - は「でない」。「:」のうしろは , で区切って並べられる（どれか 1 つ）
  const re = /[|｜]|([-－]?)(?:([^\s:："|｜]+)[:：])?((?:"[^"]*(?:"|$)|[^\s"|｜])*)/gu;
  for (let m; re.lastIndex < text.length && (m = re.exec(text));) {
    if (!m[0]) { re.lastIndex++; continue; }
    if (/^[|｜]$/.test(m[0]) || m[0] === 'OR') { groups.push([]); continue; }
    if (m[0] === 'AND') continue; // 空白と同じ
    const key = KEYS[m[2]?.toLowerCase()];
    // 知らない「なにか:」は、ふつうの言葉として探す
    const raw = key ? m[3] : (m[2] ? `${m[2]}:` : '') + m[3];
    const parts = key ? raw.match(/(?:"[^"]*"?|[^,、"])+/gu) ?? [] : [raw];
    const values = parts.map((s) => s.replaceAll('"', '').trim().toLowerCase()).filter(Boolean);
    if (values.length) groups.at(-1).push({ key: key ?? 'name', values, not: !!m[1] });
  }
  return groups.filter((g) => g.length);
}

// a = コンテンツブラウザの { kind, item | path } の中のオブジェクト（プレハブは子も、シーンは置いてあるもの全部）
const objectsOf = (a) => (a.kind === 'prefab' ? [a.item, ...(a.item.kids ?? [])] : a.kind === 'scene' ? a.item.objects ?? [] : []);
const tagsOf = (o) => String(o.tag ?? '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
const partsOf = (o) => [...Object.keys(P.COMPONENTS).filter((k) => o[k]).map((k) => P.COMPONENTS[k].title), ...(o.scripts ?? []).map((s) => s.name)].map((s) => s.toLowerCase());

const TESTS = {
  name: (a, v, h) => h.name.toLowerCase().includes(v),
  type: (a, v) => TYPES[a.kind].some((t) => t.startsWith(v)),
  // Enemy は Enemy.Boss にも合う。書いている途中（Ene）でも合う
  tag: (a, v) => objectsOf(a).some((o) => tagsOf(o).some((t) => t.startsWith(v))),
  has: (a, v) => objectsOf(a).some((o) => partsOf(o).some((t) => t.startsWith(v))),
  code: (a, v) => a.kind === 'script' && a.item.code.toLowerCase().includes(v),
  in: (a, v, h) => h.where.toLowerCase().split('/').some((f) => f.startsWith(v)) || h.where.toLowerCase().startsWith(v),
  is: (a, v, h) => {
    if (a.kind === 'folder') return false;
    if ('unused'.startsWith(v) || '未使用'.startsWith(v)) return !h.used();
    if ('used'.startsWith(v) || '使用中'.startsWith(v)) return h.used();
    return false;
  },
};

// 検索の文字列 → (a, name, where) => 合うか。空なら null
export function makeMatcher(project, text) {
  const groups = parseQuery(text);
  if (!groups.length) return null;
  return (a, name, where) => {
    let used;
    const h = { name, where, used: () => (used ??= P.findReferences(project, a.kind, a.item.name).length > 0) };
    return groups.some((g) => g.every((t) => t.values.some((v) => TESTS[t.key](a, v, h)) !== t.not));
  };
}

// 検索欄の「?」に出す例（押すと検索欄に足す）
export const EXAMPLES = [
  ['type:prefab', '種類（scene / script / prefab / image / sound / anim / folder）'],
  ['tag:Enemy', 'そのタグのものが入っているシーン・プレハブ（Enemy.Boss も）'],
  ['has:Rigidbody', 'そのコンポーネントかスクリプトを使っているシーン・プレハブ'],
  ['code:LoadScene', 'コードの中にその文字があるスクリプト'],
  ['in:Prefabs', 'その名前のフォルダの中'],
  ['is:unused', 'どこからも使われていないもの'],
];
