"""Keeps designs in one SQLite file and uploaded pictures next to it."""

import asyncio
import hashlib
import json
import sqlite3
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from .adapters import a2ui
from .engine import history as past
from .engine.catalog import ASSET, catalog
from .engine.export import svg
from .engine.model import Document
from .engine.ops import Entry, History, OpBatch, apply_batch, new_history
from .engine.patch import json_patch

SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY, type TEXT NOT NULL, title TEXT NOT NULL, updated TEXT NOT NULL,
  start TEXT NOT NULL, doc TEXT NOT NULL, undo TEXT NOT NULL, redo TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS log (
  document TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, rev INTEGER NOT NULL, entry TEXT NOT NULL,
  PRIMARY KEY (document, rev)
) WITHOUT ROWID;
"""
MAGIC = {"png": lambda b: b.startswith(b"\x89PNG\r\n\x1a\n"), "jpg": lambda b: b.startswith(b"\xff\xd8\xff"), "webp": lambda b: b[:4] == b"RIFF" and b[8:12] == b"WEBP"}


def view(old: Document | None, new: Document) -> dict:
    """What the board needs to draw this revision."""
    look = catalog(new.type).look(new)
    out = {} if old and catalog(old.type).look(old) == look else {"look": look}
    return out | ({"a2ui": a2ui.canvas_messages(old, new)} if new.type == "ui" else {"svg": svg.render(new, uid="board", ids=True)})


@dataclass
class Board:
    """An open design. All changes run on the event loop, one after the other."""

    id: str
    title: str
    history: History
    store: "Store"
    listeners: set[asyncio.Queue] = field(default_factory=set)
    options: list[dict] = field(default_factory=list)  # what the agent suggested last
    running: bool = False
    call: object = None  # the voice call that is open on it, see live.py

    @property
    def doc(self) -> Document:
        return self.history.doc

    def apply(self, batch: OpBatch) -> dict:
        return self._change(lambda: apply_batch(self.history, batch))

    def undo(self) -> dict:
        return self._change(lambda: past.undo(self.history))

    def redo(self) -> dict:
        return self._change(lambda: past.redo(self.history))

    def _change(self, change) -> dict:
        old = self.doc
        entry: Entry = change()
        if self.doc is old:  # a batch that was sent twice: the answer is the current state
            return {"rev": entry.rev, "patch": [], "view": {}}
        try:
            self.store.save(self, entry)
        except sqlite3.Error:
            self.store.boards.pop(self.id, None)  # what is on disk counts
            raise
        edit = {"rev": entry.rev, "patch": json_patch(old, self.doc), "view": view(old, self.doc)}
        for queue in self.listeners:
            queue.put_nowait(edit)
        return edit


class Store:
    def __init__(self, folder: Path):
        self.assets = folder / "assets"
        self.assets.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(folder / "studio.db", check_same_thread=False)
        self.db.execute("PRAGMA foreign_keys = ON")
        self.db.execute("PRAGMA journal_mode = WAL")
        self.db.executescript(SCHEMA)
        self.boards: dict[str, Board] = {}

    def create(self, type: str, title: str, ops=()) -> Board:
        history = new_history(catalog(type).new_document(uuid4().hex))
        if ops:  # a template is where the design starts, not something to undo
            apply_batch(history, OpBatch(batch_id=uuid4().hex, base_rev=0, actor="user", ops=list(ops)))
            history = new_history(history.doc)
        board = self.boards[history.doc.id] = Board(history.doc.id, title, history, self)
        self.save(board)
        return board

    def save(self, board: Board, entry: Entry | None = None):
        h = board.history
        row = (board.id, h.doc.type, board.title, datetime.now(UTC).isoformat(), h.start.model_dump_json(), h.doc.model_dump_json(), json.dumps(h.undo), json.dumps(h.redo))
        with self.db:
            self.db.execute(
                "INSERT INTO documents VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, updated=excluded.updated,"
                " doc=excluded.doc, undo=excluded.undo, redo=excluded.redo",
                row,
            )
            if entry:
                self.db.execute("INSERT INTO log VALUES (?,?,?)", (board.id, entry.rev, entry.model_dump_json()))

    def board(self, id: str) -> Board | None:
        if id in self.boards:
            return self.boards[id]
        row = self.db.execute("SELECT title, start, doc, undo, redo FROM documents WHERE id=?", (id,)).fetchone()
        if not row:
            return None
        log = [Entry.model_validate_json(e) for (e,) in self.db.execute("SELECT entry FROM log WHERE document=? ORDER BY rev", (id,))]
        history = History(Document.model_validate_json(row[2]), Document.model_validate_json(row[1]), log, json.loads(row[3]), json.loads(row[4]))
        # ponytail: open designs stay in memory until the server stops; drop the oldest if there are ever thousands.
        self.boards[id] = Board(id, row[0], history, self)
        return self.boards[id]

    def list(self, type: str) -> list[dict]:
        rows = self.db.execute("SELECT id, title, updated, json_extract(doc, '$.rev') FROM documents WHERE type=? ORDER BY updated DESC LIMIT 60", (type,))
        return [dict(zip(("id", "title", "updated", "rev"), r)) for r in rows]

    def delete(self, id: str):
        self.boards.pop(id, None)
        with self.db:
            self.db.execute("DELETE FROM documents WHERE id=?", (id,))

    def add_picture(self, data: bytes) -> str | None:
        """Stores a PNG, JPEG or WebP and returns its name. Told by its content, not by what the browser says."""
        kind = next((k for k, test in MAGIC.items() if test(data)), None)
        if not kind:
            return None
        name = f"{hashlib.sha256(data).hexdigest()}.{kind}"
        (self.assets / name).write_bytes(data)
        return name

    def picture(self, name: str) -> Path | None:
        path = self.assets / name
        return path if ASSET.fullmatch(name) and path.exists() else None
