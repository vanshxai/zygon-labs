"""ZYGON backend: turns pixels into exponent codes, joins the world by angles, serves both.  python server.py
Store   v (0..255)  ->  code = round(ln(v+1) / ln(256) * 65535)        back:  v = round(e^(code*ln256/65535) - 1)
Link    b seen from a  ->  angle = bearing in degrees, r = ln(distance+1), side = angle // 60"""
import glob, hashlib, io, json, math, os, re, struct, time, zlib
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA, PROOF = os.path.join(ROOT, "data"), os.path.join(ROOT, "proof")
K = math.log(256) / 65535
ENC = np.round(np.log(np.arange(256) + 1) / K).astype("<u2")


def store(name, rgba, w, h):
    """write data/<name>.zx and prove it reads back byte for byte"""
    t = time.perf_counter()
    src = np.frombuffer(rgba, np.uint8)
    head = json.dumps({"w": w, "h": h}).encode()
    body = zlib.compress(ENC[src].tobytes(), 3)
    blob = struct.pack("<I", len(head)) + head + body
    open(os.path.join(DATA, name + ".zx"), "wb").write(blob)
    encode_ms = (time.perf_counter() - t) * 1000
    codes = np.frombuffer(zlib.decompress(body), "<u2")
    back = np.round(np.exp(codes * K) - 1).astype(np.uint8)
    png = io.BytesIO(); Image.frombuffer("RGBA", (w, h), rgba).save(png, "PNG", compress_level=3)
    note({name: {"width": w, "height": h, "raw_bytes": src.size, "png_bytes": png.tell(), "exponent_file_bytes": len(blob),
                 "sha256_original": hashlib.sha256(rgba).hexdigest(), "sha256_restored": hashlib.sha256(back.tobytes()).hexdigest(),
                 "exact": bool(np.array_equal(src, back)), "encode_ms": round(encode_ms)}}, "store.json")


def pack(name, head, data):
    """any bytes -> data/<name>.zx, checked by reading them back"""
    codes = ENC[np.frombuffer(data, np.uint8)]
    head = json.dumps(head).encode()
    open(os.path.join(DATA, name + ".zx"), "wb").write(struct.pack("<I", len(head)) + head + zlib.compress(codes.tobytes(), 3))
    return np.round(np.exp(unpack(name)[1] * K) - 1).astype(np.uint8).tobytes() == data


def unpack(name):
    blob = open(os.path.join(DATA, name + ".zx"), "rb").read()
    n = struct.unpack("<I", blob[:4])[0]
    return json.loads(blob[4:4 + n]), np.frombuffer(zlib.decompress(blob[4 + n:]), "<u2")


def pack_model(asset):
    folder, files, data = os.path.join(ROOT, "assets", "models", asset), {}, b""
    for path in sorted(glob.glob(os.path.join(folder, "**", "*.*"), recursive=True)):
        part = open(path, "rb").read()
        files[os.path.relpath(path, folder).replace(os.sep, "/")] = [len(data), len(part)]
        data += part
    t = time.perf_counter()
    exact = pack("m_" + asset, {"files": files}, data)
    note({"m_" + asset: {"raw_bytes": len(data), "exponent_file_bytes": os.path.getsize(os.path.join(DATA, "m_" + asset + ".zx")), "exact": exact, "encode_ms": round((time.perf_counter() - t) * 1000)}}, "store.json")


def note(entry, file):
    path = os.path.join(PROOF, file)
    old = json.load(open(path)) if os.path.exists(path) else {}
    old.update(entry)
    json.dump(old, open(path, "w"), indent=1)


