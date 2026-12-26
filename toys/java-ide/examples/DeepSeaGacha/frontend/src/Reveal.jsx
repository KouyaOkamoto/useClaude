import { useEffect, useRef, useState } from 'react';
import Creature from './Creature.jsx';

/** 引いた結果。カプセルが上がってきて、順に開く */
export default function Reveal({ prizes, creatures, onClose }) {
  const dialog = useRef(null);
  const [opened, setOpened] = useState(0);
  const all = opened >= prizes.length;
  const find = (id) => creatures.find((c) => c.id === id);
  const refund = prizes.reduce((sum, p) => sum + p.refund, 0);

  useEffect(() => {
    dialog.current.showModal();
  }, []);

  useEffect(() => {
    if (all) return undefined;
    const timer = setTimeout(() => setOpened(opened + 1), opened === 0 ? 1100 : 260);
    return () => clearTimeout(timer);
  }, [opened, all]);

  return (
    <dialog ref={dialog} className={prizes.length === 1 ? 'reveal one' : 'reveal'} aria-label="引いた結果" onClose={onClose}>
      <ul>
        {prizes.map((prize, i) => {
          const c = find(prize.creatureId);
          return i < opened ? (
            <li key={i} className="open" data-rarity={c.rarity}>
              <Creature id={c.id} />
              <strong>{c.name}</strong>
              <span className="tags"><b className="rarity">{c.rarity}</b>{prize.fresh ? <em>初発見</em> : <span>+{prize.refund} 枚</span>}</span>
              {prizes.length === 1 && <p>{c.note}</p>}
            </li>
          ) : (
            <li key={i} className="capsule" style={{ '--i': i }}><i /></li>
          );
        })}
      </ul>
      <footer>
        {all ? (
          <>
            {refund > 0 && <p>かぶった分で {refund} 枚戻りました</p>}
            <button className="main" onClick={() => dialog.current.close()} autoFocus>海へ戻る</button>
          </>
        ) : <button onClick={() => setOpened(prizes.length)}>すぐ開ける</button>}
      </footer>
    </dialog>
  );
}
