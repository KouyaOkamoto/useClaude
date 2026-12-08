// チーム分け：2 人は 1 対 1、3 人は 2 対 1、4 人は 2 対 2。1 チームは 1〜2 人。
import type { Team } from "./physics";

export type Teams = [string[], string[]];

/** ランダムに分ける（多い方が左になるとは限らない） */
export function randomTeams(players: string[], rand: () => number = Math.random): Teams {
  const a = [...players];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  const left = Math.ceil(a.length / 2);
  const t: Teams = [a.slice(0, left), a.slice(left)];
  return rand() < 0.5 ? t : [t[1], t[0]];
}

export function validTeams(t: Teams): boolean {
  return t.every((x) => x.length >= 1 && x.length <= 2);
}

/** 1 人を相手のチームへ移す。分けられない形（0 人・3 人）になるなら null */
export function moveToOther(t: Teams, id: string): Teams | null {
  const from = t[0].includes(id) ? 0 : t[1].includes(id) ? 1 : -1;
  if (from < 0) return null;
  const next: Teams = [t[0].filter((x) => x !== id), t[1].filter((x) => x !== id)];
  next[from === 0 ? 1 : 0].push(id);
  return validTeams(next) ? next : null;
}

/** 2 人を入れ替える（別のチームの人どうし） */
export function swapPlayers(t: Teams, a: string, b: string): Teams | null {
  const ta = teamOf(t, a), tb = teamOf(t, b);
  if (ta == null || tb == null || ta === tb) return null;
  const next: Teams = [t[0].map((x) => (x === a ? b : x === b ? a : x)), t[1].map((x) => (x === a ? b : x === b ? a : x))];
  return next;
}

export function teamOf(t: Teams, id: string): Team | null {
  return t[0].includes(id) ? 0 : t[1].includes(id) ? 1 : null;
}
