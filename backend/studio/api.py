"""The studio's HTTP interface. Handlers are async, so they run one at a time on the event loop."""

import asyncio
import base64
import io
import logging
import os
import re
import zipfile
from functools import cache
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit
from uuid import uuid4

from ag_ui.core import RunAgentInput, RunErrorEvent, RunFinishedEvent, RunStartedEvent, StateSnapshotEvent
from ag_ui.encoder import EventEncoder
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from .adapters import a2ui, agui
from .engine.catalog import catalog
from .engine.export import react, svg
from .engine.lint import lint
from .engine.model import Document, OpError
from .engine.ops import OpBatch, apply_batch, new_history
from .llm.agent import Run
from .llm.client import GeminiClient, model_name
from .storage import Board, Store, view
from .templates import TEMPLATES

MAX_PICTURE = 8 * 1024 * 1024
TYPES = {"png": "image/png", "jpg": "image/jpeg", "webp": "image/webp"}
Type = Literal["ui", "poster"]
log = logging.getLogger("uvicorn.error")


async def same_origin(request: Request):
    """Only our own page may change designs or spend the user's key."""
    origin = request.headers.get("origin")
    if request.method != "GET" and origin and urlsplit(origin).netloc != request.headers.get("host"):
        raise HTTPException(403, "Forbidden origin")


@cache
def new_store() -> Store:
    """One for the whole server: calls (server.py) and requests must change the same open designs."""
    return Store(Path(os.getenv("STUDIO_DATA") or Path(__file__).parents[2] / "data"))


