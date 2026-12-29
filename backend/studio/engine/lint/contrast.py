"""Text can be read on what is behind it: 4.5:1, or 3:1 for large text."""

import math

from ..catalog import catalog
from ..color import contrast
from ..export.svg import area, text_area
from ..model import Document
from ..ops import SetProp
from .base import Issue, layers, lint_info, name, nearest_passing, props

LARGE = {"display", "title"}
# Shapes that text can stand on. None: solid up to its edges. A number: solid within this part of its size.
SOLID = {"none": None, "rectangle": None, "rounded": None, "circle": 0.5, "sunburst": 0.36, "flower": 0.42, "blob": 0.44,
         "ellipse": 0.5, "pill": 0.5, "hexagon": 0.43, "octagon": 0.46, "diamond": 0.35}  # fmt: skip


def check(doc: Document) -> list[Issue]:
    return _ui(doc) if doc.type == "ui" else _poster(doc)


def _issue(doc, node, color, behind, need) -> Issue | None:
    ratio = min(contrast(color, b) for b in behind)
    if ratio >= need:
        return None
    token = nearest_passing(doc, color, behind, need)
    fix = [SetProp(node_id=node.id, key="color", value=token)] if token else None
    message = f"{name(node)} is hard to read: contrast is {ratio:.1f}, it should be at least {need:g}"
    return Issue(rule="contrast", node_id=node.id, severity="error", message=message, fix=fix, fix_label=f"Use {token}")


def _ui(doc: Document) -> list[Issue]:
    known, found = catalog("ui"), []

    def walk(id, behind):
        node = doc.nodes[id]
        p = props(doc, node)
        if node.children or known.component(node.component).get("container"):
            behind = known.color(doc, p.get("background", "none")) or behind
        elif lint_info(doc, node).get("text"):
            need = 3 if p["variant"] in LARGE else 4.5
            found.append(_issue(doc, node, known.color(doc, p["color"]), [behind], need))
        for child in node.children:
            walk(child, behind)

    walk("root", known.color(doc, "background"))
    return [f for f in found if f]


def _poster(doc: Document) -> list[Issue]:
    known, found = catalog("poster"), []
    sheet = props(doc, doc.nodes["root"])
    paper = [c for t in (sheet["background"], sheet["gradient"]) if (c := known.color(doc, t))]
    covers = []  # solid layers so far, from back to front: (area, radius of the solid part or None, color)
    for node in layers(doc):
        p, info = props(doc, node), lint_info(doc, node)
        if kind := info.get("text"):
            if info.get("on"):
                behind = [known.color(doc, p[info["on"]])]
            else:
                letters = text_area(doc, node)
                behind = next(([color] for *solid, color in reversed(covers) if _inside(letters, *solid)), paper)
            if None not in behind:
                found.append(_issue(doc, node, known.color(doc, p["color"]), behind, 3 if kind == "display" else 4.5))
        elif node.component == "Photo" and p["mask"] in SOLID:
            covers.append((area(doc, p), SOLID[p["mask"]], None))  # nobody can tell from here how dark a picture is
        elif info.get("covers") and p["opacity"] >= 90 and p["kind"] in SOLID and p["rotate"] % 180 == 0:
            covers.append((area(doc, p), SOLID[p["kind"]], known.color(doc, p[info["covers"]])))
    return [f for f in found if f]


def _inside(letters, solid, radius) -> bool:
    left, top, right, bottom = letters
    x, y, w, h = solid
    if radius is None:
        slack = 0.02 * w
        return x <= left + slack and y <= top + slack and x + w >= right - slack and y + h >= bottom - slack
    far = max(math.hypot(a - x - w / 2, b - y - h / 2) for a in (left, right) for b in (top, bottom))
    return far <= radius * min(w, h) * 1.1
