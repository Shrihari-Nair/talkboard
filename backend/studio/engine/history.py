"""Undo and redo. Both are new batches: what happened is never rewritten."""

from uuid import uuid4

from .model import OpError
from .ops import Entry, History, OpBatch, about, apply_batch


def undo(history: History) -> Entry:
    if not history.undo:
        raise OpError("NOTHING_TO_UNDO", "There is nothing to undo")
    group = history.undo[-1]
    mine = _last(history, group)
    active = set(history.undo[:-1])
    later = [e for e in history.log if e.rev > mine[0].rev and e.group in active and e.kind != "undo"]
    conflict = OpError("UNDO_CONFLICT", "Something changed since then on the same part, so this cannot be undone")
    if _overlap({t for e in mine for t in e.touched}, {t for e in later for t in e.touched}):
        raise conflict
    ops = [op for e in reversed(mine) for op in e.inverse]
    entry = _submit(history, ops, "undo", group, conflict)
    history.undo.pop()
    history.redo.append(group)
    return entry


def redo(history: History) -> Entry:
    if not history.redo:
        raise OpError("NOTHING_TO_REDO", "There is nothing to redo")
    group = history.redo[-1]
    entry = _submit(history, _last(history, group)[-1].inverse, "redo", group, OpError("UNDO_CONFLICT", "This cannot be redone any more"))
    history.redo.pop()
    history.undo.append(group)
    return entry


def _last(history: History, group: str) -> list[Entry]:
    """The entries that put this group into its current state: the edits, or the latest undo or redo of them."""
    found = [e for e in history.log if e.group == group]
    return [found[-1]] if found[-1].kind != "edit" else found


def _submit(history: History, ops, kind, group, conflict) -> Entry:
    batch = OpBatch.model_construct(batch_id=uuid4().hex, base_rev=history.doc.rev, actor="user", run_id=None, ops=ops)
    try:
        return apply_batch(history, batch, kind, group)
    except OpError:
        raise conflict from None


def _overlap(mine: set[str], later: set[str]) -> bool:
    if mine & later - {t for t in mine if t.startswith("c:")}:
        return True
    made = {about(t) for t in mine if t.startswith("n:")}
    gone = {about(t) for t in later if t.startswith("n:")}
    return any(about(t) in made for t in later) or any(about(t) in gone for t in mine)
