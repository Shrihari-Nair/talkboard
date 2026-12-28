"""Two texts do not lie on top of each other."""

from ..export.svg import text_area
from ..model import Document
from .base import Issue, layers, lint_info, name


def check(doc: Document) -> list[Issue]:
    texts = [(n, text_area(doc, n)) for n in layers(doc) if lint_info(doc, n).get("text")]
    found = []
    for i, (upper, a) in enumerate(texts):
        for lower, b in texts[:i]:
            wide, tall = min(a[2], b[2]) - max(a[0], b[0]), min(a[3], b[3]) - max(a[1], b[1])
            smaller = min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))
            if wide > 0 and tall > 0 and wide * tall > 0.04 * smaller:
                found.append(Issue(rule="overlap", node_id=upper.id, severity="error", message=f"{name(upper)} covers {name(lower)}"))
                break
    return found
