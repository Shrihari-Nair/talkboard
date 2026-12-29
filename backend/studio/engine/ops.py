"""The only way a document changes: apply_batch()."""

from dataclasses import dataclass, field
from typing import Annotated, Any, Literal, Union

from pydantic import BaseModel, Field

from .catalog import catalog
from .model import ROOT, Document, Node, OpError, check_tree

MAX_NODES = 600
MAX_OPS = 400  # undo may need more, to bring back a large part


class AddNode(BaseModel):
    op: Literal["AddNode"] = "AddNode"
    node: Node
    parent_id: str = ROOT
    index: int | None = None  # None: after the last child


class DeleteNode(BaseModel):
    op: Literal["DeleteNode"] = "DeleteNode"
    node_id: str


class MoveNode(BaseModel):
    op: Literal["MoveNode"] = "MoveNode"
    node_id: str
    new_parent_id: str
    index: int | None = None


class SetProp(BaseModel):
    op: Literal["SetProp"] = "SetProp"
    node_id: str
    key: str
    value: Any


class UnsetProp(BaseModel):
    op: Literal["UnsetProp"] = "UnsetProp"
    node_id: str
    key: str


class SetTheme(BaseModel):
    op: Literal["SetTheme"] = "SetTheme"
    theme: str


Op = Annotated[Union[AddNode, DeleteNode, MoveNode, SetProp, UnsetProp, SetTheme], Field(discriminator="op")]


class OpBatch(BaseModel):
    batch_id: str = Field(min_length=8, max_length=64)
    base_rev: int
    actor: Literal["user", "agent", "linter"]
    run_id: str | None = None
    ops: list[Op] = Field(min_length=1)


class Entry(BaseModel):
    """One accepted batch. `touched` names what it changed: n:<id> made or removed, p:<id>:<prop>, m:<id> moved,
    c:<id> got a new child, theme."""

    rev: int
    batch: OpBatch
    inverse: list[Op]
    touched: list[str]
    group: str  # what one undo takes back: a run, or a single batch
    kind: Literal["edit", "undo", "redo"] = "edit"


@dataclass
class History:
    """A document with everything that happened to it."""

    doc: Document
    start: Document
    log: list[Entry] = field(default_factory=list)
    undo: list[str] = field(default_factory=list)
    redo: list[str] = field(default_factory=list)


def new_history(doc: Document) -> History:
    return History(doc=doc, start=doc.model_copy(deep=True))


def apply_batch(history: History, batch: OpBatch, kind="edit", group: str | None = None) -> Entry:
    """Checks the batch and applies all of it, or raises OpError and changes nothing."""
    if done := next((e for e in history.log if e.batch.batch_id == batch.batch_id), None):
        return done
    if batch.base_rev > history.doc.rev or batch.base_rev < 0:
        raise OpError("BAD_REVISION", f"Revision {batch.base_rev} does not exist: the document is at {history.doc.rev}")
    if kind == "edit" and len(batch.ops) > MAX_OPS:
        raise OpError("BATCH_TOO_LARGE", f"A batch can have at most {MAX_OPS} operations")
    doc = history.doc.model_copy(deep=True)
    theirs = {
        t for e in history.log if e.rev > batch.base_rev and e.batch.actor != "agent" for t in e.touched
    }  # what the user changed that the agent has not seen
    inverse, touched = [], {}
    for index, op in enumerate(batch.ops):
        try:
            if batch.actor == "agent":
                _user_wins(doc, op, theirs)
            undo, marks = _apply(doc, op, clamp=kind != "edit" or batch.actor == "agent")  # a model miscounts: past the end means at the end
        except OpError as err:
            err.index = index
            raise
        inverse = undo + inverse
        touched |= dict.fromkeys(marks)
    check_tree(doc)
    doc.rev += 1
    entry = Entry(rev=doc.rev, batch=batch, inverse=inverse, touched=list(touched), group=group or batch.run_id or batch.batch_id, kind=kind)
    history.doc = doc
    history.log.append(entry)
    if kind == "edit":
        # A run counts from its last batch, so undo takes back the whole run even when the user edited during it.
        history.undo = [g for g in history.undo if g != entry.group] + [entry.group]
        history.redo = []
    return entry


def replay(start: Document, log: list[Entry]) -> Document:
    history = new_history(start.model_copy(deep=True))
    for entry in log:
        apply_batch(history, entry.batch, entry.kind, entry.group)
    return history.doc


