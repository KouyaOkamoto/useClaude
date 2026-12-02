// 結果画面：順位と資産の内訳

import { LENGTHS } from '../core/board.js';

export function renderResult(state) {
  document.getElementById('result-meta').textContent =
    `${LENGTHS[state.length].label}盤面・シード ${state.seed}・最後の株価 ${state.stockPrice}万円`;
  const ol = document.getElementById('ranking');
  ol.replaceChildren();
  for (const r of state.ranking) {
    const p = state.players.find((x) => x.id === r.playerId);
    const f = p.final;
    const li = document.createElement('li');
    const head = document.createElement('div');
    head.className = 'rank-head';
    const no = document.createElement('span');
    no.className = 'rank-no';
    no.textContent = r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : `${r.rank}位`;
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.setProperty('--c', p.color);
    const name = document.createElement('span');
    name.className = 'rank-name';
    name.textContent = p.kind === 'human' ? `${p.name}（あなた）` : p.name;
    const total = document.createElement('span');
    total.className = 'rank-total';
    total.textContent = `${f.total}万円`;
    head.append(no, dot, name, total);
    const detail = document.createElement('p');
    detail.className = 'rank-detail';
    const parts = [
      `所持金 ${f.money}万`,
      `株 ${f.stocks}万（${p.stocks}株）`,
      `子ども ${f.kids}万（${p.kids}人）`,
      `${p.goalOrder}着ボーナス ${f.bonus}万`,
      p.job ? p.job.name : '無職',
    ];
    for (const t of parts) {
      const s = document.createElement('span');
      s.textContent = t;
      detail.append(s);
    }
    li.append(head, detail);
    ol.append(li);
  }
}
