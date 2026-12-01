"""Poly Haven のモデル（glTF・1k テクスチャ）を 作業フォルダ/models/ に落とす。
使い方: python3 fetch-models.py <作業フォルダ> <モデル名...>
"""
import json, os, sys, urllib.request, concurrent.futures as cf
op = urllib.request.build_opener(); op.addheaders = [("User-Agent", "asset-fetch/1.0")]; urllib.request.install_opener(op)
def get(url, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if not os.path.exists(path):
        urllib.request.urlretrieve(url, path)
def fetch(name):
    d = json.load(urllib.request.urlopen(f"https://api.polyhaven.com/files/{name}"))
    g = d["gltf"]["1k"]["gltf"]
    base = f"{sys.argv[1]}/models/{name}"
    jobs = [(g["url"], f"{base}/{name}.gltf")] + [(v["url"], f"{base}/{k}") for k, v in g["include"].items()]
    for u, p in jobs:
        get(u, p)
    return name
names = sys.argv[2:]
with cf.ThreadPoolExecutor(6) as ex:
    for n in ex.map(fetch, names):
        print("ok", n, flush=True)
