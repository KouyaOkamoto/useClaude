// テストの仕様書（Markdown の表）を読み、シナリオの証跡から、人が読む手順や期待結果の文を作る。Excel（js/excel.js）で使う。
import { words } from './scenario.js';
import { width } from './mysql-client.js';

// ------------------------------------------------------------------ Markdown

/** セルの中の飾りを外す。`…` の中はそのまま */
const plain = (s) => s.trim().split(/(`[^`]*`)/).map((x, i) => (i % 2 ? x.slice(1, -1) : x.replace(/<br\s*\/?>/gi, '\n').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'))).join('');
const cells = (line) => {
  const out = [''];
  let code = false;
  const s = line.trim().replace(/^\|/, '');
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { out[out.length - 1] += '|'; i++; continue; }
    if (s[i] === '`') code = !code;
    if (s[i] === '|' && !(code && s.indexOf('`', i) >= 0)) out.push(''); else out[out.length - 1] += s[i];
  }
  if (!out.at(-1).trim()) out.pop();
  return out.map(plain);
};

/** すべての表。[{ heading, trail: 上の見出しから順に, label: すぐ上の太字, columns, rows }] */
export function tablesOf(text) {
  const out = [];
  const trail = [];
  let label = '';
  let fence = false;
  const lines = text.replace(/^\ufeff/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const h = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (h) { trail.length = h[1].length - 1; trail[h[1].length - 1] = plain(h[2]); label = ''; continue; }
    const b = /^\s*\*\*(.+)\*\*\s*$/.exec(line);
    if (b) { label = plain(b[1]); continue; }
    if (!line.trim().startsWith('|') || !/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] ?? '')) continue;
    const columns = cells(line);
    const rows = [];
    for (i += 2; (lines[i] ?? '').trim().startsWith('|'); i++) rows.push(cells(lines[i]));
    i--;
    out.push({ heading: trail.at(-1) ?? '', trail: trail.filter(Boolean), label, columns, rows: rows.map((r) => columns.map((_, k) => r[k] ?? '')) });
    label = '';
  }
  return out;
}

/** 見出しの番号と、うしろの説明を除く。「3. 登録（ADD）　管理者で行う」→「登録」 */
const short = (h) => h.replace(/^[\d.]+\s*/, '').replace(/[（(][^）)]*[）)].*$/s, '').replace(/　.*$/s, '').trim();
const at = (t, re) => t.columns.findIndex((c) => re.test(c));

