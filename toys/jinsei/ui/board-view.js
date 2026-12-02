// 盤面の描画。区間（line / fork）ごとにブロックを作り、マスを並べる。コマはマスの下に小さな丸で置く

import { squareIcon, STAGES } from '../core/board.js';

export function createBoardView(root, board, players, meId) {
  root.replaceChildren();
  const tiles = new Map(); // マス id → { el, tokens }
  const numberOf = new Map();
  let no = 0;

  const makeTile = (id) => {
    const sq = board.squares[id];
    numberOf.set(id, no);
    const el = document.createElement('div');
    el.className = `sq type-${sq.type}${sq.stop ? ' stop' : ''}`;
    el.title = sq.text;
    const num = document.createElement('span');
    num.className = 'sq-no';
    num.textContent = String(no++);
    const ic = document.createElement('span');
    ic.className = 'sq-ic';
    ic.textContent = squareIcon(sq);
    ic.setAttribute('aria-hidden', 'true');
    const tx = document.createElement('span');
    tx.className = 'sq-tx';
    if (sq.type === 'money') tx.classList.add(sq.params.amount >= 0 ? 'plus' : 'minus');
    tx.textContent = sq.short;
    const tokens = document.createElement('div');
    tokens.className = 'tokens';
    el.append(num, ic, tx, tokens);
    tiles.set(id, { el, tokens });
    return el;
  };
  const tileGrid = (ids) => {
    const g = document.createElement('div');
    g.className = 'tiles';
    for (const id of ids) g.append(makeTile(id));
    return g;
  };

  let lastStage = null;
  for (const seg of board.segments) {
    const block = document.createElement('div');
    block.className = `seg-block stage-${seg.stage}`;
    if (seg.kind === 'line') {
      if (seg.stage !== lastStage) {
        const t = document.createElement('p');
        t.className = 'seg-title';
        t.textContent = STAGES[seg.stage];
        block.append(t);
      }
      block.append(tileGrid(seg.ids));
    } else {
      const t = document.createElement('p');
      t.className = 'seg-title';
      t.textContent = '↓ どちらかの道へ';
      const fork = document.createElement('div');
      fork.className = 'fork';
      for (const lane of seg.lanes) {
        const l = document.createElement('div');
        l.className = 'lane';
        const lt = document.createElement('p');
        lt.className = 'lane-title';
        lt.textContent = lane.label;
        l.append(lt, tileGrid(lane.ids));
        fork.append(l);
      }
      block.append(t, fork);
    }
    lastStage = seg.stage;
    root.append(block);
  }

  // コマ
  const tokenEls = new Map();
  for (const p of players) {
    const t = document.createElement('span');
    t.className = `token${p.id === meId ? ' me' : ''}`;
    t.style.setProperty('--c', p.color);
    t.title = p.name;
    tokenEls.set(p.id, t);
  }

  let highlighted = null;
  return {
    placeToken(playerId, squareId) {
      tiles.get(squareId)?.tokens.append(tokenEls.get(playerId));
    },
    placeAll(state) {
      for (const p of state.players) this.placeToken(p.id, p.pos);
    },
    highlight(squareId) {
      highlighted?.classList.remove('hl');
      highlighted = tiles.get(squareId)?.el ?? null;
      highlighted?.classList.add('hl');
    },
    scrollTo(squareId, smooth = true) {
      tiles.get(squareId)?.el.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' });
    },
    number(squareId) {
      return numberOf.get(squareId);
    },
  };
}
