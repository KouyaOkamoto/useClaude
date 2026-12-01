#!/usr/bin/env python3
"""地面のテクスチャを Poly Haven（CC0）から取ってきて、assets/ に小さくして置く。

使い方: python3 fetch-assets.py   （Pillow が必要: pip install pillow）
並び順が world.js の LAYERS と対応する（ground0.jpg が 0 番目）。
"""
import io
import pathlib
import urllib.request

from PIL import Image

# (Poly Haven の名前, 用途)
LAYERS = [
    ("forrest_ground_01", "草地"),
    ("rock_face_03", "岩肌"),
    ("cliff_side", "地層の崖"),
    ("coast_sand_01", "砂"),
    ("snow_01", "雪"),
    ("dry_ground_01", "ひび割れた地面"),
]
URL = "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/{0}/{0}_{1}_1k.jpg"
OUT = pathlib.Path(__file__).parent / "assets"


def fetch(name, kind):
    with urllib.request.urlopen(URL.format(name, kind)) as r:
        return Image.open(io.BytesIO(r.read())).convert("RGB")


def main():
    OUT.mkdir(exist_ok=True)
    for i, (name, label) in enumerate(LAYERS):
        fetch(name, "diff").resize((1024, 1024), Image.LANCZOS).save(OUT / f"ground{i}.jpg", quality=82, optimize=True)
        fetch(name, "nor_gl").resize((512, 512), Image.LANCZOS).save(OUT / f"ground{i}_n.jpg", quality=88, optimize=True)
        print(f"ground{i}: {name}（{label}）")


if __name__ == "__main__":
    main()
