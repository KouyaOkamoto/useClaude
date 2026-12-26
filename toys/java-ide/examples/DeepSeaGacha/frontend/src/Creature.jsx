// 生き物の絵。番号はデータベースの creature.id と同じ。すべて 120 × 90 の中に描く
const Eye = ({ x, y, r = 4 }) => (
  <>
    <circle cx={x} cy={y} r={r} fill="#0b1524" />
    <circle cx={x + r * 0.3} cy={y - r * 0.35} r={r * 0.35} fill="#fff" />
  </>
);
const line = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' };

const ART = {
  1: ( // オウムガイ
    <>
      <g {...line} stroke="#e8b98c" strokeWidth="4"><path d="M80 56q14 0 24 8M80 60q12 6 18 16M78 64q6 8 8 16M82 52q12-4 22 0" /></g>
      <circle cx="54" cy="44" r="31" fill="#f6ead8" />
      <path d="M54 13a31 31 0 0 0-30 24q10-8 18 2 0-14 14-14 2-6-2-12ZM24 50a31 31 0 0 0 12 19q0-12 10-16-14 4-22-3ZM74 20q-6 2-8 10 10 0 17 8a31 31 0 0 0-9-18Z" fill="#b4532f" />
      <path d="M66 46q10-8 22 2 0 18-16 22-8-8-6-24Z" fill="#e8b98c" />
      <path d="M62 44q14-14 28 2l-26 6Z" fill="#8d3f25" />
      <Eye x={77} y={56} />
    </>
  ),
  2: ( // シーラカンス
    <>
      <path d="M92 44q8-14 18-14-2 7 0 9l6 6-6 6q-2 2 0 9-10 0-18-14Z" fill="#2f5f9e" />
      <path d="M44 26q4-14 16-16l4 16ZM72 28q6-10 14-8l-2 14ZM70 60q4 14 14 14l2-18ZM36 58q-2 16 10 22 6-10 2-22ZM56 62q0 14 10 18 4-10 0-20Z" fill="#3f78bd" />
      <path d="M8 48q10-26 44-26 34 0 50 18v10Q86 66 52 66 18 66 8 48Z" fill="#4f8fd6" />
      <path d="M8 48q8 14 28 17-6-18 0-40Q14 32 8 48Z" fill="#3f78bd" />
      <g fill="#d9ecff"><circle cx="50" cy="34" r="3" /><circle cx="62" cy="46" r="3.5" /><circle cx="48" cy="54" r="2.5" /><circle cx="76" cy="38" r="2.5" /><circle cx="78" cy="54" r="3" /><circle cx="90" cy="45" r="2" /></g>
      <path d="M9 51q8 3 15 1" {...line} stroke="#22426d" strokeWidth="2.5" />
      <Eye x={23} y={41} r={4.5} />
    </>
  ),
  3: ( // ホタルイカ
    <>
      <path d="M12 45 34 26q4 19 0 38Z" fill="#d06a6a" />
      <path d="M16 45q18-20 56-13v26Q34 65 16 45Z" fill="#e58a80" />
      <path d="M68 33q16-2 18 12-2 14-18 12Z" fill="#d06a6a" />
      <g {...line} stroke="#e58a80" strokeWidth="4"><path d="M84 38q12-8 22-4M86 42q14-3 26 2M86 48q14 3 24 8M84 52q10 8 20 10" /></g>
      <g fill="#7ff0ff"><circle cx="34" cy="50" r="2" /><circle cx="42" cy="54" r="2" /><circle cx="50" cy="51" r="2" /><circle cx="58" cy="55" r="2" /><circle cx="42" cy="46" r="1.5" /><circle cx="64" cy="49" r="2" /><circle cx="106" cy="34" r="3" /><circle cx="112" cy="44" r="3" /><circle cx="110" cy="56" r="3" /><circle cx="104" cy="62" r="3" /></g>
      <Eye x={76} y={43} r={5} />
    </>
  ),
  4: ( // メンダコ
    <>
      <path d="M36 28Q20 12 18 26q0 10 16 12ZM84 28q16-16 18-2 0 10-16 12Z" fill="#e2604a" />
      <path d="M60 18q30 0 36 30 4 10 16 18-10 8-18 2-6 10-16 3-8 9-18 1-10 8-18-1-10 7-16-3-8 6-18-2 12-8 16-18 6-30 36-30Z" fill="#f47b5f" />
      <path d="M12 66q8 6 18 0 6 8 16 1 6 8 14 0 8 8 14 0 10 8 16-1 10 6 18 0" {...line} stroke="#c94c39" strokeWidth="3" />
      <ellipse cx="60" cy="54" rx="5" ry="3" fill="#c94c39" />
      <Eye x={44} y={46} r={5} /><Eye x={76} y={46} r={5} />
    </>
  ),
  5: ( // リュウグウノツカイ
    <>
      <path d="M14 32Q34 8 56 30t54 24" {...line} stroke="#f0506a" strokeWidth="5" strokeDasharray="2 5" transform="translate(0 -9)" />
      <path d="M16 36Q34 14 56 36t54 24" {...line} stroke="#cfdbe8" strokeWidth="14" />
      <path d="M22 34Q36 20 56 40t50 22" {...line} stroke="#93a7bd" strokeWidth="2" strokeDasharray="5 6" />
      <g {...line} stroke="#f0506a" strokeWidth="2.5"><path d="M14 28Q10 14 18 4M17 27q0-12 9-19M20 26q4-9 13-12M22 46q-2 18 8 34" /></g>
      <circle cx="31" cy="81" r="3" fill="#f0506a" />
      <path d="M8 40q2-13 14-13v18Q12 48 8 40Z" fill="#cfdbe8" />
      <Eye x={17} y={36} r={4.5} />
    </>
  ),
  6: ( // チョウチンアンコウ
    <>
      <path d="M50 24Q42 4 22 12" {...line} stroke="#6d5a78" strokeWidth="3" />
      <circle cx="20" cy="15" r="11" fill="#ffe98a" opacity=".3" /><circle cx="20" cy="15" r="5.5" fill="#fff3b0" />
      <path d="M94 46q10-14 20-12-4 12 0 24-10 2-20-12Z" fill="#574662" />
      <path d="M72 24q8-10 16-6l-4 14ZM68 70q8 10 16 6l-4-14Z" fill="#574662" />
      <path d="M22 40q12-22 40-20 30 4 36 26-6 24-36 28-30 0-38-14Z" fill="#7c6689" />
      <path d="M22 40q18 2 32 14-12 12-30 6-4-10-2-20Z" fill="#2a1c33" />
      <path d="m24 41 3 8 3-7 3 9 4-6 2 9 4-5 1 7 5-3M26 60l3-7 3 8 4-7 3 6 4-6 2 4" {...line} stroke="#fff" strokeWidth="1.8" />
      <Eye x={56} y={36} r={4} />
      <path d="M66 50q10 0 12 8-8 4-14 0Z" fill="#574662" />
    </>
  ),
  7: ( // デメニギス
    <>
      <path d="M92 46q10-14 20-14-4 14 0 28-10 0-20-14Z" fill="#3b4a55" />
      <path d="M50 60q4 18 24 18-2-12-8-20ZM74 32q4-10 12-10l0 14Z" fill="#3b4a55" />
      <path d="M12 50q8-12 40-22 30 0 44 18-14 20-44 20-32 0-40-16Z" fill="#5a6c78" />
      <path d="M16 44Q26 14 50 18q16 4 14 26-24 8-48 0Z" fill="#bff3ec" opacity=".55" />
      <path d="M22 38q8-14 24-15" {...line} stroke="#fff" strokeWidth="2.5" opacity=".8" />
      <g fill="#3fd07c"><rect x="32" y="27" width="10" height="17" rx="5" /><rect x="46" y="27" width="10" height="17" rx="5" /></g>
      <g fill="#0b5a36"><ellipse cx="37" cy="30" rx="3.4" ry="2.4" /><ellipse cx="51" cy="30" rx="3.4" ry="2.4" /></g>
      <circle cx="19" cy="49" r="2" fill="#22303a" /><path d="M13 53q6 3 11 1" {...line} stroke="#22303a" strokeWidth="2" />
    </>
  ),
  8: ( // ダイオウグソクムシ
    <>
      <g {...line} stroke="#a596b8" strokeWidth="3"><path d="M20 42Q8 34 6 22M22 40q-6-10-4-20M34 62l-5 14M46 65l-3 14M58 66v14M70 65l3 14M82 62l6 13" /></g>
      <path d="M16 52q2-28 44-30 34 2 42 26l12 6-10 4 4 8q-22-2-26-2-54 4-66-12Z" fill="#cbbfd8" />
      <g {...line} stroke="#8f7fa6" strokeWidth="2.5"><path d="M36 27q-6 18-2 36M48 23q-6 20-2 42M60 22q-4 22 0 43M72 24q0 20 2 40M84 29q4 16 2 34M96 39q4 12 0 24" /></g>
      <path d="M20 46q8-5 12 0-2 8-11 6Z" fill="#1c1630" /><path d="M22 47q3-2 6-1" {...line} stroke="#fff" strokeWidth="1.5" />
    </>
  ),
  9: ( // ダイオウイカ
    <>
      <path d="M4 40 26 18q8 22 2 46Z" fill="#a92f3a" />
      <path d="M8 40q22-18 52-12v26Q30 58 8 40Z" fill="#cf4450" />
      <path d="M56 28q18-2 20 13-2 14-20 13Z" fill="#a92f3a" />
      <g {...line} stroke="#cf4450" strokeWidth="4.5"><path d="M74 33q12-12 24-6t14-6M76 38q16-6 24 0t16-4M76 44q14 2 22 10t18 0M74 49q8 8 16 14t18 4" /></g>
      <path d="M72 51q4 24 22 26 14 0 20 8M70 53q-2 26 16 30" {...line} stroke="#e8747c" strokeWidth="2.5" />
      <circle cx="65" cy="41" r="8.5" fill="#ffe7a8" /><Eye x={65} y={41} r={5} />
    </>
  ),
  10: ( // ムラサキカムリクラゲ
    <>
      <g {...line} stroke="#b98cf0" strokeWidth="2.5"><path d="M32 50q-8 14 0 24t-4 14M44 54q-6 14 2 22t-2 12M58 56q6 12 0 20t2 12M72 54q8 10 2 20t4 14M86 50q10 12 4 22t6 14" /></g>
      <path d="M28 44q0-36 32-36t32 36Z" fill="#8d4fd6" />
      <path d="M40 34q2-18 18-20" {...line} stroke="#d9b8ff" strokeWidth="3" />
      <path d="M20 46q6-8 12-4 6-6 14 0 7-6 14 0 7-6 14 0 8-6 14 0 6-4 12 4-4 12-12 8-6 8-14 2-7 7-14 0-7 7-14 0-8 6-14-2-8 4-12-8Z" fill="#6d35b5" />
      <path d="M26 47h68" {...line} stroke="#7ff0ff" strokeWidth="3" strokeDasharray="1 8" />
    </>
  ),
  11: ( // ブリシンガ
    <>
      <g {...line} stroke="#ff8d4d" strokeWidth="6">
        {[-172, -150, -128, -106, -84, -62, -40, -18, 6].map((a) => {
          const [c, s] = [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)];
          return <path key={a} d={`M${60 + c * 8} ${66 + s * 6}Q${60 + c * 34 - s * 9} ${66 + s * 34 + c * 5} ${60 + c * 50} ${66 + s * 54}`} />;
        })}
      </g>
      <g {...line} stroke="#ffd0ad" strokeWidth="1.8" strokeDasharray="1 6">
        {[-172, -150, -128, -106, -84, -62, -40, -18, 6].map((a) => {
          const [c, s] = [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)];
          return <path key={a} d={`M${60 + c * 12} ${66 + s * 12}Q${60 + c * 34 - s * 9} ${66 + s * 34 + c * 5} ${60 + c * 50} ${66 + s * 54}`} />;
        })}
      </g>
      <ellipse cx="60" cy="68" rx="13" ry="9" fill="#e5652a" /><ellipse cx="60" cy="66" rx="7" ry="4" fill="#ffb487" />
    </>
  ),
  12: ( // ユメナマコ
    <>
      <path d="M18 40Q14 12 40 14q10 2 12 16Z" fill="#c9355f" opacity=".75" />
      <g {...line} stroke="#e86a8d" strokeWidth="2"><path d="M22 36q-2-14 6-20M30 32q0-10 6-17M39 30q2-8 4-14" /></g>
      <path d="M12 48q4-20 40-20 40 0 54 24 2 14-20 16-30 6-54 2Q12 66 12 48Z" fill="#b32650" opacity=".9" />
      <path d="M30 50q14-10 28 0t30 4" {...line} stroke="#7a1233" strokeWidth="5" opacity=".7" />
      <path d="M88 66q10 14 20 8-4-6-2-16Z" fill="#c9355f" opacity=".8" />
      <g {...line} stroke="#e86a8d" strokeWidth="3.5"><path d="M14 54 6 58M15 59l-7 7M19 64l-4 9M25 67v9" /></g>
      <path d="M24 38q12-5 26-5" {...line} stroke="#ffb3c7" strokeWidth="2.5" />
    </>
  ),
};

export default function Creature({ id, label = '' }) {
  return <svg className="creature" viewBox="0 0 120 90" role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={!label}>{ART[id]}</svg>;
}
