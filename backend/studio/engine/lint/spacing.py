"""Neighbouring groups of the same kind use the same gap."""

from collections import Counter

from ..catalog import catalog
from ..model import Document
from ..ops import SetProp
from .base import Issue, name, props


def check(doc: Document) -> list[Issue]:
    known, found = catalog(doc.type), []
    for parent in doc.nodes.values():
        groups = {}
        for child in (doc.nodes[id] for id in parent.children):
            if len(child.children) > 1 and "gap" in known.component(child.component)["props"]:
                groups.setdefault(child.component, []).append(child)
        for same in groups.values():
            gaps = Counter(props(doc, n)["gap"] for n in same)
            if len(gaps) < 2:
                continue
            usual = max(gaps, key=gaps.get)  # the first one wins a tie
            for node in same:
                if (gap := props(doc, node)["gap"]) != usual:
                    fix = [SetProp(node_id=node.id, key="gap", value=usual)]
                    message = f"{name(node)} uses the gap “{gap}”, the groups next to it use “{usual}”"
                    found.append(Issue(rule="spacing", node_id=node.id, severity="warning", message=message, fix=fix, fix_label=f"Use {usual}"))
    return found
