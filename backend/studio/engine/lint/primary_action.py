"""A screen has at most one primary button."""

from ..model import Document
from .base import Issue, lint_info, name, props


def check(doc: Document) -> list[Issue]:
    is_primary = lambda n: (want := lint_info(doc, n).get("primary")) and all(props(doc, n)[k] == v for k, v in want.items())
    main = [doc.nodes[id] for id in doc.subtree("root") if is_primary(doc.nodes[id])]
    message = "This screen has {} primary buttons. Keep one, so it is clear what to do: {} could be secondary"
    return [Issue(rule="primary-action", node_id=n.id, severity="warning", message=message.format(len(main), name(n))) for n in main[1:]]
