"""Text stays inside the sheet. Pictures and shapes may run off the edge."""

from ..catalog import catalog
from ..model import Document
from ..ops import SetProp
from .base import Issue, layers, lint_info, name, props


def check(doc: Document) -> list[Issue]:
    grid, found = catalog(doc.type).data["grid"], []
    for node in layers(doc):
        if not lint_info(doc, node).get("text"):
            continue
        p = props(doc, node)
        w, h = min(p["w"], grid - 2), min(p["h"], grid - 2)
        want = {"w": w, "h": h, "x": min(max(p["x"], 1), grid - 1 - w), "y": min(max(p["y"], 1), grid - 1 - h)}
        cut = p["x"] < 0 or p["y"] < 0 or p["x"] + p["w"] > grid or p["y"] + p["h"] > grid
        if cut:
            fix = [SetProp(node_id=node.id, key=k, value=v) for k, v in want.items() if p[k] != v]
            found.append(Issue(rule="safe-area", node_id=node.id, severity="error", message=f"{name(node)} runs off the sheet", fix=fix, fix_label="Move it inside"))
    return found
