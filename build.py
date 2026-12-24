"""Makes public/, the folder to host (Vercel: deploy public/). Web-sized copies of everything.  python build.py"""
import glob, hashlib, io, json, os, shutil, struct, zlib
import numpy as np
from PIL import Image
import server

ROOT, OUT = server.ROOT, os.path.join(server.ROOT, "public")
MANIFEST, SIZES = {}, {}


def preview(name, im):
    """a few kilobytes that stand in until the full picture has arrived"""
    small = im.resize((256, 128) if name == "sky" else (64, 64), Image.LANCZOS)
    write("p_" + name, {"w": small.width, "h": small.height}, small.tobytes())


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
    SIZES[name] = len(blob)
    print(f"{name:24s}{len(blob)/1e6:7.1f} MB", flush=True)


os.makedirs(os.path.join(OUT, "data"), exist_ok=True)
world = server.world()
for name in world["textures"]:
    im = Image.open(os.path.join(ROOT, "assets", "tex", name + ".jpg")).convert("RGBA").resize((2048, 1024) if name == "sky" else (768, 768), Image.LANCZOS)
    write(name, {"w": im.width, "h": im.height}, im.tobytes()); preview(name, im)
head, codes = None, None
blob = open(os.path.join(ROOT, "data", "island_tree_02.zx"), "rb").read(); n = struct.unpack("<I", blob[:4])[0]; head = json.loads(blob[4:4 + n])
pixels = np.round(np.exp(np.frombuffer(zlib.decompress(blob[4 + n:]), "<u2") * server.K) - 1).astype(np.uint8)
tree = Image.frombuffer("RGBA", (head["w"], head["h"]), pixels.tobytes()).resize((head["w"] // 2, head["h"] // 2), Image.LANCZOS)
write("island_tree_02", {"w": tree.width, "h": tree.height}, tree.tobytes()); preview("island_tree_02", tree)
def unused(path):
    """light is baked from the colour picture alone, so the bump and roughness pictures are never drawn: send a dot instead"""
    if not any(k in os.path.basename(path) for k in ("_nor", "_arm", "_rough")): return None
    out = io.BytesIO(); Image.new("RGB", (1, 1), (128, 128, 255)).save(out, "JPEG"); return out.getvalue()


def thin(files, budget=150_000):
    """a lighter mesh: points that fall in the same small cell (and face the same way) become one"""
    g, raw = json.loads(files["model.gltf"]), files["model.bin"]
    assert not g.get("skins") and not g.get("animations")
    def read(i):
        a = g["accessors"][i]; v = g["bufferViews"][a["bufferView"]]; n = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]
        kind = {5126: "<f4", 5125: "<u4", 5123: "<u2"}[a["componentType"]]
        assert v.get("byteStride", 0) in (0, n * np.dtype(kind).itemsize)
        return np.frombuffer(raw, kind, a["count"] * n, v.get("byteOffset", 0) + a.get("byteOffset", 0)).reshape(-1, n)
    prims = [p for m in g["meshes"] for p in m["primitives"]]
    data = [(read(p["attributes"]["POSITION"]), read(p["attributes"]["NORMAL"]), read(p["indices"]).ravel()) for p in prims]
    size = np.ptp(np.concatenate([d[0] for d in data]), axis=0).max()
    for cell in size * np.array([1/900, 1/700, 1/550, 1/430, 1/340, 1/270, 1/210, 1/170]):
        out = []
        for pos, nor, idx in data:
            face = np.abs(nor).argmax(1); face = face * 2 + (nor[np.arange(len(nor)), face] > 0)
            _, to = np.unique(np.column_stack([np.floor(pos / cell).astype(np.int64), face]), axis=0, return_inverse=True)
            to = to.ravel(); count = np.bincount(to)[:, None]
            mean = lambda a: np.column_stack([np.bincount(to, a[:, k]) for k in range(3)]) / count
            p, n = mean(pos).astype("<f4"), mean(nor); n = (n / np.maximum(np.linalg.norm(n, axis=1), 1e-9)[:, None]).astype("<f4")
            t = to[idx].reshape(-1, 3); t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
            out.append((p, n, t.astype("<u4")))
        total = sum(len(t) for _, _, t in out)
        if total <= budget: break
    blob, views, accessors = bytearray(), [], []
    def put(a, kind, ctype):
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": a.nbytes}); blob.extend(a.tobytes())
        acc = {"bufferView": len(views) - 1, "componentType": ctype, "count": len(a) if kind == "VEC3" else a.size, "type": kind}
        if kind == "VEC3": acc["min"], acc["max"] = a.min(0).tolist(), a.max(0).tolist()
        accessors.append(acc); return len(accessors) - 1
    for prim, (p, n, t) in zip(prims, out):
        prim["attributes"] = {"POSITION": put(p, "VEC3", 5126), "NORMAL": put(n, "VEC3", 5126)}; prim["indices"] = put(t, "SCALAR", 5125)
    g["bufferViews"], g["accessors"], g["buffers"][0]["byteLength"] = views, accessors, len(blob)
    print(f"  thinned to {total} triangles")
    return {**files, "model.gltf": json.dumps(g, separators=(",", ":")).encode(), "model.bin": bytes(blob)}


for asset in world["assets"]:
    if asset == "island_tree_02": continue
    folder, files, data = os.path.join(ROOT, "assets", "models", asset), {}, b""
    found = {os.path.relpath(path, folder).replace(os.sep, "/"): unused(path) or open(path, "rb").read() for path in sorted(glob.glob(os.path.join(folder, "**", "*.*"), recursive=True))}
    if asset == "robot": found = thin(found)
    for name, part in found.items():
        files[name] = [len(data), len(part)]; data += part
    write("m_" + asset, {"files": files}, data)

world["tree"] = json.load(open(os.path.join(ROOT, "data", "island_tree_02.json")))
world["sizes"] = SIZES
json.dump(world, open(os.path.join(OUT, "world.json"), "w"))
json.dump(MANIFEST, open(os.path.join(OUT, "manifest.json"), "w"), indent=1)
for f in ("index.html", "cloud.js", "airbag.js", "inspect.js", "forgetools.js", "forgeproject.js", "machine.js", "rigs.json", "ui.css", "library.js", "config.js", "sw.js", "offline.js", "app.webmanifest", "icon-192.png", "icon-512.png", "convert_vehicles.py", os.path.join("assets", "SOURCES.txt")): shutil.copy(os.path.join(ROOT, f), OUT)
shutil.copytree(os.path.join(ROOT, "forge"), os.path.join(OUT, "forge"), dirs_exist_ok=True)
shutil.copy(os.path.join(ROOT, "assets", "models", "male", "LICENSE.md"), os.path.join(OUT, "LICENSE-characters-MIT.md"))
if os.path.exists(os.path.join(OUT, "LICENSE-jet-GPL.txt")): os.remove(os.path.join(OUT, "LICENSE-jet-GPL.txt"))
shutil.copy(os.path.join(ROOT, "assets", "src", "robot", "unitree_g1", "LICENSE"), os.path.join(OUT, "LICENSE-robot-BSD.txt"))
for f in glob.glob(os.path.join(OUT, "data", "*.zx")):
    if os.path.splitext(os.path.basename(f))[0] not in MANIFEST: os.remove(f)
size = sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(OUT) for f in fs)
print(f"public/ is {size/1e6:.1f} MB")

