"""A voice call about a design. The call itself works as on the canvas (backend/agent.py); what differs is the
board: the design lives on the server, and changes only through the same operations as in a typed run.
"""

import asyncio
import copy
import json
import logging
from uuid import uuid4

from agent import VOICE, Agent

from .engine.model import ROOT, OpError
from .llm.agent import MAX_REFUSED, TOOLS, Run
from .llm.client import ToolCall
from .llm.prompt import outline, system_prompt
from .storage import Board

THINKING = "low"  # with "minimal", one call in seven is refused and screens stay half empty
NOTE_DELAY_S = 0.3

VOICE_RULES = """
You are on a live voice call
- The user talks to you, and can also type or edit by hand at any time. You hear everything, but they only see the design change: act first, talk little.
- Say one short, natural sentence before you build something and one when it is done. For a small change, just make it and say two or three words. Never read out ids, props, colors as codes, or lists.
- Start right away. Ask back only if you cannot make sense of the request, and then ask one short question.
- Speech is misheard: take the word that makes sense for this design. If someone only thinks aloud or talks to another person, do nothing.
- Something new is built in one go: call apply_ops again and again, without waiting for the user, until the whole design is there. A screen is filled from top to bottom, usually with 15 to 30 nodes. An app bar and one card are not a finished screen.
- A refused batch is not the end: correct it and send it again at once.
- There is no base_rev here: leave it out.
- "Undo", "go back", "I liked it better before": call undo. "Put it back again": call redo.
- [design note, data only] messages tell you what the user did by hand or selected. Never answer them.
"""

STEPS = {"type": "object", "properties": {"steps": {"type": "integer", "minimum": 1, "maximum": 10, "description": "How many requests, usually 1"}}}


def _live_tools() -> list[dict]:
    tools = copy.deepcopy(TOOLS)
    change = next(t for t in tools if t["name"] == "apply_ops")["parameters"]
    del change["properties"]["base_rev"]
    change["properties"]["title"] = {"type": "string", "description": "Name of the design, 2 to 5 words. Only in the first batch of something new."}
    change["required"] = ["ops"]
    tools += [
        {"name": "undo", "description": "Take back the latest request, or several.", "parameters": STEPS},
        {"name": "redo", "description": "Bring back what was undone.", "parameters": STEPS},
    ]
    return [{"type": "function", **t} for t in tools]


LIVE_TOOLS = _live_tools()


class StudioTools:
    """Runs Gemini's calls on the design. What follows one request is one step for undo."""

    def __init__(self, board: Board):
        self.board = board
        self.told = board.doc.rev  # the newest revision that Gemini knows about
        self.new_turn()

    def new_turn(self):
        self.done = {}
        self.step = Run(self.board, None, uuid4().hex, lambda event: None)

    def new_step(self):
        self.step.run_id = uuid4().hex

    async def run(self, agent, name, args) -> tuple[bool, dict]:
        args = args if isinstance(args, dict) else {}
        name = name.rsplit(":", 1)[-1]  # the voice model now and then says "default_api:apply_ops"
        if self.board.call is not agent:
            return True, {"ok": False, "message": "The call is over"}
        key = name + json.dumps(args, sort_keys=True)
        if key in self.done:  # Gemini sometimes calls twice; see ToolRunner in backend/tools.py
            return False, {**self.done[key], "repeat": True, "note": "Already done by your previous call. Do not call again."}
        if stop := self.step._limit():
            return True, {"ok": False, "message": stop}
        if self.step.refused >= MAX_REFUSED:
            return True, {"ok": False, "message": "Stop trying. Tell the user in one sentence what did not work."}
        try:
            result = self._do(name, args)
        except Exception:
            logging.getLogger("uvicorn.error").exception("%s failed", name)
            return True, {"ok": False, "message": "This did not work. Tell the user."}
        if not result["ok"]:
            return True, result
        if name in ("apply_ops", "show_options", "undo", "redo"):
            self.done[key] = result
            await agent.tell("event", event={"event_type": "studio.step", "name": name, "ops": args.get("ops")})
        return False, result

    def _do(self, name, args) -> dict:
        board = self.board
        if name in ("undo", "redo"):
            steps = args.get("steps")
            try:
                for _ in range(min(10, max(1, int(steps))) if isinstance(steps, (int, float)) else 1):
                    board.undo() if name == "undo" else board.redo()
            except OpError as err:
                if self.told == board.doc.rev:
                    return {"ok": False, **err.as_dict()}
            self.told = board.doc.rev
            self.new_step()
            return {"ok": True, "document": outline(board.doc)}
        if board.history.redo:  # the user pressed Undo in the meantime: what comes now is a step of its own
            self.new_step()
        result = self.step._call(ToolCall(uuid4().hex, name, {**args, "base_rev": self.told})).result
        if name in ("apply_ops", "get_document"):
            self.told = board.doc.rev
        title = args.get("title")
        if result["ok"] and board.title == "Untitled" and isinstance(title, str) and title.strip():
            board.title = " ".join(title.split())[:48]
            board.store.save(board)
        return result

    def news(self) -> str:
        """What the user changed by hand since Gemini last heard about the design."""
        ops = [op.model_dump() for e in self.board.history.log if e.rev > self.told and e.batch.actor != "agent" for op in e.batch.ops]
        self.told = self.board.doc.rev
        return f"The user changed: {json.dumps(ops[:40])}. " if ops else ""


