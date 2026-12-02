// イベントをログの文にする（DOM には触れない。名前は呼び出し側で textContent に入れる）

export const yen = (n) => `${n}万円`;
export const signed = (n) => `${n > 0 ? '+' : ''}${n}万円`;

// 名前の後ろに続く文を返す。null ならログに出さない
export function describe(e, state) {
  switch (e.type) {
    case 'dice': return `サイコロは ${e.value}`;
    case 'square': return e.text;
    case 'money': return `${signed(e.delta)}（${e.reason}）`;
    case 'payday':
      if (!e.amount) return e.pension ? '年金の日' : '給料日（仕事がないので0円）';
      return `${e.pension ? '年金' : '給料'} ${yen(e.amount)}${e.passing ? '（通過）' : ''}`;
    case 'job': return e.kept ? `今の仕事（${e.job.name}）を続ける` : `${e.job.name}になった（給料${e.job.salary}万円）`;
    case 'route': return `「${e.label.replace(/（.*$/, '')}」を選んだ`;
    case 'stock':
      if (e.bought) return `株を1株買った（${e.stocks}株）`;
      return e.reason ? `株を買えない（${e.reason}）` : '株は買わなかった';
    case 'insurance':
      if (e.used) return '保険のおかげで損をしなかった';
      if (e.already) return 'もう保険に入っている';
      if (e.bought) return '保険に入った';
      return e.reason ? `保険に入れない（${e.reason}）` : '保険には入らなかった';
    case 'gamble':
      if (!e.played) return e.reason ? `賭けられない（${e.reason}）` : '賭けはやめておいた';
      return `賭けのサイコロは ${e.value}…${e.win ? '勝ち！' : '負け'}`;
    case 'market': return `株価が ${signed(e.delta)} → 1株 ${yen(e.price)}`;
    case 'marry': return '結婚した！';
    case 'child': return e.count === 2 ? `双子が生まれた！（子ども${e.kids}人）` : `子どもが生まれた！（子ども${e.kids}人）`;
    case 'rest': return '次の番は休み';
    case 'skip': return 'お休み';
    case 'goal': return `${e.order}番目にゴール！ 資産 ${yen(e.final.total)}`;
    case 'gameOver': return null;
    case 'turn': return null;
    case 'move': return null;
    case 'decision': return null;
    case 'error': return `エラー：${e.message}`;
    default: return null;
  }
}
