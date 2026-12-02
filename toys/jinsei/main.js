// 起動と画面遷移（開始 → ゲーム → 結果）

import { createGame } from './core/game.js';
import { createRng } from './core/rng.js';
import { initSetup } from './ui/setup.js';
import { createGameView } from './ui/game-view.js';
import { createRunner } from './ui/runner.js';
import { renderResult } from './ui/result-view.js';

const CPU_NAMES = ['ハル', 'ミナ', 'ソラ', 'リク', 'ユイ'];

// ?fast で待ち時間を短くする（動作確認用）
const speed = new URLSearchParams(location.search).has('fast') ? 0.02 : 1;

const screens = ['setup', 'game', 'result'].map((id) => document.getElementById(id));
function show(id) {
  for (const s of screens) s.hidden = s.id !== id;
  window.scrollTo(0, 0);
}

let lastSettings = null;
let current = null; // { runner, view }

function startGame(settings) {
  lastSettings = settings;
  current?.runner.stop();
  current?.view.destroy();
  const players = [{ name: settings.name, cpu: false }];
  for (let i = 0; i < settings.cpus; i++) players.push({ name: `CPU ${CPU_NAMES[i]}`, cpu: true });
  const state = createGame({ seed: settings.seed, length: settings.length, players });
  show('game');
  const cpuRng = createRng(`${settings.seed}|cpu|${Math.random()}`); // CPU の気まぐれは毎回変わってよい
  let runner;
  const view = createGameView(state, {
    speed,
    onRoll: () => runner.roll(),
    onChoose: (option) => runner.choose(option),
    onQuit: () => {
      if (!confirm('ゲームをやめて設定に戻りますか？')) return;
      endGame();
      show('setup');
    },
  });
  runner = createRunner({
    state,
    view,
    cpuRng,
    speed,
    onOver: (final) => {
      endGame();
      renderResult(final);
      show('result');
    },
  });
  current = { runner, view };
  runner.start();
}

function endGame() {
  current?.runner.stop();
  current?.view.destroy();
  current = null;
}

initSetup(startGame);
document.getElementById('again').addEventListener('click', () => startGame(lastSettings));
document.getElementById('to-setup').addEventListener('click', () => show('setup'));