def create_router(api_key, make_llm=None, open_store=new_store) -> APIRouter:
    """api_key(): the key, or "" when there is none. make_llm(): another model client, for tests."""
    router = APIRouter(prefix="/api/studio", dependencies=[Depends(same_origin)])
    store = open_store  # called at first use, so that importing the server creates no files

    def find(id: str) -> Board:
        if board := store().board(id):
            return board
        raise HTTPException(404, "This design does not exist (any more)")

    def state(board: Board, fresh=False) -> dict:
        full = {"doc": board.doc, "view": view(None, board.doc)} if fresh else {}
        return {"title": board.title, "canUndo": bool(board.history.undo), "canRedo": bool(board.history.redo), **full}

    def change(board: Board, do) -> Response | dict:
        try:
            return {**do(), **state(board)}
        except OpError as err:
            return JSONResponse({"error": err.message, **err.as_dict()}, 409)

    # ---- what there is

    @router.get("/config")
    async def config():
        return {"hasApiKey": bool(api_key()) or make_llm is not None, "model": model_name()}

    @router.get("/catalog/{type}")
    async def read_catalog(type: Type):
        known = catalog(type)
        names = {k: {"name": title} for k, (title, _) in TEMPLATES[type].items()}
        return {**known.data, "css": {t: known.css(t) for t in known.themes} if type == "ui" else {}, "templates": names}

    @router.get("/templates/{type}/{name}.svg")
    async def template_picture(type: Literal["poster"], name: str):
        if name not in TEMPLATES[type]:
            raise HTTPException(404, "Not Found")
        return Response(standalone(_template(type, name)), media_type="image/svg+xml")

    @router.get("/templates/{type}/{name}")
    async def template(type: Type, name: str) -> Document:
        if name not in TEMPLATES[type]:
            raise HTTPException(404, "Not Found")
        return _template(type, name)

    # ---- designs

    class New(BaseModel):
        type: Type
        template: str | None = None

    @router.get("/documents")
    async def list_documents(type: Type):
        return store().list(type)

    @router.post("/documents")
    async def create(new: New):
        title, ops = TEMPLATES[new.type].get(new.template or "", ("Untitled", ()))
        board = store().create(new.type, title, ops)
        return {"id": board.id}

    @router.get("/documents/{id}")
    async def read(id: str):
        return state(find(id), fresh=True)

    @router.delete("/documents/{id}")
    async def delete(id: str):
        board = find(id)
        if board.running or board.call:
            raise HTTPException(409, "The assistant is still working on this design")
        store().delete(id)
        return {"ok": True}

    class Title(BaseModel):
        title: str = Field(min_length=1, max_length=80)

    @router.post("/documents/{id}/title")
    async def rename(id: str, body: Title):
        board = find(id)
        board.title = body.title
        store().save(board)
        return state(board)

    @router.post("/documents/{id}/ops")
    async def edit(id: str, batch: OpBatch):
        board = find(id)
        return change(board, lambda: board.apply(batch.model_copy(update={"actor": "user", "run_id": None})))

    @router.post("/documents/{id}/undo")
    async def undo(id: str):
        return _step(find(id), Board.undo)

    @router.post("/documents/{id}/redo")
    async def redo(id: str):
        return _step(find(id), Board.redo)

    def _step(board: Board, step):
        if board.running:
            raise HTTPException(409, "Wait until the assistant is done, or stop it first")
        return change(board, lambda: step(board))

    @router.get("/documents/{id}/lint")
    async def problems(id: str):
        return lint(find(id).doc)

    class Fix(BaseModel):
        rule: str
        node_id: str

    @router.post("/documents/{id}/fix")
    async def fix(id: str, body: Fix):
        board = find(id)
        issue = next((i for i in lint(board.doc) if i.fix and (i.rule, i.node_id) == (body.rule, body.node_id)), None)
        if not issue:
            raise HTTPException(409, "This is already solved")
        return change(board, lambda: board.apply(OpBatch(batch_id=uuid4().hex, base_rev=board.doc.rev, actor="linter", ops=issue.fix)))

    @router.post("/documents/{id}/options/{index}")
    async def choose(id: str, index: int):
        """The user takes one of the agent's suggestions."""
        board = find(id)
        if not 0 <= index < len(board.options):
            raise HTTPException(409, "This suggestion is gone")
        ops, board.options = board.options[index]["ops"], []
        return change(board, lambda: board.apply(OpBatch(batch_id=uuid4().hex, base_rev=board.doc.rev, actor="user", ops=ops)))

    @router.get("/documents/{id}/panel")
    async def panel(id: str, node: str = "root", first: bool = False):
        board = find(id)
        return {"rev": board.doc.rev, "messages": a2ui.panel_messages(board.doc, node, lint(board.doc), board.options, first)}

    # ---- pictures and export

    @router.post("/assets")
    async def upload(request: Request):
        data = bytearray()
        async for chunk in request.stream():
            data += chunk
            if len(data) > MAX_PICTURE:
                raise HTTPException(413, "The picture is larger than 8 MB")
        if not (name := store().add_picture(bytes(data))):
            raise HTTPException(415, "Use a PNG, JPEG or WebP picture")
        return {"src": name}

    @router.get("/assets/{name}")
    async def asset(name: str):
        if not (path := store().picture(name)):
            raise HTTPException(404, "Not Found")
        return FileResponse(path, media_type=TYPES[path.suffix[1:]])

    def standalone(doc: Document) -> str:
        """One SVG with its fonts and pictures inside."""

        def inline(name: str) -> str | None:
            path = store().picture(name)
            return path and f"data:{TYPES[path.suffix[1:]]};base64,{base64.b64encode(path.read_bytes()).decode()}"

        return svg.render(doc, picture=inline, embed_fonts=True)

    def files(board: Board) -> dict[str, str]:
        return react.export(board.doc) if board.doc.type == "ui" else {"poster.svg": standalone(board.doc)}

    @router.post("/documents/{id}/export")
    async def export(id: str):
        return {"files": files(find(id))}

    @router.get("/documents/{id}/poster.svg")
    async def picture(id: str):
        if (doc := find(id).doc).type != "poster":
            raise HTTPException(404, "Not Found")
        return Response(standalone(doc), media_type="image/svg+xml")

    @router.get("/documents/{id}/export.zip")
    async def export_zip(id: str):
        board, out = find(id), io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as pack:
            for path, text in files(board).items():
                pack.writestr(zipfile.ZipInfo(path), text)  # ZipInfo: no date, so the same design gives the same file
        name = re.sub(r"[^A-Za-z0-9]+", "-", board.title).strip("-").lower() or "design"
        return Response(out.getvalue(), media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{name}.zip"'})

    # ---- the agent

    @router.post("/agent")
    async def agent(body: RunAgentInput):
        """The thread is the design. Everything that happens to it during the run goes into the stream."""
        board = find(body.thread_id)
        said = [(m.role, m.content) for m in body.messages if m.role in ("user", "assistant") and isinstance(m.content, str) and m.content]
        if not said or said[-1][0] != "user":
            raise HTTPException(422, "The last message must come from the user")
        if make_llm is None and not api_key():
            raise HTTPException(503, "Add GEMINI_API_KEY to .env to use the assistant. Everything else works without it.")
        if board.running:
            raise HTTPException(409, "The assistant is already working on this design")
        if board.call:
            raise HTTPException(409, "A voice call is open on this design. End it, or type in the window with the call.")
        llm = make_llm() if make_llm else GeminiClient(api_key())
        selected = (body.forwarded_props or {}).get("selected")
        if board.title == "Untitled":
            board.title = " ".join(said[-1][1].split())[:48]
            store().save(board)
        board.running, board.options = True, []
        return StreamingResponse(_stream(board, llm, body, said, selected), media_type="text/event-stream")

    async def _stream(board: Board, llm, body: RunAgentInput, said, selected):
        encode, queue = EventEncoder().encode, asyncio.Queue()
        ids = {"thread_id": body.thread_id, "run_id": body.run_id}

        async def work():
            try:
                await Run(board, llm, f"{body.run_id}-{uuid4().hex[:8]}", queue.put_nowait).start(said[-1][1], selected, said[-13:-1])
                queue.put_nowait(RunFinishedEvent(**ids))
            except Exception as err:
                log.exception("The assistant stopped")
                queue.put_nowait(RunErrorEvent(message=explain(err)))
            queue.put_nowait(None)

        board.listeners.add(queue)
        task = None
        try:
            yield encode(RunStartedEvent(**ids))
            yield encode(agui.view_event(board.doc.rev, view(None, board.doc)))
            yield encode(StateSnapshotEvent(snapshot=board.doc.model_dump()))
            task = asyncio.create_task(work())
            while (item := await queue.get()) is not None:
                for event in agui.edit_events(item) if isinstance(item, dict) else [item]:
                    yield encode(event)
        finally:  # also when the user presses Stop: what is on the board stays
            if task:
                task.cancel()
            board.listeners.discard(queue)
            board.running = False

    return router


def explain(err: Exception) -> str:
    code = getattr(err, "code", None)
    if code == 429:
        return "Gemini says the limit of your key is reached. Wait a minute and try again."
    if code in (401, 403):
        return "Gemini did not accept the key in .env."
    if code == 404:
        return f"Gemini does not know the model {model_name()}. Set another one as STUDIO_MODEL in .env."
    if isinstance(err, (TimeoutError, OSError)) or (isinstance(code, int) and code >= 500):
        return "Gemini could not be reached. Try again in a moment."
    return "The assistant ran into a problem and stopped. What it made so far is still there."


def _template(type: str, name: str) -> Document:
    history = new_history(catalog(type).new_document(f"template-{name}"))
    apply_batch(history, OpBatch(batch_id=uuid4().hex, base_rev=0, actor="user", ops=TEMPLATES[type][name][1]))
    return history.doc
