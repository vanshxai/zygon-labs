"""Which parts of each CAD model move, and about which axis -> rigs.json (read by machine.js).
Everything is measured from the geometry in public/models/*.zx, in the file's own millimetres.  python make_rigs.py"""
import json, math, os, struct, zlib
import numpy as np

ROOT = os.path.dirname(os.path.abspath(__file__))
K = math.log(256) / 65535


def load(mid):
    """[(centre, size, triangles)] of every part, in the order the game loads them"""
    b = open(os.path.join(ROOT, "public", "models", mid + ".zx"), "rb").read(); n = struct.unpack("<I", b[:4])[0]; head = json.loads(b[4:4 + n])
    raw = np.frombuffer(zlib.decompress(b[4 + n:]), np.uint8); half = len(raw) // 2
    codes = raw[:half].astype(np.uint16) | raw[half:].astype(np.uint16) << 8 if head.get("p") else raw.view("<u2")
    data = (np.round(np.exp(codes * K)) - 1).astype(np.uint8).tobytes()
    at, ln = head["files"][next(f for f in head["files"] if f.endswith((".glb", ".gltf")))]; data = data[at:at + ln]
    jl = struct.unpack("<I", data[12:16])[0]; g = json.loads(data[20:20 + jl]); blob = data[28 + jl:]

    def acc(i):
        a = g["accessors"][i]; v = g["bufferViews"][a["bufferView"]]; k = {"SCALAR": 1, "VEC3": 3}[a["type"]]
        kind = {5126: "<f4", 5125: "<u4", 5123: "<u2", 5121: "u1"}[a["componentType"]]; off = v.get("byteOffset", 0) + a.get("byteOffset", 0)
        size = np.dtype(kind).itemsize * k; step = v.get("byteStride") or size
        if step != size: return np.stack([np.frombuffer(blob, kind, k, off + i * step) for i in range(a["count"])])
        return np.frombuffer(blob, kind, a["count"] * k, off).reshape(-1, k)
    out = []

    def walk(i, M):
        node = g["nodes"][i]; m = np.eye(4)
        if "matrix" in node: m = np.array(node["matrix"]).reshape(4, 4).T
        else:
            x, y, z, w = node.get("rotation", [0, 0, 0, 1])
            R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
            m[:3, :3] = R * np.array(node.get("scale", [1, 1, 1])); m[:3, 3] = node.get("translation", [0, 0, 0])
        M = M @ m
        if "mesh" in node:
            for p in g["meshes"][node["mesh"]]["primitives"]:
                P = acc(p["attributes"]["POSITION"]).astype(float) @ M[:3, :3].T + M[:3, 3]
                out.append(((P.max(0) + P.min(0)) / 2, P.max(0) - P.min(0), len(acc(p["indices"])) // 3))
        for c in node.get("children", []): walk(c, M)
    for r in g["scenes"][g.get("scene", 0)]["nodes"]: walk(r, np.eye(4))
    return out


Z = [0, 0, 1]
xy = lambda P, i: [round(float(P[i][0][0]), 2), round(float(P[i][0][1]), 2)]
spin = lambda p, c=(0, 0, 0), k=1, a=Z: {"t": "spin", "p": list(p), "c": [round(float(v), 2) for v in c], "a": a, "k": k}
near = lambda P, c, r: [i for i, (m, d, _) in enumerate(P) if math.hypot(m[0] - c[0], m[1] - c[1]) < r]


def pulleys(P, rows, taken=()):
    """rows: (x, y, biggest diameter, z from, z to, speed ratio). Every disc and bolt on that face turns about that axis"""
    out, used = [], set(taken)
    for x, y, d, z0, z1, k in rows:
        p = [i for i, (m, s, _) in enumerate(P) if i not in used and math.hypot(m[0] - x, m[1] - y) <= d * .51 and z0 - 3 <= m[2] <= z1 + 3 and max(s[0], s[1]) <= d * 1.03]
        used |= set(p); out.append(spin(p, (x, y, 0), k))
    return out


def engine(P, cylinders, crank, extra=()):
    """cylinders: (rod parts, piston parts, crankpin part, wrist pin part). Each rod's length must come out the same."""
    cyl, motions, lengths = [], [spin(crank)], []
    for n, (rod, piston, pin, wrist) in enumerate(cylinders):
        c = {"P": xy(P, pin), "Q": xy(P, wrist)}; cyl.append(c); lengths.append(math.dist(c["P"], c["Q"]))
        motions += [{"t": "rod", "p": list(rod), "i": n}, {"t": "piston", "p": list(piston), "i": n}]
    stroke = 2 * math.hypot(*cyl[0]["P"])
    print("  stroke %.0f mm, rod %.1f..%.1f mm over %d cylinders" % (stroke, min(lengths), max(lengths), len(cyl)))
    bore = max(float(P[i][1][2]) for _, piston, _, _ in cylinders for i in piston)
    return {"kind": "engine", "bore": round(bore), "cyl": cyl, "motions": motions + list(extra)}


def vee(P, throws, start, stride, o):
    """V and W engines: each crank throw carries two rods. o = offsets inside one throw's block of parts"""
    cylinders, crank = [], []
    for n in range(throws):
        s = start + n * stride
        crank += [s + j for j in o["crank"]]
        for side in "AB":
            cylinders.append(([s + j for j in o["rod" + side]], [s + j for j in o["piston" + side]], s, s + o["wrist" + side]))
    return cylinders, crank


def radial():
    P = load("radial"); C = xy(P, 0); cyl, motions = [], []
    crank, hub = [0, 1, 2, 3], [4, 5]                                   # crankpin and shaft; the master rod's hub
    for n in range(9):
        s = 6 + 15 * n
        c = {"P": C if n == 0 else xy(P, s - 15 + 12), "Q": xy(P, s + 3), "link": n > 0}
        cyl.append(c)
        if n: hub += [s - 3, s - 2, s - 1]                              # the other eight hang on pins of the master hub
        motions += [{"t": "hub" if n == 0 else "rod", "p": [s, s + 1], "i": n}, {"t": "piston", "p": list(range(s + 2, s + 12 if n == 8 else s + 12)), "i": n}]
    print("  stroke %.0f mm, master rod %.1f, link rods %s" % (2 * math.hypot(*C), math.dist(C, cyl[0]["Q"]), sorted({round(math.dist(c["P"], c["Q"])) for c in cyl[1:]})))
    nose = [i for i in near(P, (0, 0), 3) if P[i][0][2] < -150 and max(P[i][1][:2]) <= 302 and i > 138]
    return {"kind": "engine", "pin": C, "bore": 104, "cyl": cyl, "motions": [spin(crank + nose), {"t": "hub", "p": hub, "i": 0}] + motions}


def rigs():
    out = {}
    print("radial"); out["radial"] = radial()

    print("2jz"); P = load("2jz")
    cyl, crank = [], []
    for n in range(6):
        s = 2 + 17 * n; crank += range(s, s + 8)
        cyl.append((range(s + 8, s + 11), range(s + 11, s + 17), s + 1, s + 12))
    belts = pulleys(P, [(0, 0, 92, 340, 409, 1), (-116, 92, 120, 338, 409, .766), (116, 92, 120, 338, 409, .766), (0, 184, 92, 344, 409, 1), (-216, 280, 98, 342, 399, .939), (224, 96, 144, 226, 287, .64)], range(105))
    rear = {i: P[i][0] for i in range(len(P)) if 225 < P[i][0][2] < 272 and abs(P[i][1][0] - 33) < 2}      # the rear cam pulleys' own centres
    cams = pulleys(P, [(s * 56, 304, 106, 338, 372, .5) for s in (-1, 1)] + [(c[0], c[1], 34, c[2], c[2], .5) for c in rear.values()], range(105))     # not the valve springs under them
    out["2jz"] = engine(P, cyl, crank + [0, 1, 104] + [i for i in (117, 118, 119) if i < len(P)], belts + cams)

    print("v8"); P = load("v8")
    cyl, crank = vee(P, 4, 3, 22, {"crank": [0, 1, 2, 3, 11, 12, 13, 21], "rodA": [4, 5], "pistonA": [6, 7, 8, 9, 10], "wristA": 6, "rodB": [14, 15], "pistonB": [16, 17, 18, 19, 20], "wristB": 16})
    belts = pulleys(P, [(0, 0, 100, 251, 301, 1), (-112, 108, 108, 224, 301, .93), (112, 108, 108, 224, 301, .93), (-352, 0, 156, 188, 284, .64), (352, 0, 156, 188, 284, .64), (-48, 296, 60, 229, 247, 1.67), (48, 296, 60, 229, 247, 1.67)], range(91))
    out["v8"] = engine(P, cyl, crank + [0, 1, 2, 106, 107, 108, 109], belts)

    print("f1"); P = load("f1")
    cyl, crank = vee(P, 3, 1, 28, {"crank": [0, 1, 2, 14, 15, 27], "rodA": [3, 4], "pistonA": list(range(5, 14)), "wristA": 5, "rodB": [16, 17], "pistonB": list(range(18, 27)), "wristB": 18})
    turbo = [i for i in near(P, (0, 148), 4) if max(P[i][1][:2]) <= 182 and i >= 85]
    out["f1"] = engine(P, cyl, crank + [0], [spin(turbo, (0, 148, 0), 4)])

    print("w16"); P = load("w16")
    cyl, crank = vee(P, 8, 0, 12, {"crank": [0, 1, 6, 11], "rodA": [2, 3], "pistonA": [4, 5], "wristA": 4, "rodB": [7, 8], "pistonB": [9, 10], "wristB": 9})
    face = [(0, 0, 158, 304, 336, 1), (-168, 252, 78, 314, 326, 1.4), (168, 252, 78, 314, 326, 1.4), (-252, 168, 78, 314, 326, 1.4), (252, 168, 78, 314, 326, 1.4), (-136, 116, 104, 317, 335, 1.1), (136, 116, 104, 317, 335, 1.1)]
    cams = [(s * x, y, d, z0, z1, .5) for s in (-1, 1) for x, y, d in ((56, 384, 114), (196, 368, 122)) for z0, z1 in ((274, 339), (-339, -274))]
    out["w16"] = engine(P, cyl, crank + [96, 97], pulleys(P, face + cams, range(98)))

    print("wankel"); P = load("wankel")
    rotors = [{"t": "rotor", "p": [s] + list(range(s + 2, s + 5)) + list(range(s + 6, s + 21)), "c": xy(P, s)} for s in (2, 36)]
    out["wankel"] = {"kind": "wankel", "R": 105, "e": 15, "w": 80, "motions": [spin([0, 3, 37])] + rotors + pulleys(P, [(0, 0, 72, 131, 163, 1), (-88, -56, 72, 131, 163, 1), (88, -56, 72, 131, 163, 1), (0, 0, 276, -156, -125, 1)], range(69))}

    print("boxer"); P = load("boxer")                                   # no crankshaft or pistons in this file: only what is outside
    out["boxer"] = {"kind": "engine", "shell": True, "cyl": [], "motions": pulleys(P, [(0, 0, 98, 161, 219, 1), (0, 152, 122, 151, 219, .8), (0, 0, 220, -199, -162, 1)])}

    print("gearbox"); P = load("gearbox")
    pairs, motions = [], []
    for n in range(6):
        z = -155 + 62 * n
        a = next(i for i, (m, d, t) in enumerate(P) if t > 1000 and abs(m[0] + 50) < 2 and abs(m[2] - z) < 2)
        b = next(i for i, (m, d, t) in enumerate(P) if t > 1000 and abs(m[0] - 50) < 2 and abs(m[2] - z) < 2)
        za, zb = (round(max(P[i][1][:2]) / 2.5 - 2) for i in (a, b))          # outer diameter = module (teeth + 2), module 2.5
        pairs.append([za, zb]); g = 1 + 10 * n
        motions.append({"t": "gear", "p": [g] + list(range(g + 5, g + 9)), "c": [50, 0, 0], "a": Z, "k": -za / zb, "n": n})
    print("  teeth", pairs)
    free = {i for m in motions for i in m["p"]}
    forks = [list(range(s, s + 4)) for s in (63, 70, 77)]
    shaft_in = [i for i in near(P, (-50, 0), 16)]
    shaft_out = [i for i in near(P, (50, 0), 16) if i not in free and not any(i in f for f in forks) and i not in (60, 61, 62, 67, 68, 69, 74, 75, 76)]
    motions += [spin(shaft_in, (-50, 0, 0)), {"t": "out", "p": shaft_out, "c": [50, 0, 0], "a": Z}]
    for n, (collar, fork) in enumerate(zip(((60, 61, 62), (67, 68, 69), (74, 75, 76)), forks)):
        motions += [{"t": "out", "p": list(collar), "c": [50, 0, 0], "a": Z, "shift": n}, {"t": "fork", "p": fork, "shift": n}]
    out["gearbox"] = {"kind": "gearbox", "teeth": pairs, "motions": motions}

    print("turbofan"); P = load("turbofan")
    low, high = [-385, -461, -537], [231, 174, 117, 60, 3, -54, -309]      # z of the rotor discs; the rings between them stand still
    stage = lambda zs: [i for i, (m, d, _) in enumerate(P) if i > 39 and max(d[:2]) < 215 and math.hypot(m[0], m[1]) < 140 and d[2] < 50 and any(abs(m[2] - z) <= 7 for z in zs)]
    lp = [0] + list(range(2, 26)) + stage(low) + [i for i in (413, 414) if i < len(P)]
    out["turbofan"] = {"kind": "turbofan", "d": 0.69, "motions": [{"t": "lp", "p": sorted(set(lp)), "c": [0, 0, 0], "a": Z, "k": -1}, {"t": "hp", "p": [1] + stage(high), "c": [0, 0, 0], "a": Z, "k": -1}]}

    print("vtol"); P = load("vtol")
    lift = [spin([i], P[h][0], k, [0, 1, 0]) for i, h, k in ((13, 11, 1), (14, 9, 1), (15, 12, -1), (16, 10, -1))]     # diagonals turn alike
    out["vtol"] = {"kind": "rotor", "what": "quadplane", "motions": lift + [spin([17, 18], P[18][0], 1)]}

    print("pc"); P = load("pc")
    fans = []
    for i, (m, d, _) in enumerate(P):
        a = int(np.argmin(d))
        if not (abs(d[a] - 22) < 4 and abs(sorted(d)[1] - 120) < 3 and abs(d.max() - 120) < 3): continue
        u, v = [j for j in range(3) if j != a]
        rotor = [j for j, (c, s, t) in enumerate(P) if j != i and t > 12 and s[a] < 20 and abs(c[a] - m[a]) < 13 and math.hypot(c[u] - m[u], c[v] - m[v]) < 45 and s.max() < 116]
        fans.append(spin(sorted(set(rotor + [i + 1])), m, 1, [int(j == a) for j in range(3)]))
    print("  fans", [len(f["p"]) for f in fans])
    out["pc"] = {"kind": "fan", "motions": fans}

    print("packline"); P = load("packline")
    flat = [spin([i], m, 1, Z) for i, (m, d, _) in enumerate(P) if abs(d[2] - 649) < 3 and abs(d[0] - 66) < 3]
    side = [spin([i], m, 1, [1, 0, 0]) for i, (m, d, _) in enumerate(P) if abs(d[0] - 540) < 3 and abs(d[1] - 66) < 3]
    rolls = [spin([i, i + 2], m, k, Z) for i, k in ((330, .18), (344, .27), (348, .4)) for m in [P[i][0]]]
    print("  rollers", len(flat), "+", len(side))
    out["packline"] = {"kind": "conveyor", "radius": 0.033, "motions": flat + side + rolls}

    print("bearings"); P = load("bearings")
    motions = []
    for i, (m, d, t) in enumerate(P):
        if t != 708: continue                                              # one inner ring per bearing
        balls = [j for j, (c, s, n) in enumerate(P) if n == 132 and np.linalg.norm(c - m) < d[0]]
        pitch = 2 * float(np.mean([np.linalg.norm(P[j][0] - m) for j in balls])); ball = float(P[balls[0]][1][0])
        motions += [spin([i], m, 1), spin(balls + [i + 2, i + 3], m, round((1 - ball / pitch) / 2, 4))]     # cage speed = f/2 (1 - d/D)
    print("  bearings", len(motions) // 2)
    out["bearings"] = {"kind": "bearing", "motions": motions}
    return out


if __name__ == "__main__":
    json.dump(rigs(), open(os.path.join(ROOT, "rigs.json"), "w"), separators=(",", ":"))
    print("rigs.json", os.path.getsize(os.path.join(ROOT, "rigs.json")), "bytes")
