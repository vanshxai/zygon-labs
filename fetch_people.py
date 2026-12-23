"""Two Microsoft Rocketbox avatars (MIT) with idle, walk and run clips -> assets/models/{male,female}/"""
import io, os, urllib.request
from PIL import Image
ROOT = os.path.dirname(os.path.abspath(__file__))
BASE = "https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/master/"
def get(path): return urllib.request.urlopen(urllib.request.Request(BASE + path, headers={"User-Agent": "asset-fetch"})).read()
for name, avatar, tag, p, idle in (("male", "Male_Adult_01", "m002", "m", "01"), ("female", "Female_Adult_01", "f001", "f", "02")):
    out = os.path.join(ROOT, "assets", "models", name); os.makedirs(out, exist_ok=True)
    folder = f"Assets/Avatars/Adults/{avatar}/"
    clips = {"idle": f"all_animations_max_motextr_static/{p}_idle_neutral_{idle}", "walk": f"all_animations_max_motextr_xy/{p}_walk_neutral", "run": f"all_animations_max_motextr_xy/{p}_run_neutral"}
    for file, path in [("model", folder + f"Export/{avatar}.fbx"), *((k, f"Assets/Animations/{v}.max.fbx") for k, v in clips.items())]:
        open(os.path.join(out, file + ".fbx"), "wb").write(get(path))
    for part, size, ext in (("body", 1024, "jpg"), ("head", 1024, "jpg"), ("opacity", 512, "png")):
        im = Image.open(io.BytesIO(get(folder + f"Textures/{tag}_{part}_color.tga"))).resize((size, size), Image.LANCZOS)
        im.convert("RGB" if ext == "jpg" else "RGBA").save(os.path.join(out, f"{part}.{ext}"), quality=88)
    print(name, sum(os.path.getsize(os.path.join(out, f)) for f in os.listdir(out)) // 1000, "KB", flush=True)
open(os.path.join(ROOT, "assets", "models", "male", "LICENSE.md"), "wb").write(get("LICENSE.md"))
