"""焼いた素材を、ゲームで使う形（assets/trees, assets/rocks）にする。
使い方: python3 process.py <作業フォルダ> <出力先 assets/> <木の格子数>
- 木: 透明な所の色を周りの葉の色で埋めてから（縮小したときに縁が黒くならないように）WebP にする
- 岩: モデルの写真テクスチャを 512 に縮め、平均の色を記録する
"""
import json, pathlib, sys
from PIL import Image, ImageFilter

work, out, grid = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), int(sys.argv[3])

def bleed(img):
    rgb = img.convert("RGB")
    alpha = img.getchannel("A")
    mask = alpha.point(lambda a: 255 if a > 8 else 0)
    filled = rgb.copy()
    cur_mask = mask
    for r in (2, 4, 8, 16, 32):
        # 色を持つ所だけをぼかして広げ、まだ空いている所に入れる
        blurred = Image.composite(filled, Image.new("RGB", rgb.size), cur_mask).filter(ImageFilter.BoxBlur(r))
        weight = cur_mask.filter(ImageFilter.BoxBlur(r))
        px_b, px_w = blurred.load(), weight.load()
        norm = Image.new("RGB", rgb.size)
        pn = norm.load()
        w, h = rgb.size
        for y in range(h):
            for x in range(w):
                k = px_w[x, y]
                if k:
                    c = px_b[x, y]
                    pn[x, y] = tuple(min(255, v * 255 // k) for v in c)
        filled = Image.composite(filled, norm, cur_mask)
        cur_mask = weight.point(lambda a: 255 if a > 0 else 0)
    filled.putalpha(alpha)
    return filled

trees = json.loads((work / "out/impostor/info.json").read_text())
(out / "trees").mkdir(parents=True, exist_ok=True)
for name, info in trees.items():
    a = Image.open(work / f"out/impostor/{name}_albedo.png")
    n = Image.open(work / f"out/impostor/{name}_normal.png")
    # 小さく縮めた画像で埋めてから元の大きさへ（速さのため）
    small = bleed(a.resize((a.width // 2, a.height // 2), Image.LANCZOS)).resize(a.size, Image.BILINEAR)
    filled = Image.composite(a.convert("RGB"), small.convert("RGB"), a.getchannel("A").point(lambda v: 255 if v > 8 else 0))
    filled.putalpha(a.getchannel("A"))
    filled.save(out / f"trees/{name}.webp", quality=84, method=6)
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
