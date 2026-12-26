import { useEffect, useState } from 'react';
import { drawCapsules, getAllowance, getSea } from './api.js';
import Creature from './Creature.jsx';
import Reveal from './Reveal.jsx';

const RARITIES = ['N', 'R', 'SR', 'SSR'];

export default function App() {
  const [sea, setSea] = useState(null); // null は、まだ読み込んでいない
  const [result, setResult] = useState(null); // 開けている途中の結果。閉じると海に反映する
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(action) {
    setBusy(true);
    try {
      await action();
      setError('');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    run(async () => setSea(await getSea()));
  }, []);

  function close() {
    setSea(result.sea);
    setResult(null);
  }

  if (!sea) return <main className="loading">{error || '潜っています…'}</main>;

  const found = sea.creatures.filter((c) => c.count > 0).length;
  const total = sea.creatures.reduce((sum, c) => sum + c.count, 0);

  return (
    <main>
      <header>
        <h1>深海カプセル</h1>
        <p>カプセルを引き上げて、海の底まで図鑑を埋めよう。</p>
        <Boat />
      </header>

      <section className="deck" aria-label="引く">
        <p className="wallet"><span>コイン</span><strong>{sea.coins}</strong><span>枚</span></p>
        <div className="buttons">
          <button disabled={busy || sea.coins < 10} onClick={() => run(async () => setResult(await drawCapsules(1)))}>1 回引く<small>10 枚</small></button>
          <button className="main" disabled={busy || sea.coins < 100} onClick={() => run(async () => setResult(await drawCapsules(10)))}>10 回引く<small>100 枚・R 以上 1 つ確定</small></button>
        </div>
        {sea.coins < 100 && <button className="allowance" disabled={busy} onClick={() => run(async () => setSea(await getAllowance()))}>コインを 300 枚もらう</button>}
        {error && <p className="error" role="alert">{error}</p>}
        <p className="ceiling">あと {sea.untilCeiling} 回以内に SSR が必ず出ます</p>
      </section>

      <section className="sea" aria-label="図鑑">
        <h2>図鑑 <span>{found} / {sea.creatures.length} 種</span></h2>
        <ol>
          {sea.creatures.map((c) => (
            <li key={c.id} className={c.count ? 'found' : 'unknown'} data-rarity={c.rarity}>
              <span className="depth">{c.depth.toLocaleString()} m</span>
              <Creature id={c.id} />
              <div>
                <h3>{c.count ? c.name : '？？？'}</h3>
                <p className="tags"><b className="rarity">{c.rarity}</b>{c.count > 0 && <span>{c.count} 匹</span>}</p>
                {c.count > 0 && <p className="note">{c.note}</p>}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="floor">
        <h2>海底の記録 <span>{total} 回</span></h2>
        <table>
          <thead><tr><th>めずらしさ</th><th>設定</th><th>実際</th><th>数</th></tr></thead>
          <tbody>
            {RARITIES.map((r) => {
              const n = sea.creatures.filter((c) => c.rarity === r).reduce((sum, c) => sum + c.count, 0);
              return (
                <tr key={r} data-rarity={r}>
                  <th><b className="rarity">{r}</b></th>
                  <td>{(sea.permille[r] / 10).toFixed(1)}%</td>
                  <td>{total ? `${((n / total) * 100).toFixed(1)}%` : '—'}</td>
                  <td>{n}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p>10 回引くときの確定と、50 回目の確定があるので、実際の割合は設定より少し良くなります。</p>
      </section>

      {result && <Reveal prizes={result.prizes} creatures={sea.creatures} onClose={close} />}
    </main>
  );
}

function Boat() {
  return (
    <svg className="boat" viewBox="0 0 200 110" aria-hidden="true">
      <path d="M150 34v70" stroke="#17405c" strokeWidth="2" strokeDasharray="4 3" />
      <path d="M118 62V24h32v12" fill="none" stroke="#17405c" strokeWidth="5" strokeLinejoin="round" />
      <path d="M48 44h46l8 20H48Z" fill="#fff" /><path d="M56 50h12v9H56ZM74 50h14l3 9H74Z" fill="#2f86a8" />
      <path d="M64 28h14v16H64Z" fill="#f2603c" />
      <path d="M22 62h134l-14 26H36Z" fill="#f2603c" /><path d="M22 62h134l-3 7H26Z" fill="#fff" />
    </svg>
  );
}
