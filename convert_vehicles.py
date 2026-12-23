"""FlightGear AC3D jet and MuJoCo robot -> glTF (assets/models/jet, assets/models/robot).  python convert_vehicles.py"""
import json, math, os, struct, xml.etree.ElementTree as ET
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.abspath(__file__))
JET, BOT = os.path.join(ROOT, "assets", "src", "jet", "Models"), os.path.join(ROOT, "assets", "src", "robot", "unitree_g1")


class Gltf:
    def __init__(self, name):
        self.out = os.path.join(ROOT, "assets", "models", name); os.makedirs(self.out, exist_ok=True)
        self.bin = bytearray()
        self.j = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": []}], "nodes": [], "meshes": [], "accessors": [], "bufferViews": [], "materials": [], "textures": [], "images": []}
        self.mats, self.tris = {}, 0

    def accessor(self, a, kind):
        while len(self.bin) % 4: self.bin.append(0)
        self.j["bufferViews"].append({"buffer": 0, "byteOffset": len(self.bin), "byteLength": a.nbytes}); self.bin += a.tobytes()
        acc = {"bufferView": len(self.j["bufferViews"]) - 1, "componentType": 5125 if a.dtype == np.uint32 else 5126, "count": len(a), "type": kind}
        if kind == "VEC3": acc["min"], acc["max"] = a.min(0).tolist(), a.max(0).tolist()
        self.j["accessors"].append(acc); return len(self.j["accessors"]) - 1

    def material(self, rgba, image=None):
        key = (tuple(rgba), image)
        if key not in self.mats:
            m = {"pbrMetallicRoughness": {"baseColorFactor": [float(c) ** 2.2 for c in rgba[:3]] + [float(rgba[3])]}, "doubleSided": True}
            if rgba[3] < 1: m["alphaMode"] = "BLEND"
            if image:
                name = os.path.splitext(os.path.basename(image))[0] + ".png"
                if {"uri": name} not in self.j["images"]:
                    Image.open(image).convert("RGBA").save(os.path.join(self.out, name)); self.j["images"].append({"uri": name}); self.j["textures"].append({"source": len(self.j["images"]) - 1})
                m["pbrMetallicRoughness"]["baseColorTexture"] = {"index": self.j["images"].index({"uri": name})}
            self.mats[key] = len(self.j["materials"]); self.j["materials"].append(m)
        return self.mats[key]

    def primitive(self, tri, uv, material):
        """tri: (n,3,3) corner positions; corners that share a place and roughly a direction are welded"""
        n = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]); n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-20
        pos, nor = tri.reshape(-1, 3), np.repeat(n, 3, 0)
        key = np.round(np.hstack([pos * 2e4, nor * 1.6] + ([uv * 4096] if uv is not None else []))).astype(np.int64)
        _, first, index = np.unique(key, axis=0, return_index=True, return_inverse=True)
        smooth = np.zeros((len(first), 3)); np.add.at(smooth, index.ravel(), nor); smooth /= np.linalg.norm(smooth, axis=1, keepdims=True) + 1e-20
        trim = lambda a, bits: (a.astype(np.float32).view(np.uint32) & np.uint32(0xFFFFFFFF << bits & 0xFFFFFFFF)).view(np.float32)   # drop invisible precision, packs smaller
        p = {"attributes": {"POSITION": self.accessor(trim(pos[first], 10), "VEC3"), "NORMAL": self.accessor(trim(smooth, 16), "VEC3")},
             "indices": self.accessor(index.ravel().astype(np.uint32), "SCALAR"), "material": material}
        if uv is not None: p["attributes"]["TEXCOORD_0"] = self.accessor(uv[first].astype(np.float32), "VEC2")
        self.tris += len(tri); return p

    def node(self, parent=None, prims=None, **kw):
        if prims: self.j["meshes"].append({"primitives": prims}); kw["mesh"] = len(self.j["meshes"]) - 1
        self.j["nodes"].append(kw); i = len(self.j["nodes"]) - 1
        (self.j["scenes"][0]["nodes"] if parent is None else self.j["nodes"][parent].setdefault("children", [])).append(i)
        return i

    def save(self):
        self.j["buffers"] = [{"uri": "model.bin", "byteLength": len(self.bin)}]
        for k in ("textures", "images"):
            if not self.j[k]: del self.j[k]
        open(os.path.join(self.out, "model.bin"), "wb").write(self.bin); json.dump(self.j, open(os.path.join(self.out, "model.gltf"), "w"))
        print(os.path.basename(self.out), len(self.j["nodes"]), "parts", self.tris, "triangles", round(len(self.bin) / 1e6, 1), "MB")


