"""A poster has one message that is clearly the largest."""

from ..export.svg import text_size
from ..model import Document
from .base import Issue, layers, lint_info, name


def check(doc: Document) -> list[Issue]:
    heads = sorted((n for n in layers(doc) if n.component == "Headline"), key=lambda n: -text_size(doc, n))
    if not heads:
        text = any(lint_info(doc, n).get("text") for n in layers(doc))
        return [Issue(rule="headline", node_id="root", severity="warning", message="There is no headline yet, so nothing says what this is about")] if text else []
    if len(heads) > 1 and text_size(doc, heads[1]) > 0.8 * text_size(doc, heads[0]) and heads[1].props.get("text") != heads[0].props.get("text"):
        return [Issue(rule="headline", node_id=heads[1].id, severity="warning", message=f"{name(heads[1])} is about as large as {name(heads[0])}. Let one of them lead")]
    return []
