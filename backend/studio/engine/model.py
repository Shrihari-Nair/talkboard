"""A design: a flat map of nodes that forms one tree under "root"."""

from typing import Any, Literal

from pydantic import BaseModel, Field

ROOT = "root"
NODE_ID = r"^[A-Za-z_][A-Za-z0-9_]{0,47}$"  # what A2UI accepts as an id


class OpError(Exception):
    """Why a batch was turned down. The agent reads this to correct itself."""

    def __init__(self, code: str, message: str, index: int | None = None):
        super().__init__(message)
        self.code, self.message, self.index = code, message, index

    def as_dict(self) -> dict:
        return {"code": self.code, "op_index": self.index, "message": self.message}


class Node(BaseModel):
    id: str = Field(pattern=NODE_ID)
    component: str
    props: dict[str, Any] = {}
    children: list[str] = []


class Document(BaseModel):
    id: str
    type: Literal["ui", "poster"]
    catalog_id: str
    theme: str
    rev: int = 0
    nodes: dict[str, Node]

    def node(self, id: str) -> Node:
        if id not in self.nodes:
            raise OpError("NODE_NOT_FOUND", f'There is no node "{id}"')
        return self.nodes[id]

    def parent_of(self, id: str) -> Node | None:
        return next((n for n in self.nodes.values() if id in n.children), None)

    def subtree(self, id: str) -> list[str]:
        """The node and everything in it, parents first."""
        found = [id]
        for at in found:
            found += self.nodes[at].children
        return found


def check_tree(doc: Document):
    """The shape every document keeps. Props are checked by the catalog when they are set."""
    if ROOT not in doc.nodes:
        raise OpError("INVALID_TREE", "The root is missing")
    seen, queue = set(), [ROOT]
    while queue:
        id = queue.pop()
        if id in seen:
            raise OpError("INVALID_TREE", f'"{id}" is in the tree twice')
        if id not in doc.nodes:
            raise OpError("INVALID_TREE", f'"{id}" does not exist')
        if doc.nodes[id].id != id:
            raise OpError("INVALID_TREE", f'"{id}" is stored under another id')
        seen.add(id)
        queue += doc.nodes[id].children
    if orphans := doc.nodes.keys() - seen:
        raise OpError("INVALID_TREE", f"Not connected to the root: {', '.join(sorted(orphans))}")