# ------------------------------------------------------------------ jet: AC3D + FlightGear XML offsets
def read_ac(path, g, parent):
    lines = iter(open(path, encoding="latin-1").read().split("\n")); mats = []

    def obj(origin, rot, parent):
        name, tex, verts, faces, loc, mine, kids = "", None, None, [], np.zeros(3), np.eye(3), 0
        for line in lines:
            t = line.split()
            if not t: continue
            if t[0] == "name": name = line.split('"')[1]
            elif t[0] == "texture": tex = os.path.join(os.path.dirname(path), line.split('"')[1])
            elif t[0] == "loc": loc = np.array(t[1:4], float)
            elif t[0] == "rot": mine = np.array(t[1:10], float).reshape(3, 3).T
            elif t[0] == "data": next(lines)
            elif t[0] == "numvert": verts = np.array([next(lines).split()[:3] for _ in range(int(t[1]))], float)
            elif t[0] == "SURF": kind = int(t[1], 16) & 0xF
            elif t[0] == "mat": mat = int(t[1])
            elif t[0] == "refs":
                refs = [next(lines).split() for _ in range(int(t[1]))]
                if kind == 0: faces += [(mat, refs[0], refs[i], refs[i + 1]) for i in range(1, len(refs) - 1)]
            elif t[0] == "kids": kids = int(t[1]); break
        o, r = origin + rot @ loc, rot @ mine
        prims = []
        for m in sorted({f[0] for f in faces}):
            corners = [c for f in faces if f[0] == m for c in f[1:]]
            pts = verts[[int(c[0]) for c in corners]] @ r.T + o
            uv = np.array([[float(c[1]), 1 - float(c[2])] for c in corners]) if tex and os.path.exists(tex) else None
            prims.append(g.primitive(pts.reshape(-1, 3, 3), uv, g.material(mats[m], tex if uv is not None else None)))
        if name in ("Land1", "Land2", "Strb1", "Strb2", "Taxi", "navlightson"): prims = []   # light halos: only drawn by FlightGear's own effects
        here = g.node(parent, prims, name=name or "part") if prims else parent
        for _ in range(kids):
            for line in lines:
                if line.startswith("OBJECT"): break
            obj(o, r, here)

    for line in lines:
        if line.startswith("MATERIAL"):
            t = line.split('"')[2].split(); mats.append([float(v) for v in t[1:4]] + [1 - float(t[t.index("trans") + 1])])
        elif line.startswith("OBJECT"): obj(np.zeros(3), np.eye(3), parent); break


def read_model(xml, g, parent, seen=()):
    """a FlightGear model file: its own .ac plus the sub-models it places"""
    folder = os.path.dirname(xml); root = ET.parse(xml).getroot()
    own = root.findtext("path")
    if own and own.endswith(".ac"): read_ac(os.path.join(folder, own), g, parent)
    for m in root.findall("model"):
        p = (m.findtext("path") or "").replace("Aircraft/CitationX/Models/", "")
        if not p.endswith(".xml") or any(s in p.lower() for s in ("effects", "lights", "shadow", "registration", "pilot/", "instruments")): continue
        sub = next((c for c in (os.path.join(folder, p), os.path.join(JET, p)) if os.path.exists(c)), None)
        if not sub or sub in seen: continue
        o = m.find("offsets"); v = lambda k: float(o.findtext(k, "0")) if o is not None else 0.0
        a = math.radians(-v("pitch-deg"))                                      # FlightGear x aft, y right, z up -> AC x, z, -y
        node = g.node(parent, name=m.findtext("name") or os.path.basename(p), translation=[v("x-m"), v("z-m"), -v("y-m")], rotation=[0, 0, math.sin(a / 2), math.cos(a / 2)])
        read_model(sub, g, node, seen + (sub,))


def jet():
    g = Gltf("jet"); read_model(os.path.join(JET, "Citation-X.xml"), g, g.node(name="jet"), ()); g.save()


# ------------------------------------------------------------------ robot: MuJoCo body tree + STL meshes
def stl(path):
    b = open(path, "rb").read(); n = struct.unpack("<I", b[80:84])[0]
    return np.frombuffer(b, np.dtype([("n", "<f4", 3), ("v", "<f4", 9), ("a", "<u2")]), n, 84)["v"].reshape(-1, 3, 3).astype(float)


def robot():
    x = ET.parse(os.path.join(BOT, "g1_with_hands.xml")).getroot()
    files = {m.get("name") or os.path.splitext(m.get("file"))[0]: m.get("file") for m in x.find("asset").findall("mesh")}
    g = Gltf("robot"); cache = {}
    num = lambda e, k, d: [float(v) for v in e.get(k, d).split()]

    def place(e):
        w, a, b, c = num(e, "quat", "1 0 0 0"); l = math.hypot(w, a, b, c)
        return {"translation": num(e, "pos", "0 0 0"), "rotation": [a / l, b / l, c / l, w / l]}

    def body(e, parent):
        joint = e.find("joint")
        extras = {"joint": joint.get("name"), "axis": num(joint, "axis", "0 0 1"), "range": num(joint, "range", "0 0")} if joint is not None else {}
        here = g.node(parent, name=e.get("name"), extras=extras, **place(e))
        for geom in e.findall("geom"):
            if geom.get("class") != "visual" or not geom.get("mesh"): continue
            key = (geom.get("mesh"), geom.get("material"))
            if key not in cache:
                dark = geom.get("material") == "black"
                cache[key] = g.primitive(stl(os.path.join(BOT, "assets", files[geom.get("mesh")])), None, g.material([.16, .17, .19, 1] if dark else [.78, .8, .83, 1]))
            g.node(here, [cache[key]], **place(geom))
        for child in e.findall("body"): body(child, here)

    up = g.node(name="robot", rotation=[-math.sin(math.pi / 4), 0, 0, math.cos(math.pi / 4)])   # MuJoCo z-up -> y-up
    for b in x.find("worldbody").findall("body"): body(b, up)
    g.save()


jet(); robot()
