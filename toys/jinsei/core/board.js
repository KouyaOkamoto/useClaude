// 盤面の生成。generateBoard(seed, length) は同じ引数なら必ず同じ盤面を返す。
// 盤面はプレーンな JSON（マスの配列と、表示用の区間の配列）。
//
// マス: { id, type, stage, stop, next: [id...], params: {...}, short, text }
//   type   start / money / payday / job / branch / marry / child / choice / market / rest / goal
//   stage  student / work / family / old
//   stop   true なら、通りかかっただけでもそこで止まる（職業・分岐・結婚・ゴール）
//   next   次のマス。分岐マスだけ 2 つ
// 区間: { kind: 'line', stage, ids } または { kind: 'fork', stage, branchId, lanes: [{ option, label, ids }, ...] }

import { createRng, hashSeed } from './rng.js';

// 長さごとの目安のマス数（短い方の道を通ったときの、スタートからゴールまで）
export const LENGTHS = {
  short: { label: '短い', squares: 30 },
  normal: { label: 'ふつう', squares: 60 },
  long: { label: '長い', squares: 100 },
};

export const STAGES = {
  student: '学生時代',
  work: '仕事',
  family: '家庭',
  old: '老後',
};

export const TUITION = 30; // 大学の学費（万円）

// 職業（給料は給料日1回あたり、万円）
export const JOBS = {
  basic: [
    { id: 'clerk', name: '店員', salary: 12 },
    { id: 'driver', name: '配達ドライバー', salary: 14 },
    { id: 'carpenter', name: '大工', salary: 16 },
    { id: 'cook', name: '料理人', salary: 15 },
    { id: 'stylist', name: '美容師', salary: 13 },
    { id: 'farmer', name: '農家', salary: 14 },
  ],
  degree: [
    { id: 'engineer', name: 'エンジニア', salary: 22 },
    { id: 'doctor', name: '医師', salary: 30 },
    { id: 'lawyer', name: '弁護士', salary: 28 },
    { id: 'teacher', name: '教師', salary: 18 },
    { id: 'researcher', name: '研究者', salary: 20 },
    { id: 'pilot', name: 'パイロット', salary: 26 },
  ],
};

// お金のマス（文言, 金額）
const MONEY = {
  student: [
    ['お年玉をもらった', 5], ['アルバイト代が入った', 6], ['テストで満点、ごほうび', 3],
    ['自転車が壊れた', -3], ['教科書を買った', -4], ['スマホの画面を割った', -5], ['部活の合宿', -4],
  ],
  work: [
    ['ボーナスが出た', 15], ['副業がうまくいった', 10], ['表彰された', 8],
    ['車を買った', -20], ['資格の勉強', -8], ['引っ越し', -10], ['財布を落とした', -5],
  ],
  family: [
    ['家を買った', -40], ['家族旅行', -10], ['宝くじが当たった', 20], ['ペットを飼った', -6],
    ['車を買い替えた', -15], ['親から仕送り', 10], ['リフォーム', -12],
  ],
  old: [
    ['退職金が出た', 30], ['孫にお小遣い', -5], ['世界一周旅行', -25], ['趣味の作品が売れた', 12],
    ['健康診断で異常なし', 3], ['老人ホームの見学', -6],
  ],
};

// 災難（保険に入っていれば損をしない）
const DISASTERS = [
  ['火事にあった', -30], ['交通事故にあった', -20], ['台風で家が壊れた', -25], ['大きな病気で入院', -18],
];

const MARKET = [['株価が上がった', 6], ['株価が大きく上がった', 12], ['株価が下がった', -6], ['株価が暴落した', -12]];

const ICONS = {
  start: '🏁', money: '💰', payday: '💴', job: '💼', branch: '🔀', marry: '💍', child: '👶',
  choice: '❓', market: '📈', rest: '💤', goal: '🏆',
};

export function squareIcon(sq) {
  if (sq.type === 'money' && sq.params.insurable) return '⚠️';
  if (sq.type === 'money' && sq.params.amount < 0) return '💸';
  if (sq.type === 'choice') return { stock: '📈', insurance: '🛡️', gamble: '🎲' }[sq.params.kind];
  if (sq.type === 'market') return sq.params.delta > 0 ? '📈' : '📉';
  return ICONS[sq.type];
}

const yen = (n) => `${n > 0 ? '+' : ''}${n}万`;