# the model catalog: one entry per converted CAD model in public/models (fetched only when a player asks for it)
import hashlib, json
NAMES = {"boxer": "flat-4 boxer engine", "radial": "9-cylinder radial engine", "f1": "Formula 1 V6 turbo hybrid", "2jz": "Toyota 2JZ-GTE", "w16": "Bugatti W16",
         "v8": "V8 biturbo", "wankel": "twin-rotor Wankel", "gearbox": "6-speed manual gearbox", "turbofan": "turbofan cutaway",
         "packline": "carton sealing machine", "iphone": "iPhone 17", "pixel": "Google Pixel 10", "proto": "handheld computer prototype",
         "vtol": "VTOL quadplane UAV", "cnc": "CNC router", "bikerack": "modern bicycle shelter", "pavilion": "bike parking pavilion", "bearings": "miniature ball bearings", "pc": "desktop PC", "lamp": "LED lamp"}
MODELS, catalog = os.path.join(OUT, "models"), []
for mid, name in NAMES.items():
    info, data = os.path.join(MODELS, mid + ".json"), os.path.join(MODELS, mid + ".zx")
    if os.path.exists(info) and os.path.exists(data):
        with open(info) as f, open(data, "rb") as d:
            catalog.append({**json.load(f), "id": mid, "name": name, "hash": hashlib.sha1(d.read()).hexdigest()[:10]})
with open(os.path.join(MODELS, "catalog.json"), "w") as f:
    json.dump(catalog, f)
print(len(catalog), "models in the catalog")
