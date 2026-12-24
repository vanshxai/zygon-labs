"""STEP files (CAD) -> public/models/<id>.zx in exponent form, one mesh per part.
python convert_cad.py <id> <step file or folder> [<id> <path> ...]"""
import glob, json, math, os, struct, sys, zlib
import numpy as np
from OCP.Bnd import Bnd_Box
from OCP.BRep import BRep_Tool
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepGProp import BRepGProp
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.BRepTools import BRepTools
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_RetDone
from OCP.Quantity import Quantity_Color, Quantity_TOC_sRGB
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label
from OCP.collections import Sequence_TDF_Label as TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE, TopAbs_SOLID, TopAbs_REVERSED
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFDoc import XCAFDoc_DocumentTool, XCAFDoc_ColorType

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, "public", "models")
K = math.log(256) / 65535
ENC = np.round(np.log(np.arange(256) + 1) / K).astype("<u2")
BUDGET = 220_000                                                    # triangles per model, for small devices


def parts_of(path):
    """[(name, shape in place, rgb or None)] from the assembly tree"""
    doc = TDocStd_Document(TCollection_ExtendedString("XmlXCAF"))
    reader = STEPCAFControl_Reader(); reader.SetNameMode(True); reader.SetColorMode(True)
    assert reader.ReadFile(path) == IFSelect_RetDone, "cannot read " + path
    reader.Transfer(doc)
    shapes, colors = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main()), XCAFDoc_DocumentTool.ColorTool_s(doc.Main())
    found = []

    def name_of(label):
        attr = TDataStd_Name()
        return attr.Get().ToExtString() if label.FindAttribute(TDataStd_Name.GetID_s(), attr) else ""

    def color_of(label, shape):
        c = Quantity_Color()
        for kind in (XCAFDoc_ColorType.XCAFDoc_ColorSurf, XCAFDoc_ColorType.XCAFDoc_ColorGen):
            if colors.GetColor_s(label, kind, c) or colors.GetColor(shape, kind, c): return list(c.Values(Quantity_TOC_sRGB))
        for f in each(shape, TopAbs_FACE):
            for kind in (XCAFDoc_ColorType.XCAFDoc_ColorSurf, XCAFDoc_ColorType.XCAFDoc_ColorGen):
                if colors.GetColor(f, kind, c): return list(c.Values(Quantity_TOC_sRGB))
        return None

    def visit(label, loc, name, color):
        target = TDF_Label()
        if shapes.IsReference_s(label):
            loc = loc.Multiplied(shapes.GetLocation_s(label)); shapes.GetReferredShape_s(label, target)
        else: target = label
        own = name_of(target); name = name if not own or own.startswith(("=>", "NAUO", "COMPOUND", "SOLID")) else own
        color = color_of(target, shapes.GetShape_s(target)) or color
        if shapes.IsAssembly_s(target):
            seq = TDF_LabelSequence(); shapes.GetComponents_s(target, seq)
            for i in range(1, seq.Length() + 1): visit(seq.Value(i), loc, name_of(seq.Value(i)) or name, color)
            return
        shape = shapes.GetShape_s(target)
        solids = list(each(shape, TopAbs_SOLID)) or [shape]
        for n, s in enumerate(solids):
            found.append((name if len(solids) == 1 else f"{name} {n + 1}", s.Moved(loc), color_of(target, s) or color))

    free = TDF_LabelSequence(); shapes.GetFreeShapes(free)
    for i in range(1, free.Length() + 1): visit(free.Value(i), TopLoc_Location(), "part", None)
    return found


def each(shape, kind):
    it = TopExp_Explorer(shape, kind)
    while it.More():
        yield TopoDS.Solid(it.Current()) if kind == TopAbs_SOLID else TopoDS.Face(it.Current())
        it.Next()


def triangles(shape):
    verts, tris, base = [], [], 0
    for face in each(shape, TopAbs_FACE):
        loc = TopLoc_Location(); mesh = BRep_Tool.Triangulation_s(face, loc)
        if mesh is None: continue
        t = loc.Transformation()
        for i in range(1, mesh.NbNodes() + 1): p = mesh.Node(i).Transformed(t); verts.append((p.X(), p.Y(), p.Z()))
        flip = face.Orientation() == TopAbs_REVERSED
        for i in range(1, mesh.NbTriangles() + 1):
            a, b, c = mesh.Triangle(i).Get()
            tris.append((base + a - 1, base + (c if flip else b) - 1, base + (b if flip else c) - 1))
        base += mesh.NbNodes()
    return np.array(verts, np.float32), np.array(tris, np.uint32)


