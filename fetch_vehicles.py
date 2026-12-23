"""Private jet (FlightGear Citation X, GPL) and humanoid (Unitree G1, BSD-3).  python fetch_vehicles.py"""
import json, os, urllib.parse, urllib.request
ROOT = os.path.dirname(os.path.abspath(__file__))


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "asset-fetch/1.0"}), timeout=300).read()


def grab(repo, branch, want, out):
    tree = json.loads(get(f"https://api.github.com/repos/{repo}/git/trees/{branch}?recursive=1"))["tree"]
    for e in tree:
        if e["type"] != "blob" or not want(e["path"]): continue
        path = os.path.join(ROOT, "assets", "src", out, *e["path"].split("/"))
        if os.path.exists(path): continue
        os.makedirs(os.path.dirname(path), exist_ok=True)
        data = get(f"https://raw.githubusercontent.com/{repo}/{branch}/" + urllib.parse.quote(e["path"]))
        open(path, "wb").write(data)
        with open(os.path.join(ROOT, "assets", "SOURCES.txt"), "a") as f: f.write(f"{len(data)} bytes  {repo}/{e['path']}\n")


grab("FGMEMBERS/CitationX", "master", lambda p: p == "COPYING" or (p.startswith("Models/") and p.endswith((".ac", ".xml", ".png", ".rgb", ".jpg")) and p.count("/") <= 2), "jet")
grab("google-deepmind/mujoco_menagerie", "main", lambda p: p in ("unitree_g1/g1_with_hands.xml", "unitree_g1/LICENSE") or p.startswith("unitree_g1/assets/"), "robot")
print("done")
