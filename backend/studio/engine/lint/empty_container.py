"""Containers hold something."""

from ..catalog import catalog
from ..model import ROOT, Document
from ..ops import DeleteNode
from .base import Issue


def check(doc: Document) -> list[Issue]:
    return [
        Issue(rule="empty-container", node_id=n.id, severity="warning", message=f"This {n.component} is empty", fix=[DeleteNode(node_id=n.id)], fix_label="Remove it")
        for n in doc.nodes.values()
        if n.id != ROOT and not n.children and catalog(doc.type).component(n.component).get("container")
    ]