def convert(ident, path):
    files = sorted(glob.glob(os.path.join(path, "*.st*p"))) if os.path.isdir(path) else [path]
    found = []
    for n, f in enumerate(files):
        got = parts_of(f)
        if len(files) > 1:                                          # a set of small files: lay them out in a row of six
            label = os.path.splitext(os.path.basename(f))[0]
            from OCP.gp import gp_Trsf, gp_Vec
            move = gp_Trsf(); move.SetTranslation(gp_Vec((n % 6) * 22, 0, (n // 6) * 22))
            got = [(f"{label} · {name}", s.Moved(TopLoc_Location(move)), c) for name, s, c in got]
        found += got
    box = Bnd_Box()
    for _, s, _ in found: BRepBndLib.Add_s(s, box)
    (x0, y0, z0), (x1, y1, z1) = [(p.X(), p.Y(), p.Z()) for p in (box.CornerMin(), box.CornerMax())]
    diag = math.dist((x0, y0, z0), (x1, y1, z1))
    for tol, angle in ((.0012, .5), (.003, .8), (.008, 1.1), (.02, 1.5)):   # coarser until it fits the budget
        for _, s, _ in found: BRepTools.Clean_s(s); BRepMesh_IncrementalMesh(s, diag * tol, False, angle, True)
        meshes = [triangles(s) for _, s, _ in found]
        total = sum(len(t) for _, t in meshes)
        if total <= BUDGET: break
    binary, gl = bytearray(), {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": []}], "nodes": [], "meshes": [], "accessors": [], "bufferViews": [], "materials": []}
    mats = {}

    def accessor(a, kind, ctype):
        while len(binary) % 4: binary.append(0)
        gl["bufferViews"].append({"buffer": 0, "byteOffset": len(binary), "byteLength": a.nbytes}); binary.extend(a.tobytes())
        acc = {"bufferView": len(gl["bufferViews"]) - 1, "componentType": ctype, "count": len(a), "type": kind}
        if kind == "VEC3": acc["min"], acc["max"] = a.min(0).tolist(), a.max(0).tolist()
        gl["accessors"].append(acc); return len(gl["accessors"]) - 1

    for (name, shape, color), (v, t) in zip(found, meshes):
        if not len(t): continue
        rgb = tuple(round(c, 2) for c in (color or (.62, .64, .68)))
        if rgb not in mats:
            mats[rgb] = len(gl["materials"]); gl["materials"].append({"pbrMetallicRoughness": {"baseColorFactor": [c ** 2.2 for c in rgb] + [1]}, "doubleSided": True})
        props = GProp_GProps(); BRepGProp.VolumeProperties_s(shape, props)
        v = (v.view(np.uint32) & np.uint32(0xFFFFFC00)).view(np.float32)      # drop invisible precision, packs smaller
        idx = t.ravel().astype(np.uint16) if len(v) < 65535 else t.ravel()
        gl["meshes"].append({"primitives": [{"attributes": {"POSITION": accessor(v, "VEC3", 5126)}, "indices": accessor(idx, "SCALAR", 5123 if idx.dtype == np.uint16 else 5125), "material": mats[rgb]}]})
        gl["scenes"][0]["nodes"].append(len(gl["nodes"]))
        gl["nodes"].append({"mesh": len(gl["meshes"]) - 1, "extras": {"part": name[:60], "cm3": round(abs(props.Mass()) / 1000, 3)}})
    while len(binary) % 4: binary.append(0)
    gl["buffers"] = [{"byteLength": len(binary)}]
    text = json.dumps(gl, separators=(",", ":")).encode(); text += b" " * (-len(text) % 4)
    glb = struct.pack("<III", 0x46546C67, 2, 28 + len(text) + len(binary)) + struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(binary), 0x004E4942) + bytes(binary)

    codes = ENC[np.frombuffer(glb, np.uint8)].view(np.uint8)        # exponent form, low and high bytes apart (as cloud.js reads)
    head = json.dumps({"files": {"model.glb": [0, len(glb)]}, "p": 1}).encode()
    blob = struct.pack("<I", len(head)) + head + zlib.compress(codes[0::2].tobytes() + codes[1::2].tobytes(), 6)
    os.makedirs(OUT, exist_ok=True); open(os.path.join(OUT, ident + ".zx"), "wb").write(blob)
    info = {"parts": len(gl["nodes"]), "triangles": total, "mm": [round(x1 - x0), round(y1 - y0), round(z1 - z0)], "bytes": len(blob)}
    json.dump(info, open(os.path.join(OUT, ident + ".json"), "w"))
    print(ident, info, flush=True)


if __name__ == "__main__":
    for ident, path in zip(sys.argv[1::2], sys.argv[2::2]):
        try: convert(ident, path)
        except Exception as e: print(ident, "FAILED", type(e).__name__, e, flush=True)
