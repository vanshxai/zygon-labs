"""Download CC0 assets from Poly Haven.  python fetch.py model:Barrel_01 tex:asphalt_02 sky:<id>"""
import json, os, sys, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "asset-fetch/1.0"}), timeout=300).read()


def save(url, path):
    if os.path.exists(path): return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    data = get(url)
    open(path, "wb").write(data)
    with open(os.path.join(ROOT, "assets", "SOURCES.txt"), "a") as f: f.write(f"{len(data)} bytes  CC0  {url}\n")


for arg in sys.argv[1:]:
    kind, name = arg.split(":")
    files = json.loads(get("https://api.polyhaven.com/files/" + name))
    if kind == "model":
        g = files["gltf"]["1k"]["gltf"]
        folder = os.path.join(ROOT, "assets", "models", name)
        save(g["url"], os.path.join(folder, "model.gltf"))
        for rel, f in g["include"].items(): save(f["url"], os.path.join(folder, rel))
    elif kind == "tex":
        save(files["Diffuse"]["2k"]["jpg"]["url"], os.path.join(ROOT, "assets", "tex", name + ".jpg"))
    else:
        save(files["tonemapped"]["url"], os.path.join(ROOT, "assets", "tex", "sky.jpg"))
        save(files["hdri"]["1k"]["hdr"]["url"], os.path.join(ROOT, "assets", "env.hdr"))
    print("ok", arg, flush=True)