/** 仕様書をまとめて読む。docs は [{ name, text }]、ids はシナリオのケースの番号 */
export function readSpec(docs, ids) {
  const all = docs.flatMap(({ name, text }) => tablesOf(text).map((t) => ({ ...t, file: name })));
  const group = (id) => id.split('-')[0];
  const groups = new Set(ids.map(group));
  const cases = [];
  const messages = new Map();
  const names = new Map();
  const again = [];
  for (const t of all) {
    const no = at(t, /^(No\.?|ID|番号|ケース)$/i);
    const want = at(t, /^期待/);
    if (no >= 0 && want >= 0) {
      const col = { view: at(t, /^観点/), item: at(t, /^(テスト)?(項目|内容)|^件名/), given: at(t, /^前提/), how: at(t, /^(操作|手順)/), why: at(t, /^根拠/), part: at(t, /^機能/) };
      for (const r of t.rows) {
        const id = r[no];
        // 単体テストなど、ほかの段階の表は入れない
        if (!groups.has(group(id))) continue;
        if (cases.some((c) => c.id === id)) { again.push(id); continue; }
        const get = (k) => (col[k] < 0 ? '' : r[col[k]]);
        cases.push({ id, part: get('part') || short(t.heading), view: get('view'), item: get('item'), given: get('given'), how: get('how'), want: r[want], why: get('why') });
      }
    }
    const text = at(t, /^(文|文言|メッセージ)$/);
    if (text > 0) for (const r of t.rows) if (/^[A-Z]+-?\d+$/.test(r[0])) messages.set(r[0], r[text]);
  }
  // 「## 2. book（本）」のような見出しから、表の日本語の名前
  for (const { text } of docs) for (const m of text.matchAll(/^#{1,6}\s+(?:[\d.]+\s*)?`?([A-Za-z_]\w*)`?\s*[（(]([^）)]+)[）)]\s*$/gm)) names.set(m[1].toLowerCase(), m[2]);
  const titled = (re) => all.find((t) => re.test(short(t.heading)));
  const questions = all.find((t) => at(t, /^件名$/) >= 0 && at(t, /^回答/) >= 0) ?? titled(/^確認事項/);
  return {
    files: docs.map((d) => d.name), cases, messages, names, again: [...new Set(again)], questions,
    cover: titled(/^表紙/), parts: titled(/^対象機能/),
    data: all.filter((t) => t.trail.some((h) => /テストデータ|前提データ|本データ/.test(h)) && t !== questions),
    title: docs.map((d) => /^#\s+(.*)$/m.exec(d.text)?.[1] ?? '').map((h) => /　(.+)$/.exec(h)?.[1]).find(Boolean) ?? '',
  };
}

// ------------------------------------------------------------------ 文

/** 期待結果を、1 文ずつの箇条書きにする。E-01 のような番号は、画面に出る文に置き換える */
export function expected(text, messages, unchanged) {
  const out = [];
  for (const line of text.split('\n')) {
    let depth = 0;
    let s = '';
    for (const c of line) {
      if ('（「『('.includes(c)) depth++;
      if ('）」』)'.includes(c)) depth--;
      if (c === '。' && depth <= 0) { out.push(s); s = ''; } else s += c;
    }
    out.push(s);
  }
  const list = out.map((x) => x.trim()).filter(Boolean).map((x) => '・' + x.replace(/(?<![\w-]) ?([A-Z]+-?\d+)(?![\w-]) ?/g, (all, m) => (messages.has(m) ? `「${messages.get(m)}」（${m}）` : all)));
  if (unchanged && !/DB|データベース/.test(text)) list.push('・DB：変化なし');
  return list.join('\n');
}

const split = (command) => { try { return words(command); } catch { return command.split(/\s+/); } };
const after = (w, name) => { const i = w.indexOf(name); return i < 0 ? null : w[i + 1] ?? ''; };
/** 長さの確認で入れる、同じ文字の並びは縮める */
const brief = (v) => v.replace(/([^\s])\1{19,}/gu, (all, c) => `（${c} × ${[...all].length} 文字）`).replace(/\n/g, '（改行）');
/** 記録の「入力しました」から、欄と値。伏せた値は「（伏せ字）」 */
const typed = (output) => [...output.matchAll(/^入力しました: (.+?)「([^」]*)」(に|で|を) ?(「[^]*?」(?=$|を選択)|.*)/gm)].map(([, , name, how, v]) => {
  if (how === 'を') return { name, text: `「${name}」を${v}にする` };
  const value = v.replace(/^「([^]*)」$/, '$1');
  return /^＊+$/.test(value) ? { name, secret: true, text: `${name}「（伏せ字）」` } : { name, value, text: `${name}「${brief(value)}」` };
});
const pressed = (s) => /^押しました: .*?「([^」]*)」/m.exec(s.output)?.[1] ?? split(s.command)[1];

const send = (w, by) => {
  const [, method = 'GET', path = ''] = /^[A-Z]+$/.test(w[1] ?? '') ? w : [w[0], w.includes('-d') || w.includes('--json-body') ? 'POST' : 'GET', w[1]];
  const body = after(w, '-d') ?? after(w, '--data');
  return `${by ? `${by} から、` : ''}${method} ${path} ${body === null ? `を直接${method === 'GET' ? '開く' : '送る'}` : `に「${body.replace(/＊＊＊/g, '（伏せ字）')}」を直接送る`}`;
};

/** 記録の手順を、人が読む文にする。[文]。確かめるだけの手順（expect・shot）は入れない */
export function procedure(steps) {
  const out = [];
  const acts = steps.filter((s) => /^(open|fill|click|http|sql|parallel)\b/.test(s.command));
  const later = (i) => acts.length > i;
  for (let i = 0; i < acts.length; i++) {
    const s = acts[i];
    const w = split(s.command);
    const name = /^\w+/.exec(s.command)[0];
    if (name === 'open') {
      // ログインだけの 3 つの手順は、ほかの操作の準備なら 1 つにまとめる
      const [f, c] = [acts[i + 1], acts[i + 2]];
      const form = f && /^fill/.test(f.command) ? typed(f.output) : [];
      const who = form.filter((x) => !x.secret);
      if (s.ok && f?.ok && c?.ok && /^click/.test(c.command) && /^(ログイン|サインイン|Log ?in|Sign ?in)$/i.test(pressed(c)) && form.length === 2 && who.length === 1 && who[0].value && later(i + 3)) { out.push(`${who[0].value} でログインする`); i += 2; } else out.push(`${w[1]} を開く`);
    } else if (name === 'fill') {
      const form = typed(s.output);
      const set = form.filter((x) => x.value !== undefined || x.secret).map((x) => x.text);
      out.push(...(set.length ? [`${set.join('、')}を入れる`] : []), ...form.filter((x) => x.value === undefined && !x.secret).map((x) => x.text));
      if (!form.length) out.push(s.command.startsWith('fill（') ? '欄に入れる（パスワードを含むので省略）' : s.command);
      if (w.includes('--enter')) out.push('Enter を押す');
    } else if (name === 'click') {
      const within = after(w, '--in');
      const asked = /^(?:confirm|prompt) が出ました: .*?→ (OK|キャンセル|「[^\n]*」)/m.exec(s.output)?.[1];
      out.push(`${within ? `「${within}」の行の` : ''}「${pressed(s)}」を押${asked ? `し、確認で${asked.startsWith('「') ? asked : `「${asked}」`}${asked.startsWith('「') ? 'を入れる' : 'を押す'}` : 'す'}`);
    } else if (name === 'sql') {
      out.push(`SQL を実行する\n    ${sqlOf(s).replace(/\n/g, '\n    ')}`);
    } else if (name === 'http') {
      const by = after(w, '--session');
      if (s.parallel) {
        const same = [s];
        while (acts[i + 1]?.parallel === s.parallel && /^http/.test(acts[i + 1].command)) same.push(acts[++i]);
        out.push(`次の ${same.length} つを同時に送る\n${same.map((x) => `    ${send(split(x.command), after(split(x.command), '--session'))}`).join('\n')}`);
        continue;
      }
      const body = after(w, '-d') ?? '';
      const who = /^[^=&]+=([^&]+)&[^=&]+=＊＊＊$/.exec(body)?.[1];
      out.push(who && /log-?in|sign-?in/i.test(w.slice(1, 3).join(' ')) && s.ok && later(i + 1) ? `${who} でログインする（画面を使わずに送る）` : send(w, by));
    }
  }
  return out;
}
/** sql の手順の SQL。オプションは除く */
export const sqlOf = (s) => { const w = split(s.command).slice(1); const out = []; for (let i = 0; i < w.length; i++) if (w[i].startsWith('--')) i++; else out.push(w[i]); return out.join(' '); };
export const numbered = (list) => list.map((x, i) => `${i + 1}. ${x}`).join('\n');

/** 画像ごとの説明。直前の操作から作る。Map(ファイル → 説明) */
export function captions(c) {
  const out = new Map();
  let last = '最初の画面';
  for (const s of c.steps) {
    if (/^open/.test(s.command)) last = `${split(s.command)[1]} を開いたあと`;
    else if (/^fill/.test(s.command)) last = '入力した画面';
    else if (/^click/.test(s.command)) last = `「${pressed(s)}」を押したあと`;
    const f = /^shot/.test(s.command) && c.shots.filter((x) => s.output.includes(x)).sort((a, b) => b.length - a.length)[0];
    if (f) out.set(f, last);
  }
  for (const f of c.shots) if (!out.has(f)) out.set(f, '失敗したときの画面');
  return out;
}

// ------------------------------------------------------------------ 証跡のファイル

/** db_before・db_after のファイル → [{ table, time, sql, columns, rows, right: 右寄せの列（数）, text }]。値の中の改行も、桁の幅で読む */
export function readTables(text) {
  return text.split(/^(?=.*の \S+ テーブル\n取得日時: )/m).filter((x) => x.trim()).map((part) => {
    const head = /^.*の (\S+) テーブル\n取得日時: (.*)\nSQL: (.*)\n\n/.exec(part);
    if (!head) return { table: '', time: '', sql: '', columns: null, text: part };
    const body = part.slice(head[0].length);
    const base = { table: head[1], time: head[2], sql: head[3], text: body };
    if (/^Empty set/.test(body)) return { ...base, columns: [], rows: [], right: [] };
    const line = /^\+[-+]+\+\n/.exec(body)?.[0];
    if (!line) return { ...base, columns: null };
    const sizes = line.trim().slice(1, -1).split('+').map((x) => x.length - 2);
    let p = line.length;
    const row = () => {
      const out = [];
      if (body[p] !== '|') return null;
      for (const size of sizes) {
        if (body.slice(p, p + 2) !== '| ') return null;
        p += 2;
        let v = '';
        for (let w = 0; w < size;) { const c = String.fromCodePoint(body.codePointAt(p) ?? 0); w += width(c); v += c; p += c.length; if (p > body.length) return null; }
        if (body[p++] !== ' ') return null;
        out.push(v);
      }
      if (body.slice(p, p + 2) !== '|\n') return null;
      p += 2;
      return out;
    };
    const columns = row()?.map((x) => x.trimEnd());
    const raw = [];
    if (columns && body.startsWith(line, p)) for (p += line.length; !body.startsWith(line, p);) { const r = row(); if (!r) return { ...base, columns: null }; raw.push(r); } else return { ...base, columns: null };
    const right = columns.map((_, i) => raw.some((r) => /^ +\S/.test(r[i])) && !raw.some((r) => /\S +$/.test(r[i]) && r[i].trimEnd() !== 'NULL'));
    return { ...base, columns, right, rows: raw.map((r) => r.map((v, i) => (right[i] ? v.trim() : v.trimEnd()))) };
  });
}

/** 証跡の http のファイル → 見せる行。HTML の応答は、確かめた文字とメッセージの行だけ */
export function responseLines(text, command, file) {
  const [head, ...rest] = text.replace(/\r\n?/g, '\n').split('\n');
  const blank = rest.indexOf('');
  const w = split(command);
  const by = after(w, '--session');
  const body = after(w, '-d');
  const sent = /^[A-Z]+$/.test(w[1] ?? '') ? `${w[1]} ${w[2] ?? ''}` : w[1] ?? head;
  const top = [rest.slice(0, blank).join('　'), `要求: ${sent}${by ? `（${by}）` : ''}`, ...(body === null ? [] : [`本文: ${body}`]), '', '応答:'];
  const answer = rest.slice(blank + 1);
  while (answer.length && !answer.at(-1).trim()) answer.pop();
  const gap = answer.indexOf('');
  if (gap < 0 || !answer.slice(0, gap).some((l) => /^Content-Type: *text\/html/i.test(l))) return [...top, ...answer];
  const html = answer.slice(gap).filter((l) => l.trim());
  if (html.length <= 12) return [...top, ...answer.slice(0, gap), '', ...html];
  const wanted = w.flatMap((x, i) => (['--has', '--exact'].includes(w[i - 1]) ? [x] : []));
  const picks = [(l) => wanted.some((x) => l.includes(x)) || /role="(alert|status)"/.test(l), (l) => /<(title|h1)\b/i.test(l)];
  const lines = picks.map((f) => html.filter(f)).find((x) => x.length) ?? [];
  return [...top, ...answer.slice(0, gap), '', ...lines.slice(0, 20).map((l) => l.trim()), `（HTML のうち、確かめるところの行だけ。全体は ${file}）`];
}