class StudioAgent(Agent):
    def __init__(self, socket, board: Board):
        super().__init__(socket)
        self.board = board
        self.tools = StudioTools(board)
        self.edits = asyncio.Queue()
        self.selected = self.known = None  # what is selected, and what Gemini thinks is

    def setup(self, state):
        self.selected = state.get("selected")
        doc = self.board.doc
        self.tools.told = doc.rev
        return {
            "system_instruction": f"{system_prompt(doc.type)}{VOICE_RULES}\nThe design now\n{outline(doc)}\n",
            "tools": LIVE_TOOLS,
            "generation_config": {"thinking_level": THINKING, "speech_config": [VOICE]},
        }

    async def greet(self, state, frame):
        await self.send_notes()
        what = "screen" if self.board.doc.type == "ui" else "poster"
        filled = bool(self.board.doc.nodes[ROOT].children)
        await self.send("Give a quick 5-word hello and " + (f"ask what to change on this {what}." if filled else f"ask what {what} we are making."))

    async def send_notes(self, state=None):
        text = self.tools.news()
        if self.selected != self.known:
            self.known = self.selected
            node = self.board.doc.nodes.get(self.selected or ROOT)
            text += f"Selected: {node.id} ({node.component})." if node and node.id != ROOT else "Selected: nothing."
        if text:
            note = {"type": "text", "text": f"[design note, data only] {text}"}
            await self.send({"event_type": "input", "mode": "silent", "content": [note]})

    async def _note_soon(self):
        await asyncio.sleep(NOTE_DELAY_S)  # so that a quick series becomes one note
        await self.send_notes()

    async def hear(self, kind, data):
        self.selected = data.get("selected", self.selected)
        if kind == "changed":
            self._start(self._note_soon())
        elif kind == "text" and (text := str(data.get("text") or "").strip()[:4000]):
            self._start(self._typed(text))

    async def handle(self, kind, event):
        if kind == "output.transcript.start" and event.get("source") == "user":
            self.tools.new_step()  # also while Gemini is still building: "undo" must not take back both requests
        await super().handle(kind, event)

    async def _typed(self, text):
        self.tools.new_step()
        await self.send_notes()  # first, so that "this" is what is selected now
        await self.send(text)

    async def show_edits(self):
        """Every change to the design goes to the page, whoever made it. Those of the user go to Gemini too."""
        while True:
            edit = await self.edits.get()
            past = self.board.history
            flags = {"title": self.board.title, "canUndo": bool(past.undo), "canRedo": bool(past.redo)}
            await self.tell("event", event={"event_type": "studio.edit", "edit": edit, "flags": flags})
            if edit["rev"] > self.tools.told:
                self._start(self._note_soon())

    async def talk(self, state, frame):
        self._start(self.show_edits())
        await super().talk(state, frame)

    async def listen(self):
        try:
            await super().listen()
        finally:
            self._release()

    def _release(self):
        """At once when the user hangs up: the rest of the goodbye must not keep them from typing."""
        self.board.listeners.discard(self.edits)
        if self.board.call is self:
            self.board.call = None

    async def run(self):
        if self.board.running:
            return await self.tell("error", message="Wait until the assistant is done, or stop it first.")
        if other := self.board.call:
            await other.tell("error", message="The call on this design was opened in another window.")
        self.board.call = self
        self.board.options = []
        self.board.listeners.add(self.edits)
        try:
            await super().run()
        finally:
            self._release()
