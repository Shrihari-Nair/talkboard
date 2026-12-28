"""What the rules share."""

from typing import Literal

from pydantic import BaseModel

from ..catalog import catalog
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


def rgb(hex: str) -> tuple:
    return tuple(int(hex[i : i + 2], 16) for i in (1, 3, 5))


def contrast(a: str, b: str) -> float:
    """WCAG contrast ratio."""

    def light(color):
        parts = [c / 255 / 12.92 if c / 255 <= 0.04045 else ((c / 255 + 0.055) / 1.055) ** 2.4 for c in rgb(color)]
        return 0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]

    high, low = sorted((light(a), light(b)), reverse=True)
    return (high + 0.05) / (low + 0.05)


def nearest_passing(doc: Document, color: str, behind: list[str], need: float) -> str | None:
    """The color token closest to `color` that can be read on everything behind it."""
    colors = catalog(doc.type).themes[doc.theme]["colors"]
    passing = [t for t, c in colors.items() if all(contrast(c, b) >= need for b in behind)]
    return min(passing, key=lambda t: sum((x - y) ** 2 for x, y in zip(rgb(colors[t]), rgb(color))), default=None)


def layers(doc: Document) -> list[Node]:
    return [doc.nodes[id] for id in doc.nodes[ROOT].children]


def name(node: Node) -> str:
    text = next((node.props[k] for k in ("text", "label", "title", "alt") if node.props.get(k)), "")
    return f"{node.component} “{' '.join(text.split())[:28]}”" if text else node.component
