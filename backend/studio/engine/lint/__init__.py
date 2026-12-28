"""Finds problems in a design. Each rule is one file with check(doc) -> [Issue]."""

from uuid import uuid4

from ..model import Document, OpError
from ..ops import OpBatch, apply_batch, new_history
from . import contrast, empty_container, headline, missing_label, overflow, overlap, primary_action, safe_area, spacing, touch_target
from .base import Issue

RULES = {
    "ui": [contrast, touch_target, missing_label, spacing, primary_action, empty_container],
    "poster": [contrast, safe_area, overlap, overflow, headline, missing_label],
}


def _find(doc: Document) -> list[Issue]:
    return [issue for rule in RULES[doc.type] for issue in rule.check(doc)]


def errors(issues: list[Issue]) -> set[tuple]:
    return {(i.rule, i.node_id) for i in issues if i.severity == "error"}


def lint(doc: Document) -> list[Issue]:
    """All problems, worst first. A fix that would cause a new error is left out."""
    issues = _find(doc)
    known = errors(issues)
    for issue in issues:
        if issue.fix and (after := fixed(doc, issue)) is not None and errors(_find(after)) <= known:
            continue
        issue.fix = None
    return sorted(issues, key=lambda i: i.severity != "error")


def fixed(doc: Document, issue: Issue) -> Document | None:
    history = new_history(doc)
    try:
        apply_batch(history, OpBatch(batch_id=uuid4().hex, base_rev=doc.rev, actor="linter", ops=issue.fix))
    except OpError:
        return None
    return history.doc
