// 開始画面：名前・CPU の数・盤面の長さ・シード。前回の設定はこのブラウザに覚えておく

import { LENGTHS } from '../core/board.js';
import { MAX_PLAYERS, NAME_MAX, cleanName } from '../core/game.js';

const KEY = 'jinsei:setup';
const $ = (id) => document.getElementById(id);

function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? {};
  } catch {
    return {};
  }
}
function save(v) {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    // 保存できなくても遊べる
  }
}

function segButtons(root, items, selected, onPick) {
  root.replaceChildren();
  const buttons = items.map(({ value, label, sub }) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (sub) {
      const s = document.createElement('small');
      s.textContent = sub;
      b.append(s);
    }
    b.setAttribute('aria-pressed', String(value === selected));
    b.addEventListener('click', () => {
      for (const x of buttons) x.setAttribute('aria-pressed', String(x === b));
      onPick(value);
    });
    root.append(b);
    return b;
  });
}

export function randomSeed() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0].toString(36);
}

export function initSetup(onStart) {
  const saved = load();
  const v = {
    name: typeof saved.name === 'string' ? saved.name : '',
    cpus: Number.isInteger(saved.cpus) && saved.cpus >= 0 && saved.cpus < MAX_PLAYERS ? saved.cpus : 3,
    length: LENGTHS[saved.length] ? saved.length : 'normal',
  };
  const name = $('f-name');
  name.maxLength = NAME_MAX;
  name.value = v.name;
  segButtons($('f-cpu'), Array.from({ length: MAX_PLAYERS }, (_, i) => ({ value: i, label: String(i) })), v.cpus,
    (x) => { v.cpus = x; });
  segButtons($('f-length'), Object.entries(LENGTHS).map(([value, l]) => ({ value, label: l.label, sub: `約${l.squares}マス` })),
    v.length, (x) => { v.length = x; });

  $('setup-form').addEventListener('submit', (e) => {
    e.preventDefault();
    v.name = cleanName(name.value, '');
    save({ name: v.name, cpus: v.cpus, length: v.length });
    const seed = $('f-seed').value.trim() || randomSeed();
    onStart({ name: v.name || 'あなた', cpus: v.cpus, length: v.length, seed });
  });
}
