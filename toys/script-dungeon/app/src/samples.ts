// 最初に入っているスクリプト（設計ドキュメントの例をもとにしたもの）。
// 行き止まりの扱いなど、わざと改善の余地を残している。
export const SAMPLE_SCRIPT = `// 1手番に1回呼ばれる。行動を1つ return する（返さなければ待機）
function onTurn(me, world) {
  const enemy = world.nearestEnemy();
  if (enemy && me.distanceTo(enemy) <= 1) return act.attack(enemy);

  // HPが減ったら帰還（詠唱3手番、攻撃されると中断）
  if (me.hp() < me.maxHp() * 0.3) return act.retreat();

  const stairs = world.stairs();
  if (world.exploredRatio() >= 0.7 && stairs) {
    if (me.distanceTo(stairs) === 0) return act.descend();
    return act.moveToward(stairs);
  }

  const dirs = world.unknownNeighbors();
  if (dirs.length > 0) {
    memory.lastDir = dirs[0];
    return act.move(dirs[0]);
  }
  return act.move(memory.lastDir ?? "N"); // 行き止まりの扱いが課題になる
}
`;

export const EXAMPLES: { name: string; code: string }[] = [
  { name: "最初のスクリプト", code: SAMPLE_SCRIPT },
  {
    name: "右手法（壁に沿って進む）",
    code: `// 右手を壁につけて歩く。動けたら右へ、ぶつかったら左へ向きを変える
const TURN_R = { N: "E", E: "S", S: "W", W: "N" };
const TURN_L = { N: "W", W: "S", S: "E", E: "N" };

function onTurn(me, world) {
  const enemy = world.nearestEnemy();
  if (enemy && me.distanceTo(enemy) <= 1) return act.attack(enemy);
  if (me.hp() < me.maxHp() * 0.35) return act.retreat();

  const stairs = world.stairs();
  if (stairs && world.exploredRatio() >= 0.8) {
    if (me.distanceTo(stairs) === 0) return act.descend();
    return act.moveToward(stairs);
  }

  // memory は2枠：向き（facing）と前の手番の位置（last）
  const p = me.pos();
  const here = p.x + "," + p.y;
  const facing = memory.facing ?? "N";
  const dir = memory.last === here ? TURN_L[facing] : TURN_R[facing];
  memory.facing = dir;
  memory.last = here;
  return act.move(dir);
}
`,
  },
  {
    name: "Lv8〜：経路で未知の境界へ",
    code: `// world.path / world.tileAt（Lv8）と act.moveTo（Lv12）を使う。Lv8〜11 は path の1歩目へ move する
const DIR = (a, b) => b.x > a.x ? "E" : b.x < a.x ? "W" : b.y > a.y ? "S" : "N";

function frontier(me, world) {
  const p = me.pos();
  let best = null, bd = 1e9;
  for (let y = 0; y < 30; y++) for (let x = 0; x < 44; x++) {
    const t = world.tileAt({ x, y });
    if (t === "unknown" || t === "wall" || t === "trap") continue;
    const edge = world.isUnknown({ x: x + 1, y }) || world.isUnknown({ x: x - 1, y })
      || world.isUnknown({ x, y: y + 1 }) || world.isUnknown({ x, y: y - 1 });
    if (!edge) continue;
    const d = Math.abs(x - p.x) + Math.abs(y - p.y);
    if (d < bd) { bd = d; best = { x, y }; }
  }
  return best;
}

function go(me, world, to) {
  const path = world.path(to);
  if (path && path.length) return act.moveTo ? act.moveTo(to) : act.move(DIR(me.pos(), path[0]));
  // 経路がない（敵が道を塞いでいるなど）：まだ踏んでいない方向へ。なければ適当に
  const dirs = world.unknownNeighbors();
  return act.move(dirs[0] ?? ["N", "E", "S", "W"][me.pos().x % 4]);
}

function onTurn(me, world) {
  const enemy = world.nearestEnemy();
  if (enemy && me.distanceTo(enemy) <= 1) {
    const hp = enemy.hp && enemy.hp();
    // 格上（hp が null）で自分の HP が少なければ逃げる
    if (hp === null && me.hp() < me.maxHp() * 0.6) return act.retreat();
    return act.attack(enemy);
  }
  if (me.hp() < me.maxHp() * 0.35) {
    const potion = me.inventory && me.inventory().find((i) => i.kind === "potion");
    if (potion) return act.useItem(potion);
    return act.retreat();
  }
  const full = me.inventory && me.inventory().length >= 6;
  const item = world.itemsInView && world.itemsInView().find((i) => !full || i.kind === "gold" || i.kind === "chest");
  if (item) {
    if (me.distanceTo(item.pos) === 0) return act.pickUp();
    return go(me, world, item.pos);
  }
  const f = frontier(me, world);
  if (f) return go(me, world, f);
  const stairs = world.stairs();
  if (stairs) return me.distanceTo(stairs) === 0 ? act.descend() : go(me, world, stairs);
  return act.retreat();
}
`,
  },
];