def link(a, b):
    dx, dz = b[0] - a[0], b[1] - a[1]
    ang = math.degrees(math.atan2(dx, -dz)) % 360                      # 0 = north, 90 = east
    return {"angle": round(ang, 4), "r": round(math.log(math.hypot(dx, dz) + 1), 6), "side": int(ang // 60)}


# ------------------------------------------------------------------ the world: places, and things hung on them
# name: x, z, width, depth, height, door side, wall, floor, guild
PLACES = {
    'Iron Lab': (-22, -14, 15, 13, 5, 's', 'white_plaster_02', 'concrete_floor_02', 0),
    'Forge Lab': (0, -20, 11, 8, 4, 's', 'red_brick', 'concrete_floor_02', 0),
    'Bio Lab': (22, -14, 12, 10, 4, 's', 'white_plaster_02', 'concrete_floor_02', 0),
    'Wood Lab': (-24, 12, 10, 10, 4, 'e', 'weathered_brown_planks', 'concrete_floor_02', 0),
    'Signal Lab': (24, 12, 10, 10, 4, 'w', 'white_plaster_02', 'concrete_floor_02', 0),
    'Store Garage': (0, 0, 20, 13, 6, 's', 'white_plaster_02', 'concrete_floor_02', 0),
    'Main Gate': (0, 45, 0, 0, 0, '', '', '', 0),
    'Salt Gate': (0, 80, 0, 0, 0, '', '', '', 1),
    'Salt Home 1': (-15, 90, 8, 8, 3.5, 'e', 'red_brick', 'weathered_brown_planks', 1),
    'Salt Home 2': (-15, 104, 8, 8, 3.5, 'e', 'white_plaster_02', 'weathered_brown_planks', 1),
    'Salt Home 3': (0, 108, 9, 8, 3.5, 'n', 'weathered_brown_planks', 'weathered_brown_planks', 1),
    'Salt Home 4': (15, 104, 8, 8, 3.5, 'w', 'white_plaster_02', 'weathered_brown_planks', 1),
    'Salt Home 5': (15, 90, 8, 8, 3.5, 'w', 'red_brick', 'weathered_brown_planks', 1),
}
# asset: height in metres (None = the file is already in metres), then (x, z, turn in degrees)
THINGS = {
    'covered_car': (1.5, [(-6.9, -1.1, 20), (0.0, -1.1, 0), (6.9, -1.1, -15), (8, 98, 80)]),
    'metal_tool_chest': (1.1, [(-10.3, -5.5, 0), (10.3, -5.5, 0), (-28.7, -17.6, 90), (-14.9, -19.8, 0), (-3.4, -22.0, 0)]),
    'Shelf_01': (2.0, [(-4.6, -6.1, 0), (0.0, -6.1, 0), (4.6, -6.1, 0), (-25.3, -20.4, 0), (-20.7, -20.4, 0), (25.3, -17.6, 0), (27.6, 8.8, -90)]),
    'WoodenTable_02': (0.9, [(-25.3, -9.9, 0), (-18.4, -9.9, 0), (19.5, -15.4, 0), (-26.4, 9.9, 90), (-26.4, 14.3, 90), (25.3, 14.3, 0), (2.3, -20.9, 0)]),
    'GothicCabinet_01': (2.0, [(-27.6, -13.2, 90), (17.2, -18.7, 0), (-13, 90, 90), (13, 106, -90)]),
    'Barrel_01': (1.0, [(9.8, 3.9, 0), (8.5, 4.4, 40), (-3.4, -17.6, 0), (-13.8, 25.3, 0), (5, 81, 0), (-19, 87, 0)]),
    'wooden_crate_01': (0.8, [(-9.8, 4.4, 15), (-8.5, 3.5, 60), (3.4, -22.0, 0), (-21.8, 15.4, 30), (18, 87, 0)]),
    'wooden_picnic_table': (0.8, [(-11.5, 16.5, 30), (12.6, 17.6, -20), (-4, 96, 0), (5, 94, 45)]),
    'street_lamp_01': (3.6, [(-5.8, 24.2, 0), (5.8, 24.2, 180), (-14.9, 2.2, 90), (14.9, 2.2, -90), (-5.8, 44.0, 90), (5.8, 44.0, -90), (-6, 84, 0), (6, 84, 180), (-30, 38, 0), (30, 38, 180), (-52, -48, 90), (52, -48, 270), (34, -6, 0), (56, -6, 0)]),
    'boulder_01': (1.6, [(-41.4, 5.5, 0), (43.7, -13.2, 70), (-16.1, 39.6, 140), (19.5, 51.7, 220), (-34, 86, 30), (33, 109, 300)]),
    'fern_02': (0.7, [(-32.2, 24.2, 44), (-31.0, 22.0, 81), (32.2, 23.1, 316), (31.0, -24.2, 279), (-32.2, -24.2, 44), (-9.2, 36.3, 64), (10.3, 34.1, 333), (-11.5, 51.7, 350), (12.6, 55.0, 47), (29.9, 19.8, 242), (-21, 114, 303), (21, 114, 57), (9.2, 39.6, 296), (-8.0, 48.4, 101)]),
    'island_tree_02': (8.0, [(-64, -46, 10), (-32, -56, 344), (3, -62, 66), (38, -53, 158), (67, -40, 40), (-70, -6, 184), (70, 3, 174), (-64, 34, 62), (66, 40, 39), (-35, 59, 312), (38, 56, 228), (-58, 71, 298), (38, 76, 266), (-32, 98, 178), (34, 96, 74), (-24, 124, 268), (2, 128, 210), (27, 122, 89), (-21, 48, 62), (24, 64, 116)]),
    'jet': (None, [(46, -30, 90)]),
    'robot': (None, [(-17, -10, 0)]),
    'male': (1.78, [(-3, 21, 0)]),
    'female': (1.68, [(3, 21, 0)]),
}


def world():
    names = list(PLACES)
    places = []
    for i, n in enumerate(names):
        x, z, w, d, h, door, wall, floor, guild = PLACES[n]
        near = sorted((m for m in names if m != n), key=lambda m: math.dist((x, z), PLACES[m][:2]))
        sides = {}
        for m in near: sides.setdefault(link((x, z), PLACES[m][:2])["side"], {"to": m, **link((x, z), PLACES[m][:2])})     # six sides, nearest wins
        places.append({"name": n, "id": i, "x_ln": math.log(i + 1), "at": link((0, 0), (x, z)), "size": [w, d, h], "door": door,
                       "wall": wall, "floor": floor, "guild": guild, "links": [sides[s] for s in sorted(sides)]})
    things = []
    for asset, (height, spots) in THINGS.items():
        for x, z, turn in spots:
            host = min(names, key=lambda m: math.dist((x, z), PLACES[m][:2]))
            things.append({"asset": asset, "h": height, "turn": turn, "on": host, **link(PLACES[host][:2], (x, z))})
    return {"places": places, "things": things, "textures": sorted({p[k] for p in places for k in ("wall", "floor") if p[k]} | {"aerial_grass_rock", "asphalt_02", "metal_plate", "sky"}), "assets": list(THINGS)}


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".gltf": "model/gltf+json"}

    def log_message(self, *a): pass

    def do_GET(self):
        if self.path.split("?")[0] == "/world.json":
            body = json.dumps(world()).encode()
            self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(body))); self.end_headers(); return self.wfile.write(body)
        super().do_GET()

    def do_POST(self):                                                    # only capture.html uses this
        u = urlparse(self.path); q = parse_qs(u.query)
        body = self.rfile.read(int(self.headers["Content-Length"]))
        m = re.fullmatch(r"/store/([A-Za-z0-9_]+)", u.path)
        if not m: return self.send_error(404)
        w, h = int(q["w"][0]), int(q["h"][0])
        if len(body) != w * h * 4: return self.send_error(400)
        store(m[1], body, w, h)
        json.dump({"radius": float(q["radius"][0]), "height": float(q["height"][0]), "mid": float(q["mid"][0])}, open(os.path.join(DATA, m[1] + ".json"), "w"))
        self.send_response(200); self.send_header("Content-Length", "0"); self.end_headers()


if __name__ == "__main__":
    os.makedirs(DATA, exist_ok=True); os.makedirs(PROOF, exist_ok=True)
    for path in glob.glob(os.path.join(ROOT, "assets", "tex", "*.jpg")):                   # surfaces and sky -> exponent form
        name = os.path.splitext(os.path.basename(path))[0]
        if not os.path.exists(os.path.join(DATA, name + ".zx")):
            im = Image.open(path).convert("RGBA").resize((8192, 4096) if name == "sky" else (2048, 2048), Image.LANCZOS)
            store(name, im.tobytes(), *im.size)
            print("stored", name, flush=True)
    for asset in THINGS:                                                                  # models -> exponent form
        if asset not in ("island_tree_02", "jet", "robot") and not os.path.exists(os.path.join(DATA, "m_" + asset + ".zx")): pack_model(asset); print("packed", asset, flush=True)
    print("http://127.0.0.1:8765", flush=True)
    ThreadingHTTPServer(("127.0.0.1", 8765), partial(Handler, directory=ROOT)).serve_forever()
