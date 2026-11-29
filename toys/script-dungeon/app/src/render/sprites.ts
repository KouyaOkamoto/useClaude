// 仮の素材：8x8 のドット絵を文字列で描き、16x16 のテクスチャにする。
// 0x72 の DungeonTileset II を assets/ に置いたら差し替える（README 参照）。
const PAL: Record<string, string> = {
  k: "#1a1420", w: "#f4efe6", s: "#f2c79a", b: "#3b6fd1", B: "#26478c", r: "#d24b3e", R: "#8e2a22",
  g: "#5fb84a", G: "#2f6e2a", y: "#f0c93a", Y: "#a5821b", p: "#9d5fd1", P: "#5d3285", o: "#e08a3c",
  c: "#7fd6e0", n: "#8a6a4a", N: "#5a4230", h: "#c9c3b8", H: "#8b857c", a: "#55505a",
};

const ART: Record<string, string[]> = {
  hero: ["...yy...", "..ssss..", "..skks..", "..ssss..", ".bbbbbb.", "s.bbbb.s", "..B..B..", "..k..k.."],
  slime: ["........", "........", "...gg...", "..gggg..", ".gwkgwg.", ".gggggg.", "GGGGGGGG", "........"],
  bat: ["........", "p......p", "pp.pp.pp", "ppppppp.", ".pwppwp.", "..pppp..", "...pp...", "........"],
  goblin: ["..g..g..", "..gggg..", ".gykgykg", "..gggg..", "..NNNN..", ".gNNNNg.", "..N..N..", "..k..k.."],
  spider: ["........", "k.k..k.k", ".kkkkkk.", "kkrkkrkk", ".kkkkkk.", "k.kkkk.k", ".k....k.", "........"],
  skeleton: ["..hhhh..", ".hkhhkh.", "..hhhh..", "...hh...", ".hhhhhh.", "h..hh..h", "..h..h..", "..h..h.."],
  ghost: ["..cccc..", ".cccccc.", ".ckcckc.", ".cccccc.", ".cccccc.", ".cccccc.", ".c.cc.c.", "........"],
  orc: [".GGGGGG.", "GGkGGkGG", "GGGGGGGG", "GwGGGGwG", ".NNNNNN.", "GNNNNNNG", ".NN..NN.", ".kk..kk."],
  boss: ["h.RRRR.h", "hRRRRRRh", "RRkRRkRR", "RRRRRRRR", ".RwRRwR.", "RRRRRRRR", ".RR..RR.", ".kk..kk."],
  gold: ["........", "........", "...yy...", "..yYyy..", ".yyyyYy.", ".yYyyyy.", "..yyyy..", "........"],
  potion: ["...nn...", "...ww...", "..wrrw..", ".wrrrrw.", ".rrrrrr.", ".rrrrrr.", "..rrrr..", "........"],
  antidote: ["...nn...", "...ww...", "..wggw..", ".wggggw.", ".gggggg.", ".gggggg.", "..gggg..", "........"],
  firebomb: ["...o....", "..oy....", "...nn...", "..kkkk..", ".kRRRRk.", ".kRRRRk.", "..kkkk..", "........"],
  chest: ["........", ".NNNNNN.", "NnnnnnnN", "NNNyyNNN", "NnnyynnN", "NnnnnnnN", "NNNNNNNN", "........"],
  stairs: ["kkkkkkkk", "khhhhhhk", "kkkhhhhk", "kkkkkhhk", "kkkkkkhk", "kkkkkkkk", "kkkkkkkk", "kkkkkkkk"],
  exit: ["........", "..cccc..", ".c....c.", "c..cc..c", "c..cc..c", ".c....c.", "..cccc..", "........"],
  trap: ["........", ".h.h.h..", "..h.h.h.", ".h.h.h..", "..h.h.h.", ".h.h.h..", "........", "........"],
};

export const TILE = 16;

export function makeSpriteCanvas(key: string): HTMLCanvasElement {
  const art = ART[key] ?? ART.slime;
  const c = document.createElement("canvas");
  c.width = TILE; c.height = TILE;
  const g = c.getContext("2d")!;
  art.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === ".") return;
    g.fillStyle = PAL[ch];
    g.fillRect(x * 2, y * 2, 2, 2);
  }));
  return c;
}

export function makeTileCanvas(kind: "wall" | "floor" | "corridor"): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = TILE; c.height = TILE;
  const g = c.getContext("2d")!;
  if (kind === "wall") {
    g.fillStyle = "#3a3340"; g.fillRect(0, 0, TILE, TILE);
    g.fillStyle = "#4a4252";
    for (let y = 0; y < TILE; y += 4) for (let x = (y / 4) % 2 ? 0 : 4; x < TILE; x += 8) g.fillRect(x, y, 7, 3);
  } else {
    g.fillStyle = kind === "floor" ? "#6b5f52" : "#575049"; g.fillRect(0, 0, TILE, TILE);
    g.fillStyle = kind === "floor" ? "#776a5c" : "#615951";
    g.fillRect(1, 1, 6, 6); g.fillRect(9, 9, 6, 6); g.fillRect(9, 1, 6, 6); g.fillRect(1, 9, 6, 6);
  }
  return c;
}

export const SPRITE_KEYS = Object.keys(ART);
