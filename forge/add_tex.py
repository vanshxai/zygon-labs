"""Adds "tex" (LaTeX) to every formula in the game's data bank, made from its expression "e".  python forge/add_tex.py"""
import ast, json, os

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "databank.json")
GREEK = {"alpha": "alpha", "beta": "beta", "eps": "varepsilon", "eta": "eta", "theta": "theta", "mu": "mu", "nu": "nu", "rho": "rho", "sigma": "sigma", "tau": "tau", "phi": "phi", "zeta": "zeta"}
WORDS = {"code", "bits", "baud", "pitch", "lead", "prescaler", "derate", "micro", "bytes", "HHV", "SF", "pf"}
DELTA = {"dL": "L", "dT": "T", "dH": "H", "dG": "G", "dS": "S", "dPhi": r"\Phi", "dt": "t", "di": "i", "dMC": r"\mathrm{MC}"}
SPECIAL = {"PI": r"\pi", "mod": "m", "teeth": "z", "Faraday": "F", "range_deg": r"\theta_{range}", "steps_rev": r"n_{rev}", "alpha_deg": r"\alpha", "do_": "d_o"}


def sym(n):
    if n in SPECIAL: return SPECIAL[n]
    if n in DELTA: return r"\Delta " + DELTA[n]
    if n in WORDS: return r"\mathrm{" + n + "}"
    head, _, tail = n.partition("_")
    for g in sorted(GREEK, key=len, reverse=True):
        if head.startswith(g) and (len(head) == len(g) or head[len(g):].isdigit() or head[len(g):] in ("nom",)):
            base, rest = "\\" + GREEK[g], head[len(g):]; break
    else:
        base, rest = head[0], head[1:]
    sub = ",".join(x for x in (rest, tail) if x)
    return base + ("_{" + sub + "}" if sub else "")


def prec(n):
    if isinstance(n, ast.BinOp): return {ast.Add: 1, ast.Sub: 1, ast.Mult: 2, ast.Div: 4, ast.Pow: 3}[type(n.op)]
    return 0 if isinstance(n, ast.UnaryOp) else 5


def tex(n, need=0):
    if isinstance(n, ast.Constant): s = f"{n.value:g}"
    elif isinstance(n, ast.Name):                       # \vv{name}{symbol}: the game swaps in the number to show the working
        s = sym(n.id) if n.id == "PI" else r"\vv{%s}{%s}" % (n.id, sym(n.id))
    elif isinstance(n, ast.UnaryOp): s = "-" + tex(n.operand, 2)
    elif isinstance(n, ast.Call):
        a = [tex(x) for x in n.args]; f = n.func.id
        if f == "sqrt": s = r"\sqrt{%s}" % a[0]
        elif f == "exp": s = "e^{%s}" % a[0]
        elif f == "abs": s = r"\left|%s\right|" % a[0]
        else: s = {"log": r"\ln", "log10": r"\log_{10}", "atan2": r"\operatorname{atan2}", "acos": r"\arccos", "asin": r"\arcsin", "atan": r"\arctan"}.get(f, "\\" + f) + r"\left(%s\right)" % ",".join(a)
    else:
        op = type(n.op)
        if op is ast.Div: s = r"\frac{%s}{%s}" % (tex(n.left), tex(n.right))
        elif op is ast.Pow: s = "{%s}^{%s}" % (tex(n.left, 4), tex(n.right))
        elif op is ast.Mult:
            left, right = tex(n.left, 2), tex(n.right, 3)
            s = left + (r" \times " if right[0].isdigit() else r"\,") + right
        else: s = tex(n.left, 1) + (" + " if op is ast.Add else " - ") + tex(n.right, 2)
    return r"\left(%s\right)" % s if prec(n) < need else s


data = json.load(open(PATH, encoding="utf-8"))
count = 0
for group in data["formulas"].values():
    for f in group:
        f["tex"] = tex(ast.parse(f["e"], mode="eval").body); count += 1
json.dump(data, open(PATH, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(count, "formulas; e.g.", [f["tex"] for f in data["formulas"]["Vibration"][:2]])
