"""Anything to tap is at least 44 px high."""

from ..catalog import catalog
from ..model import Document
from ..ops import SetProp
from .base import Issue, lint_info, name, props

MIN_PX = 44


def check(doc: Document) -> list[Issue]:
    heights = catalog(doc.type).data["tokens"]["controlHeight"]
    enough = min((t for t, px in heights.items() if px >= MIN_PX), key=heights.get)
    found = []
    for node in doc.nodes.values():
        key = lint_info(doc, node).get("interactive")
        if key and (px := heights[props(doc, node)[key]]) < MIN_PX:
            fix = [SetProp(node_id=node.id, key=key, value=enough)]
            message = f"{name(node)} is {px} px high. Fingers need at least {MIN_PX} px"
            found.append(Issue(rule="touch-target", node_id=node.id, severity="error", message=message, fix=fix, fix_label="Make it larger"))
    return found
