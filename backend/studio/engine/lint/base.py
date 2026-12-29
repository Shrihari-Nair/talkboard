"""What the rules share."""

from typing import Literal

from pydantic import BaseModel

from ..catalog import catalog
from ..color import contrast, rgb
from ..model import ROOT, Document, Node
from ..ops import Op


class Issue(BaseModel):
    rule: str
    node_id: str
    severity: Literal["error", "warning"]
    message: str
    fix: list[Op] | None = None
    fix_label: str = ""


def props(doc: Document, node: Node) -> dict:
    return catalog(doc.type).props(node)


def lint_info(doc: Document, node: Node) -> dict:
    return catalog(doc.type).component(node.component).get("lint", {})


def nearest_passing(doc: Document, color: str, behind: list[str], need: float) -> str | None:
    """The color token closest to `color` that can be read on everything behind it."""
    colors = catalog(doc.type).colors(doc)
    passing = [t for t, c in colors.items() if all(contrast(c, b) >= need for b in behind)]
    return min(passing, key=lambda t: sum((x - y) ** 2 for x, y in zip(rgb(colors[t]), rgb(color))), default=None)


def layers(doc: Document) -> list[Node]:
    return [doc.nodes[id] for id in doc.nodes[ROOT].children]


def name(node: Node) -> str:
    text = next((node.props[k] for k in ("text", "label", "title", "alt") if node.props.get(k)), "")
    return f"{node.component} “{' '.join(text.split())[:28]}”" if text else node.component
