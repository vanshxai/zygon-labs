"""Makes public/, the folder to host (Vercel: deploy public/). Web-sized copies of everything.  python build.py"""
import glob, hashlib, json, os, shutil, struct, zlib
import numpy as np
from PIL import Image
import server

ROOT, OUT = server.ROOT, os.path.join(server.ROOT, "public")
MANIFEST = {}


def write(name, head, data):
    """same record format as cloud.js: exponent codes, low and high bytes stored apart so they pack well"""
    codes = server.ENC[np.frombuffer(data, np.uint8)].view(np.uint8)
    body = zlib.compress(codes[0::2].tobytes() + codes[1::2].tobytes(), 6)
    head = json.dumps({**head, "p": 1}).encode()
    blob = struct.pack("<I", len(head)) + head + body
    open(os.path.join(OUT, "data", name + ".zx"), "wb").write(blob)
    raw = zlib.decompress(body); n = len(raw) // 2
    back = np.round(np.exp((np.frombuffer(raw, np.uint8, n).astype(np.uint16) | np.frombuffer(raw, np.uint8, n, n).astype(np.uint16) << 8) * server.K) - 1).astype(np.uint8)
    assert back.tobytes() == data, name
    MANIFEST[name] = hashlib.sha256(blob).hexdigest()[:16]
    print(f"{name:24s}{len(blob)/1e6:7.1f} MB", flush=True)


os.makedirs(os.path.join(OUT, "data"), exist_ok=True)
world = server.world()
for name in world["textures"]:
    im = Image.open(os.path.join(ROOT, "assets", "tex", name + ".jpg")).convert("RGBA").resize((3072, 1536) if name == "sky" else (896, 896), Image.LANCZOS)
    write(name, {"w": im.width, "h": im.height}, im.tobytes())
head, codes = None, None
blob = open(os.path.join(ROOT, "data", "island_tree_02.zx"), "rb").read(); n = struct.unpack("<I", blob[:4])[0]; head = json.loads(blob[4:4 + n])
pixels = np.round(np.exp(np.frombuffer(zlib.decompress(blob[4 + n:]), "<u2") * server.K) - 1).astype(np.uint8)
tree = Image.frombuffer("RGBA", (head["w"], head["h"]), pixels.tobytes()).resize((head["w"] // 2, head["h"] // 2), Image.LANCZOS)
write("island_tree_02", {"w": tree.width, "h": tree.height}, tree.tobytes())
for asset in world["assets"]:
    if asset == "island_tree_02": continue
    folder, files, data = os.path.join(ROOT, "assets", "models", asset), {}, b""
    for path in sorted(glob.glob(os.path.join(folder, "**", "*.*"), recursive=True)):
        part = open(path, "rb").read(); files[os.path.relpath(path, folder).replace(os.sep, "/")] = [len(data), len(part)]; data += part
    write("m_" + asset, {"files": files}, data)

world["tree"] = json.load(open(os.path.join(ROOT, "data", "island_tree_02.json")))
json.dump(world, open(os.path.join(OUT, "world.json"), "w"))
json.dump(MANIFEST, open(os.path.join(OUT, "manifest.json"), "w"), indent=1)
for f in ("index.html", "cloud.js", "config.js", "convert_vehicles.py", os.path.join("assets", "SOURCES.txt")): shutil.copy(os.path.join(ROOT, f), OUT)
shutil.copy(os.path.join(ROOT, "assets", "models", "male", "LICENSE.md"), os.path.join(OUT, "LICENSE-characters-MIT.md"))
shutil.copy(os.path.join(ROOT, "assets", "src", "jet", "COPYING"), os.path.join(OUT, "LICENSE-jet-GPL.txt"))
shutil.copy(os.path.join(ROOT, "assets", "src", "robot", "unitree_g1", "LICENSE"), os.path.join(OUT, "LICENSE-robot-BSD.txt"))
for f in glob.glob(os.path.join(OUT, "data", "*.zx")):
    if os.path.splitext(os.path.basename(f))[0] not in MANIFEST: os.remove(f)
size = sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(OUT) for f in fs)
print(f"public/ is {size/1e6:.1f} MB")