def _user_wins(doc: Document, op, theirs: set[str]):
    changed = False
    if getattr(op, "node_id", ROOT) not in doc.nodes:
        return  # reported as NODE_NOT_FOUND
    if isinstance(op, (SetProp, UnsetProp)):
        changed = f"p:{op.node_id}:{op.key}" in theirs
    elif isinstance(op, SetTheme):
        changed = "theme" in theirs
    elif isinstance(op, (MoveNode, DeleteNode)) and op.node_id in doc.nodes:
        ids = doc.subtree(op.node_id) if isinstance(op, DeleteNode) else [op.node_id]
        changed = any(about(mark) in ids for mark in theirs)
    if changed:
        raise OpError("USER_CHANGED", "The user changed this in the meantime. Keep their version")


def about(mark: str) -> str | None:
    """The node a mark is about."""
    return mark.split(":")[1] if ":" in mark else None


def _place(parent: Node, index: int | None, clamp: bool) -> int:
    size = len(parent.children)
    if index is None or (clamp and index > size):
        return size
    if not 0 <= index <= size:
        raise OpError("BAD_INDEX", f'"{parent.id}" has {size} children, so the index must be from 0 to {size}')
    return index


def _container(doc: Document, id: str) -> Node:
    parent = doc.node(id)
    if not catalog(doc.type).component(parent.component).get("container"):
        raise OpError("NOT_A_CONTAINER", f'"{id}" is a {parent.component}, which cannot have children')
    return parent


def _apply(doc: Document, op, clamp: bool) -> tuple[list, list[str]]:
    """Applies one operation. Returns the operations that take it back, and what it touched."""
    known = catalog(doc.type)
    if isinstance(op, AddNode):
        node = op.node.model_copy(deep=True)
        if node.id in doc.nodes:
            raise OpError("DUPLICATE_ID", f'The id "{node.id}" is taken')
        if node.children:
            raise OpError("INVALID_NODE", "Add a node without children first, then add its children one by one")
        if known.component(node.component).get("rootOnly"):
            raise OpError("INVALID_NODE", f"{node.component} can only be the root")
        if len(doc.nodes) >= MAX_NODES:
            raise OpError("TOO_MANY_NODES", f"A design can have at most {MAX_NODES} nodes")
        parent = _container(doc, op.parent_id)
        for key, value in node.props.items():
            known.check_prop(node.component, key, value)
        parent.children.insert(_place(parent, op.index, clamp), node.id)
        doc.nodes[node.id] = node
        return [DeleteNode(node_id=node.id)], [f"n:{node.id}", f"c:{parent.id}"]

    if isinstance(op, SetTheme):
        known.check_theme(op.theme)
        old, doc.theme = doc.theme, op.theme
        return [SetTheme(theme=old)], ["theme"]

    node = doc.node(op.node_id)
    if isinstance(op, (SetProp, UnsetProp)):
        if isinstance(op, SetProp):
            known.check_prop(node.component, op.key, op.value, node.id == ROOT)
        elif op.key not in known.component(node.component)["props"]:
            raise OpError("UNKNOWN_PROP", f'{node.component} has no prop "{op.key}"')
        had = op.key in node.props
        undo = SetProp(node_id=node.id, key=op.key, value=node.props[op.key]) if had else UnsetProp(node_id=node.id, key=op.key)
        if isinstance(op, SetProp):
            node.props[op.key] = op.value
        else:
            node.props.pop(op.key, None)
        return [undo], [f"p:{node.id}:{op.key}"]

    if node.id == ROOT:
        raise OpError("ROOT_IS_FIXED", "The root cannot be deleted or moved")
    parent = doc.parent_of(node.id)
    at = parent.children.index(node.id)
    if isinstance(op, DeleteNode):
        ids = doc.subtree(node.id)
        undo = []
        for id in ids:
            holder = parent if id == node.id else doc.parent_of(id)
            bare = doc.nodes[id].model_copy(update={"children": []}, deep=True)
            undo.append(AddNode(node=bare, parent_id=holder.id, index=holder.children.index(id)))
        parent.children.pop(at)
        for id in ids:
            del doc.nodes[id]
        return undo, [f"n:{id}" for id in ids]

    target = _container(doc, op.new_parent_id)
    if target.id in doc.subtree(node.id):
        raise OpError("CYCLE", "A node cannot be moved into itself")
    parent.children.pop(at)
    try:
        spot = _place(target, op.index, clamp)
    except OpError:
        parent.children.insert(at, node.id)
        raise
    target.children.insert(spot, node.id)
    return [MoveNode(node_id=node.id, new_parent_id=parent.id, index=at)], [f"m:{node.id}", f"c:{target.id}"]
