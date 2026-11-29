// フロアの自動生成：部屋を置き、最小全域木＋α の通路でつなぐ「部屋と通路のグラフ構造」。
// ダンジョン管理モードの手組みマップも同じ FloorMap を使う想定。
import { Rng } from "./rng";
import type { FloorMap, Pos, Room, TileKind } from "./types";

export function generateFloor(rng: Rng, width: number, height: number, opts: { stairs: boolean; rooms?: number }): FloorMap {
  const tiles: TileKind[] = new Array(width * height).fill("wall");
  const roomAt: number[] = new Array(width * height).fill(-1);
  const rooms: Room[] = [];
  const want = opts.rooms ?? rng.int(6, 9);
  for (let tries = 0; rooms.length < want && tries < 400; tries++) {
    const w = rng.int(4, 9), h = rng.int(3, 6);
    const x = rng.int(1, width - w - 2), y = rng.int(1, height - h - 2);
    // 他の部屋と2マス以上離す
    if (rooms.some((r) => x < r.x + r.w + 2 && x + w + 2 > r.x && y < r.y + r.h + 2 && y + h + 2 > r.y)) continue;
    rooms.push({ id: rooms.length, x, y, w, h });
  }
  for (const r of rooms)
    for (let yy = r.y; yy < r.y + r.h; yy++)
      for (let xx = r.x; xx < r.x + r.w; xx++) { tiles[yy * width + xx] = "floor"; roomAt[yy * width + xx] = r.id; }

  // 最小全域木（プリム法、中心間のマンハッタン距離）
  const c = (r: Room): Pos => ({ x: r.x + (r.w >> 1), y: r.y + (r.h >> 1) });
  const dist = (a: Room, b: Room) => Math.abs(c(a).x - c(b).x) + Math.abs(c(a).y - c(b).y);
  const inTree = new Set([0]);
  const edges: [number, number][] = [];
  while (inTree.size < rooms.length) {
    let best: [number, number] | null = null, bd = Infinity;
    for (const a of inTree) for (const b of rooms) if (!inTree.has(b.id)) {
      const d = dist(rooms[a], b);
      if (d < bd) { bd = d; best = [a, b.id]; }
    }
    edges.push(best!);
    inTree.add(best![1]);
  }
  // ループを少し足す（行き止まりだらけにしない）
  for (let i = 0; i < Math.max(1, rooms.length >> 2); i++) {
    const a = rng.int(0, rooms.length - 1), b = rng.int(0, rooms.length - 1);
    if (a !== b && !edges.some(([p, q]) => (p === a && q === b) || (p === b && q === a))) edges.push([a, b]);
  }
  const carve = (x: number, y: number) => { const i = y * width + x; if (tiles[i] === "wall") tiles[i] = "corridor"; };
  for (const [a, b] of edges) {
    const p = c(rooms[a]), q = c(rooms[b]);
    const horizFirst = rng.chance(0.5);
    let x = p.x, y = p.y;
    const stepX = () => { while (x !== q.x) { x += Math.sign(q.x - x); carve(x, y); } };
    const stepY = () => { while (y !== q.y) { y += Math.sign(q.y - y); carve(x, y); } };
    if (horizFirst) { stepX(); stepY(); } else { stepY(); stepX(); }
  }
  // 通路が部屋を貫いた場合、その部屋同士も実際につながっている。グラフは通路の連結から作り直す。
  const realEdges = roomAdjacency(width, height, tiles, roomAt, rooms.length);

  // 帰還地点は最初の部屋、階段は帰還地点から最も遠い部屋
  const start = rooms[0];
  const exit = c(start);
  const far = farthestRoom(width, height, tiles, roomAt, exit);
  const stairs = c(rooms[far]);
  return { width, height, tiles, roomAt, rooms, edges: realEdges, exit, stairs, hasStairs: opts.stairs };
}

export function isWalkable(m: FloorMap, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < m.width && y < m.height && m.tiles[y * m.width + x] !== "wall";
}

const DIRS4: Pos[] = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }];

function bfs(width: number, height: number, tiles: TileKind[], from: Pos): number[] {
  const d = new Array(width * height).fill(-1);
  const q = [from.y * width + from.x];
  d[q[0]] = 0;
  for (let h = 0; h < q.length; h++) {
    const i = q[h], x = i % width, y = (i / width) | 0;
    for (const v of DIRS4) {
      const nx = x + v.x, ny = y + v.y, j = ny * width + nx;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || tiles[j] === "wall" || d[j] >= 0) continue;
      d[j] = d[i] + 1; q.push(j);
    }
  }
  return d;
}

function farthestRoom(width: number, height: number, tiles: TileKind[], roomAt: number[], from: Pos): number {
  const d = bfs(width, height, tiles, from);
  let best = 0, bd = -1;
  for (let i = 0; i < d.length; i++) if (roomAt[i] >= 0 && d[i] > bd) { bd = d[i]; best = roomAt[i]; }
  return best;
}

// 部屋どうしの接続：部屋から出て通路だけをたどり、別の部屋に入れたら辺とする
function roomAdjacency(width: number, height: number, tiles: TileKind[], roomAt: number[], n: number): [number, number][] {
  const set = new Set<string>();
  for (let r = 0; r < n; r++) {
    const seen = new Set<number>();
    const q: number[] = [];
    for (let i = 0; i < tiles.length; i++) if (roomAt[i] === r) { q.push(i); seen.add(i); }
    for (let h = 0; h < q.length; h++) {
      const i = q[h], x = i % width, y = (i / width) | 0;
      for (const v of DIRS4) {
        const nx = x + v.x, ny = y + v.y, j = ny * width + nx;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || tiles[j] === "wall" || seen.has(j)) continue;
        seen.add(j);
        if (roomAt[j] >= 0 && roomAt[j] !== r) { const a = Math.min(r, roomAt[j]), b = Math.max(r, roomAt[j]); set.add(a + "," + b); continue; }
        if (roomAt[j] === -1) q.push(j);
      }
    }
  }
  return [...set].map((s) => s.split(",").map(Number) as [number, number]);
}