export function generateBoard(seed, length) {
  const spec = LENGTHS[length];
  if (!spec) throw new Error(`unknown length: ${length}`);
  const N = spec.squares;
  const rng = createRng(hashSeed(`${seed}|board|${length}`));
  const squares = [];
  const segments = [];

  const add = (type, stage, params = {}, short = '', text = '', stop = false) => {
    const id = squares.length;
    squares.push({ id, type, stage, stop, next: [], params, short, text });
    return id;
  };

  // ---- 区間ごとのマス数（短い方の道で合計 N になるように、家庭の区間で調整する）
  const withFork2 = N >= 50;
  const nStudent = Math.max(3, Math.round(N * 0.12)); // 学生の通常マス
  const nUniv = Math.max(3, Math.round(N * 0.1)); // 大学ルート
  const nWorkLane = Math.max(2, Math.round(N * 0.05)); // すぐ就職ルート
  const nWork = Math.round(N * 0.22);
  const nLane2 = withFork2 ? Math.round(N * 0.1) : 0;
  const nOld = Math.max(3, Math.round(N * 0.13));
  const fixed = 1 /* start */ + nStudent + 1 /* branch */ + nWorkLane + 1 /* job */ + nWork + 1 /* marry */
    + (withFork2 ? 1 + nLane2 : 0) + nOld + 1 /* goal */;
  const nFamily = Math.max(4, N - fixed);
  const nFamilyA = withFork2 ? Math.ceil(nFamily / 2) : nFamily; // 2つ目の分岐の前
  const nFamilyB = nFamily - nFamilyA; // 2つ目の分岐の後

  // ---- マスの中身
  const moneySq = (stage) => {
    const [label, amount] = rng.pick(MONEY[stage]);
    return add('money', stage, { amount, insurable: false }, yen(amount), `${label}（${yen(amount)}円）`);
  };
  const disasterSq = (stage) => {
    const [label, amount] = rng.pick(DISASTERS);
    return add('money', stage, { amount, insurable: true }, yen(amount), `${label}（${yen(amount)}円・保険があれば0）`);
  };
  const paydaySq = (stage) => {
    const kind = stage === 'old' ? 'pension' : 'salary';
    return add('payday', stage, { kind }, kind === 'pension' ? '年金' : '給料日',
      kind === 'pension' ? '年金の日（給料の半分、無職なら5万円）' : '給料日（職業の給料をもらう）');
  };
  const restSq = (stage) => add('rest', stage, {}, '1回休み', '風邪をひいた。1回休み');
  const childSq = (stage) => {
    const count = rng.next() < 0.2 ? 2 : 1;
    return add('child', stage, { count }, count === 2 ? '双子' : '子ども',
      count === 2 ? '双子が生まれた！（全員からお祝い）' : '子どもが生まれた！（全員からお祝い）');
  };
  const marketSq = (stage) => {
    const [label, delta] = rng.pick(MARKET);
    return add('market', stage, { delta }, delta > 0 ? '株高' : '株安', `${label}（1株 ${yen(delta)}円）`);
  };
  const choiceSq = (stage, kind) => {
    const t = {
      stock: ['株', '株を1株買えるチャンス'],
      insurance: ['保険', '保険に入れる（10万円）'],
      gamble: ['賭け', '10万円かけて、サイコロ4以上で30万円'],
    }[kind];
    return add('choice', stage, { kind }, t[0], t[1]);
  };

  // 中身の作り方の一覧から、決まった数のマスを作る。必ず入れるもの + 重み付きのランダム、を混ぜてから並べる
  const fill = (stage, count, required, weighted, paydayEvery) => {
    const makers = [...required];
    const total = weighted.reduce((a, w) => a + w[0], 0);
    const nPay = paydayEvery ? Math.floor(count / paydayEvery) : 0;
    const maxRest = Math.max(1, Math.floor(count / 8)); // 1回休みが続きすぎないように
    let rests = 0;
    while (makers.length < count - nPay) {
      let r = rng.next() * total;
      const w = weighted.find((x) => (r -= x[0]) < 0) ?? weighted[weighted.length - 1];
      if (w[1] === restSq && ++rests > maxRest) continue;
      makers.push(w[1]);
    }
    makers.length = count - nPay;
    for (let i = makers.length - 1; i > 0; i--) {
      const j = rng.int(i + 1);
      [makers[i], makers[j]] = [makers[j], makers[i]];
    }
    // 給料日はほぼ等間隔に差し込む
    for (let k = 1; k <= nPay; k++) makers.splice(Math.min(makers.length, k * paydayEvery - 1), 0, paydaySq);
    return makers.map((m) => m(stage));
  };

  const W = {
    student: [[5, moneySq], [1, restSq], [1, (s) => choiceSq(s, 'gamble')]],
    work: [[4, moneySq], [1.5, disasterSq], [1, restSq], [1, marketSq], [1, (s) => choiceSq(s, 'stock')],
      [0.6, (s) => choiceSq(s, 'insurance')], [0.6, (s) => choiceSq(s, 'gamble')]],
    family: [[4, moneySq], [1.5, disasterSq], [1.5, childSq], [1, marketSq], [0.8, (s) => choiceSq(s, 'stock')],
      [0.5, (s) => choiceSq(s, 'insurance')], [0.6, restSq]],
    old: [[4, moneySq], [1.2, disasterSq], [1, marketSq], [0.6, restSq]],
  };

  // ---- 学生時代
  const start = add('start', 'student', {}, 'スタート', 'スタート');
  const student = fill('student', nStudent, [], W.student, 0);
  const branch1 = add('branch', 'student', {
    options: [
      { id: 'univ', label: `大学へ進学（学費${TUITION}万円・良い職業）`, degree: true, cost: TUITION },
      { id: 'work', label: 'すぐに就職', degree: false, cost: 0 },
    ],
  }, '進路', '進路の分かれ道：大学へ進むか、すぐに就職するか', true);
  segments.push({ kind: 'line', stage: 'student', ids: [start, ...student, branch1] });

  const laneUniv = fill('student', nUniv, [], W.student, 0);
  const laneWork = fill('student', nWorkLane, [], [[1, moneySq]], 0);
  segments.push({
    kind: 'fork', stage: 'student', branchId: branch1,
    lanes: [
      { option: 'univ', label: '大学', ids: laneUniv },
      { option: 'work', label: 'すぐに就職', ids: laneWork },
    ],
  });

  // ---- 仕事
  const job = add('job', 'work', {}, '職業', '職業を選ぶ（大学を出ていると良い職業から選べる）', true);
  const work = fill('work', nWork, [(s) => choiceSq(s, 'stock'), (s) => choiceSq(s, 'insurance'), disasterSq],
    W.work, 5);
  segments.push({ kind: 'line', stage: 'work', ids: [job, ...work] });

  // ---- 家庭
  const marry = add('marry', 'family', {}, '結婚', '結婚！（全員からご祝儀）', true);
  const familyA = fill('family', nFamilyA, [childSq], W.family, 5);
  if (withFork2) {
    const branch2 = add('branch', 'family', {
      options: [
        { id: 'safe', label: '堅実な道（小さな出来事が多い）', degree: false, cost: 0 },
        { id: 'risky', label: '冒険の道（大きく増えたり減ったり）', degree: false, cost: 0 },
      ],
    }, '分かれ道', '人生の分かれ道：堅実な道か、冒険の道か', true);
    segments.push({ kind: 'line', stage: 'family', ids: [marry, ...familyA, branch2] });
    const laneSafe = fill('family', nLane2, [], [[3, moneySq], [1, childSq]], 4);
    const laneRisky = [];
    for (let i = 0; i < nLane2; i++) {
      const r = rng.next();
      if (r < 0.3) {
        const big = rng.int(2) === 0 ? 40 : -35;
        laneRisky.push(add('money', 'family', { amount: big, insurable: false }, yen(big),
          big > 0 ? `事業が大成功（${yen(big)}円）` : `事業に失敗（${yen(big)}円）`));
      } else if (r < 0.5) laneRisky.push(marketSq('family'));
      else if (r < 0.7) laneRisky.push(choiceSq('family', 'gamble'));
      else if (r < 0.85) laneRisky.push(choiceSq('family', 'stock'));
      else laneRisky.push(disasterSq('family'));
    }
    segments.push({
      kind: 'fork', stage: 'family', branchId: branch2,
      lanes: [
        { option: 'safe', label: '堅実な道', ids: laneSafe },
        { option: 'risky', label: '冒険の道', ids: laneRisky },
      ],
    });
    const familyB = fill('family', nFamilyB, [], W.family, 5);
    if (familyB.length) segments.push({ kind: 'line', stage: 'family', ids: familyB });
  } else {
    segments.push({ kind: 'line', stage: 'family', ids: [marry, ...familyA] });
  }

  // ---- 老後
  const old = fill('old', nOld, [], W.old, 4);
  const goal = add('goal', 'old', {}, 'ゴール', 'ゴール！（株を売り、子どもとゴール順のボーナスをもらう）', true);
  segments.push({ kind: 'line', stage: 'old', ids: [...old, goal] });

  // ---- つなぐ：区間の並び順に、前の区間の最後を次の区間の先頭へ
  let tails = [];
  for (const seg of segments) {
    if (seg.kind === 'line') {
      for (const t of tails) squares[t].next.push(seg.ids[0]);
      for (let i = 0; i < seg.ids.length - 1; i++) squares[seg.ids[i]].next.push(seg.ids[i + 1]);
      tails = [seg.ids[seg.ids.length - 1]];
    } else {
      const br = squares[seg.branchId];
      for (const lane of seg.lanes) {
        br.next.push(lane.ids[0]);
        br.params.options.find((o) => o.id === lane.option).next = lane.ids[0];
        for (let i = 0; i < lane.ids.length - 1; i++) squares[lane.ids[i]].next.push(lane.ids[i + 1]);
      }
      tails = seg.lanes.map((l) => l.ids[l.ids.length - 1]);
    }
  }

  return { seed: String(seed), length, start, goal, squares, segments };
}

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

// 同じ盤面を何度も作らないように覚えておく（結果は引数だけで決まるので、外から見れば純粋関数のまま）
const cache = new Map();
export function getBoard(seed, length) {
  const key = `${length}|${seed}`;
  let b = cache.get(key);
  if (!b) {
    b = deepFreeze(generateBoard(seed, length));
    if (cache.size > 32) cache.clear();
    cache.set(key, b);
  }
  return b;
}
