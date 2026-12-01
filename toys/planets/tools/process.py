"""焼いた素材を、ゲームで使う形（assets/trees, assets/rocks）にする。
使い方: python3 process.py <作業フォルダ> <出力先 assets/> <木の格子数>
- 木: 透明な所の色を周りの葉の色で埋めてから（縮小したときに縁が黒くならないように）WebP にする
- 岩: モデルの写真テクスチャを 512 に縮め、平均の色を記録する
"""
import json, pathlib, sys
import numpy as np
from PIL import Image

work, out, grid = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), int(sys.argv[3])

def bleed(img):
    """透明な所の色を、周りの色を広げて埋める（縮小したときに縁が黒くならないように）"""
    a = np.asarray(img, dtype=np.float32)
    rgb, alpha = a[..., :3], a[..., 3:] / 255.0
    mask = (alpha > 0.03).astype(np.float32)
    acc, w = rgb * mask, mask.copy()
    out = rgb.copy()
    filled = mask[..., 0] > 0
    for r in (1, 2, 4, 8, 16, 32, 64):
        # 縦横にずらして足すだけの、簡単なぼかし
        acc2, w2 = acc.copy(), w.copy()
        for dy, dx in ((r, 0), (-r, 0), (0, r), (0, -r)):
            acc2 += np.roll(acc, (dy, dx), axis=(0, 1))
            w2 += np.roll(w, (dy, dx), axis=(0, 1))
        acc, w = acc2, w2
        new = (~filled) & (w[..., 0] > 0)
        out[new] = acc[new] / w[new]
        filled |= new
    res = np.concatenate([out, a[..., 3:]], axis=-1)
    return Image.fromarray(np.clip(res, 0, 255).astype(np.uint8), "RGBA")

trees = json.loads((work / "out/impostor/info.json").read_text())
(out / "trees").mkdir(parents=True, exist_ok=True)
for name, info in trees.items():
    a = Image.open(work / f"out/impostor/{name}_albedo.png")
    n = Image.open(work / f"out/impostor/{name}_normal.png")
    bleed(a.convert("RGBA")).save(out / f"trees/{name}.webp", quality=84, method=6)
    nfill = Image.composite(n.convert("RGBA"), Image.new("RGBA", n.size, (128, 255, 128, 200)), a.getchannel("A").point(lambda v: 255 if v > 8 else 0))
    nfill.resize((n.width // 2, n.height // 2), Image.LANCZOS).save(out / f"trees/{name}_n.webp", quality=88, method=6)
    info["grid"] = grid
    print(name, (out / f"trees/{name}.webp").stat().st_size // 1024, "KB")
(out / "trees/info.json").write_text(json.dumps(trees, indent=1))

rocks = json.loads((work / "out/rock/info.json").read_text())
(out / "rocks").mkdir(parents=True, exist_ok=True)
for name, info in rocks.items():
    tex = sorted((work / f"models/{name}/textures").glob("*"))
    diff = next(t for t in tex if "_diff_" in t.name)
    nor = next(t for t in tex if "_nor_gl_" in t.name)
    d = Image.open(diff).convert("RGB").resize((512, 512), Image.LANCZOS)
    d.save(out / f"rocks/{name}.jpg", quality=84, optimize=True)
    Image.open(nor).convert("RGB").resize((512, 512), Image.LANCZOS).save(out / f"rocks/{name}_n.jpg", quality=88, optimize=True)
    m = d.resize((1, 1), Image.BOX).getpixel((0, 0))
    info["mean"] = [round(max(v, 5) / 255, 3) for v in m]
    (out / f"rocks/{name}.bin").write_bytes((work / f"out/rock/{name}.bin").read_bytes())
    print(name, info)
(out / "rocks/info.json").write_text(json.dumps(rocks, indent=1))
