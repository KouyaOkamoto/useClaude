// ゲームの進行役：reduce を呼び、演出が終わってから次へ進める。CPU の手番はここで少し待ってから decide を呼ぶ。
// 依頼2ではこの役をホストが受け持ち、ゲストからは action を受け取り、state と events を配る想定。

import { reduce, currentPlayer } from '../core/game.js';
import { decide } from '../core/cpu.js';

export function createRunner({ state, view, cpuRng, speed = 1, onOver }) {
  let busy = false;
  let timer = null;
  let stopped = false;

  async function dispatch(action) {
    if (busy || stopped) return;
    busy = true;
    view.setInputEnabled(false);
    const { state: next, events } = reduce(state, action);
    state = next;
    try {
      await view.play(events, state);
    } finally {
      busy = false;
    }
    if (!stopped) schedule();
  }

  function schedule() {
    clearTimeout(timer);
    if (state.phase === 'over') {
      view.setInputEnabled(false);
      timer = setTimeout(() => !stopped && onOver(state), 1200 * speed);
      return;
    }
    const p = currentPlayer(state);
    if (p.kind === 'cpu') {
      // CPU の番：人間の入力は受け付けない。0.6〜1秒待ってから考える
      view.setInputEnabled(false);
      timer = setTimeout(() => {
        if (stopped) return;
        const action = decide(state, p.id, cpuRng);
        if (action) dispatch(action);
      }, (600 + cpuRng.int(400)) * speed);
      return;
    }
    if (state.phase === 'decide') {
      view.setInputEnabled(false);
      view.showDecision(state, p);
    } else {
      view.setInputEnabled(true);
    }
  }

  // 人間からの操作。手番の人間でなければ無視する
  function human(make) {
    if (busy || stopped || state.phase === 'over') return;
    const p = currentPlayer(state);
    if (p.kind !== 'human') return;
    dispatch(make(p.id));
  }

  return {
    start() {
      view.render(state);
      schedule();
    },
    roll() {
      human((playerId) => ({ type: 'ROLL', playerId }));
    },
    choose(option) {
      human((playerId) => ({ type: 'CHOOSE', playerId, option }));
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
    get state() {
      return state;
    },
  };
}
