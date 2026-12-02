// ゲーム画面：手番表示・プレイヤー一覧・盤面・サイコロ・ログ・選択肢のダイアログ。
// play(events) で reduce が返したイベントを順に演出する（state を巻き戻すことはしない）

import { boardOf } from '../core/game.js';
import { LENGTHS } from '../core/board.js';
import { createBoardView } from './board-view.js';
import { describe, yen } from './format.js';

const $ = (id) => document.getElementById(id);
const LOG_MAX = 120;

export function createGameView(state, { onRoll, onChoose, onQuit, speed = 1 }) {
  const el = {
    turn: $('turn-label'), meta: $('meta'), players: $('players'), board: $('board'),
    dice: $('dice'), roll: $('roll'), lastLog: $('last-log'), log: $('log'), logPanel: $('log-panel'),
    logToggle: $('log-toggle'), quit: $('quit'), dialog: $('decision'), dTitle: $('decision-title'),
    dText: $('decision-text'), dOptions: $('decision-options'),
  };
  const board = boardOf(state);
  const me = state.players.find((p) => p.kind === 'human');
  const bv = createBoardView(el.board, board, state.players, me?.id);
  const names = new Map(state.players.map((p) => [p.id, p]));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms * speed));
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const chips = new Map();

  el.log.replaceChildren();
  el.lastLog.textContent = '';
  el.dice.textContent = '?';
  el.logPanel.hidden = true;
  el.logToggle.setAttribute('aria-expanded', 'false');

  // ---- 入力（同じ要素を使い回すので、ハンドラはこの画面の間だけ付ける）
  const ac = new AbortController();
  const sig = { signal: ac.signal };
  el.roll.addEventListener('click', () => onRoll(), sig);
  el.quit.addEventListener('click', () => onQuit(), sig);
  el.logToggle.addEventListener('click', () => {
    el.logPanel.hidden = !el.logPanel.hidden;
    el.logToggle.setAttribute('aria-expanded', String(!el.logPanel.hidden));
  }, sig);
  el.dialog.addEventListener('cancel', (e) => e.preventDefault(), sig); // Esc で閉じない（必ず選ぶ）

  // ---- プレイヤー一覧
  function renderPlayers(s) {
    el.players.replaceChildren();
    chips.clear();
    const cur = s.players[s.turn];
    for (const p of s.players) {
      const li = document.createElement('li');
      li.style.setProperty('--c', p.color);
      if (s.phase !== 'over' && p.id === cur.id) li.classList.add('current');
      if (p.finished) li.classList.add('done');
      const name = document.createElement('div');
      name.className = 'pl-name';
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.setProperty('--c', p.color);
      const n = document.createElement('span');
      n.textContent = p.kind === 'human' ? `${p.name}（あなた）` : p.name;
      name.append(dot, n);
      const money = document.createElement('div');
      money.className = 'pl-money';
      setMoney(money, p.money);
      const sub = document.createElement('div');
      sub.className = 'pl-sub';
      sub.textContent = subLine(s, p);
      li.append(name, money, sub);
      el.players.append(li);
      chips.set(p.id, { li, money });
    }
  }
  function setMoney(node, m) {
    node.textContent = yen(m);
    node.classList.toggle('neg', m < 0);
  }
  function subLine(s, p) {
    if (p.finished) return `🏆 ${p.goalOrder}着 資産${p.final.total}万`;
    const bits = [p.job ? p.job.name : '無職'];
    if (p.married) bits.push('💍');
    if (p.kids) bits.push(`👶${p.kids}`);
    if (p.stocks) bits.push(`📈${p.stocks}`);
    if (p.insured) bits.push('🛡️');
    if (p.skip) bits.push('💤');
    return bits.join(' ');
  }

  function render(s) {
    const cur = s.players[s.turn];
    el.turn.replaceChildren();
    if (s.phase === 'over') {
      el.turn.textContent = 'ゲーム終了';
    } else {
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.setProperty('--c', cur.color);
      const n = document.createElement('span');
      n.className = 'name';
      n.textContent = cur.name;
      const t = document.createElement('span');
      t.textContent = cur.kind === 'human' ? 'あなたの番' : 'の番';
      if (cur.kind === 'human') el.turn.append(dot, t);
      else el.turn.append(dot, n, t);
    }
    el.meta.textContent = `${LENGTHS[s.length].label}・シード ${s.seed}\n株価 ${s.stockPrice}万円`;
    renderPlayers(s);
    bv.placeAll(s);
  }

  function log(e) {
    const text = describe(e);
    if (!text) return;
    const p = e.playerId ? names.get(e.playerId) : null;
    const li = document.createElement('li');
    if (p) {
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.setProperty('--c', p.color);
      const b = document.createElement('b');
      b.textContent = p.name;
      li.append(dot, b);
    }
    const t = document.createElement('span');
    t.textContent = text;
    li.append(t);
    el.log.prepend(li);
    while (el.log.childElementCount > LOG_MAX) el.log.lastElementChild.remove();
    el.lastLog.textContent = `${p ? `${p.name}：` : ''}${text}`;
  }

  async function rollDice(value) {
    if (!reduceMotion && speed > 0.2) {
      el.dice.classList.add('rolling');
      for (let i = 0; i < 6; i++) {
        el.dice.textContent = String(1 + Math.floor(Math.random() * 6)); // 見た目だけ。結果は state から
        await wait(55);
      }
      el.dice.classList.remove('rolling');
    }
    el.dice.textContent = String(value);
  }

  // reduce の events を順に見せる
  async function play(events, next) {
    for (const e of events) {
      switch (e.type) {
        case 'dice':
          await rollDice(e.value);
          log(e);
          await wait(200);
          break;
        case 'move':
          for (const id of e.path) {
            bv.placeToken(e.playerId, id);
            bv.highlight(id);
            bv.scrollTo(id, !reduceMotion);
            await wait(150);
          }
          break;
        case 'money': {
          const c = chips.get(e.playerId);
          if (c) {
            setMoney(c.money, e.money);
            c.li.classList.remove('flash-plus', 'flash-minus');
            void c.li.offsetWidth; // アニメーションをやり直す
            c.li.classList.add(e.delta > 0 ? 'flash-plus' : 'flash-minus');
          }
          log(e);
          await wait(160);
          break;
        }
        case 'square':
          log(e);
          await wait(350);
          break;
        case 'turn':
        case 'decision':
          break;
        case 'goal':
          log(e);
          await wait(700);
          break;
        default:
          log(e);
          await wait(220);
      }
    }
    render(next);
  }

  function setInputEnabled(on) {
    el.roll.disabled = !on;
  }

  // 人間の選択肢
  function showDecision(s, player) {
    const { kind, options } = s.pending;
    const sq = board.squares[s.pending.squareId];
    el.dTitle.textContent = { job: '職業を選ぶ', branch: '道を選ぶ', stock: '株', insurance: '保険', gamble: '賭け' }[kind] ?? '選ぶ';
    el.dText.textContent = kind === 'stock'
      ? `${sq.text}。いまの株価は1株 ${s.stockPrice}万円。所持金 ${player.money}万円。`
      : `${sq.text}。所持金 ${player.money}万円。`;
    el.dOptions.replaceChildren();
    for (const o of options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = o.label;
      b.addEventListener('click', () => {
        el.dialog.close();
        onChoose(o.id);
      }, { once: true });
      el.dOptions.append(b);
    }
    if (!el.dialog.open) el.dialog.showModal();
  }

  render(state);
  bv.scrollTo(me ? state.players.find((p) => p.id === me.id).pos : 0, false);

  return {
    render,
    play,
    setInputEnabled,
    showDecision,
    destroy() {
      ac.abort();
      if (el.dialog.open) el.dialog.close();
    },
  };
}
