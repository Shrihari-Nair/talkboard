"""A paragraph fits in its box."""

from ..catalog import catalog
from ..export.svg import paragraph
from ..model import Document
from ..ops import SetProp
from .base import Issue, layers, name, props


def check(doc: Document) -> list[Issue]:
    sizes, found = catalog(doc.type).data["tokens"]["textSize"], []
    for node in layers(doc):
        p = props(doc, node)
        if "size" not in p or paragraph(doc, p)["fits"]:
            continue
        smaller = [t for t, px in sizes.items() if px < sizes[p["size"]] and paragraph(doc, p | {"size": t})["fits"]]
        best = max(smaller, key=sizes.get, default=None)
        fix = [SetProp(node_id=node.id, key="size", value=best)] if best else None
        found.append(Issue(rule="overflow", node_id=node.id, severity="error", message=f"{name(node)} does not fit in its box", fix=fix, fix_label=f"Use size {best}"))
    return found
