"""Inputs, icon buttons and pictures say what they are to someone who cannot see them."""

from ..model import Document
from .base import Issue, lint_info, props


def check(doc: Document) -> list[Issue]:
    found = []
    for node in doc.nodes.values():
        keys = lint_info(doc, node).get("label")
        if not keys:
            continue
        keys = [keys] if isinstance(keys, str) else keys
        p = props(doc, node)
        if not any(p[k].strip() for k in keys):
            what = "a description" if "alt" in keys else "a label"
            found.append(Issue(rule="missing-label", node_id=node.id, severity="error", message=f"This {node.component} needs {what} for screen readers"))
    return found
