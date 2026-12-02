// テスト用の小道具：CPU だけで1局を最後まで進める
import { createGame, reduce } from '../core/game.js';
import { decide } from '../core/cpu.js';
import { createRng } from '../core/rng.js';

export function cpuPlayers(n) {
  return Array.from({ length: n }, (_, i) => ({ name: `CPU${i + 1}`, cpu: true }));
}

// 1局を CPU に遊ばせる。onStep(prev, action, next, events) を毎手呼ぶ
export function playOut({ seed, length, players, cpuSeed = 'cpu', maxActions = 5000, onStep }) {
  let state = createGame({ seed, length, players });
  const rng = createRng(cpuSeed);
  const actions = [];
  while (state.phase !== 'over') {
    if (actions.length >= maxActions) throw new Error(`終わらない: ${seed} ${length}`);
    const p = state.players[state.turn];
    const action = decide(state, p.id, rng);
    if (!action) throw new Error('decide が action を返さなかった');
    const { state: next, events } = reduce(state, action);
    onStep?.(state, action, next, events);
    actions.push(action);
    state = next;
  }
  return { state, actions };
}
