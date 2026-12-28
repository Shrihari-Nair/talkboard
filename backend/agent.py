"""The conversation: one Agent per open voice call.

The browser sends the microphone and answers questions about the canvas. The agent passes the sound on to
Gemini, runs the tools Gemini asks for (tools.py), and sends Gemini's voice and events back to the browser.
"""

import asyncio
import base64
import json
import logging
import os
from functools import lru_cache
from itertools import count

from google import genai
from google.genai.interactions import APIWebSocketError
from starlette.websockets import WebSocketDisconnect

from diagram import summarize
from prompts import LIVE_TOOLS, build_system_instruction
from tools import ToolError, ToolRunner, board_text, describe_focus, focus_of
from tour import stop_message

VOICE = {"voice": "Fola", "language": "en-US"}
THINKING_LEVEL = "minimal"
START_TIMEOUT_S = 10
CANVAS_TIMEOUT_S = 10
COMPLETE_TIMEOUT_S = 1.5
HANG_UP_TIMEOUT_S = 5
MAX_RECONNECTS = 3

log = logging.getLogger("uvicorn.error")


def api_key() -> str:
    for name in ("GEMINI_API_KEY", "GOOGLE_API_KEY"):
        if value := (os.getenv(name) or "").strip():
            return value
    return ""


def live_model() -> str:
    return (os.getenv("EXCALIFLOW_LIVE_MODEL") or "").strip() or "gemini-live-1"


@lru_cache(maxsize=1)
def interactions():
    """The Gemini Live API. Cached: the SDK closes its connections once a client is collected."""
    if not api_key():
        raise RuntimeError("GEMINI_API_KEY is not configured. Add it to .env or your environment.")
    client = genai.Client(api_key=api_key(), vertexai=False, http_options={"api_version": "v1beta"})
    return client.aio.interactions


def explain(err) -> str:
    """The message, with the HTTP status when the SDK keeps that apart. The browser words it for people."""
    status = getattr(err, "status_code", None) or getattr(err, "http_status", None)
    text = str(err) or type(err).__name__
    return f"{status} {text}" if status and str(status) not in text else text


class Agent:
    def __init__(self, socket):
        self.socket = socket  # to the browser
        self.session = None  # to Gemini
        self.interaction_id = None
        self.online = asyncio.Event()  # set while the session can take messages
        self.tools = ToolRunner()
        self.tool_calls = asyncio.Queue()
        self.tour_stops = []
        self.sent_notes = {}
        self.board_lock = asyncio.Lock()  # one reader or editor of the board at a time
        self.request_ids = count(1)
        self.replies = {}  # request id -> future
        self.background = set()

    # ---- the browser ----

    async def tell(self, type, **fields):
        await self._to_browser(self.socket.send_json({"type": type, **fields}))

    async def _to_browser(self, sending):
        try:
            await sending
        except (RuntimeError, WebSocketDisconnect):
            pass  # the page is gone; listen() notices and ends the call

    async def call(self, op, **args):
        """Runs one of the operations in frontend/client/board-ops.mjs and returns what it answers."""
        id = next(self.request_ids)
        self.replies[id] = reply = asyncio.get_running_loop().create_future()
        await self.tell("call", id=id, op=op, args=args)
        try:
            return await asyncio.wait_for(reply, CANVAS_TIMEOUT_S)
        except TimeoutError:
            raise ToolError("The canvas did not answer") from None
        finally:
            del self.replies[id]

    async def listen(self):
        """Everything the browser sends, until it hangs up."""
        while True:
            message = await self.socket.receive()
            if message["type"] == "websocket.disconnect":
                return
            if sound := message.get("bytes"):
                await self.send({"event_type": "input.audio.append", "data": base64.b64encode(sound).decode()}, wait=False)
                continue
            data = json.loads(message["text"])
            if data["type"] == "stop":
                return
            await self.hear(data["type"], data)

    async def hear(self, kind, data):
        if kind == "reply":
            self._answer(data)
        elif kind == "changed":
            self._start(self.send_notes())
        elif kind == "frame":
            await self.send_frame(data["data"])
        elif kind == "tour_ask" and 0 <= data["at"] < len(self.tour_stops):
            self._start(self.send(stop_message(self.tour_stops, data["at"])))

    def _answer(self, data):
        reply = self.replies.get(data["id"])
        if reply is None or reply.done():
            return
        if error := data.get("error"):
            reply.set_exception(ToolError(error))
        else:
            reply.set_result(data.get("value"))

    def _start(self, work):
        """In the background: listen() must stay free to take the replies this work waits for."""
        task = asyncio.create_task(work)
        self.background.add(task)
        task.add_done_callback(self._finished)

    def _finished(self, task):
        self.background.discard(task)
        if not task.cancelled() and (err := task.exception()):
            log.warning("Live call: %s", explain(err))

    # ---- Gemini ----

    async def send(self, payload, wait=True) -> bool:
        """Text or an event. While reconnecting it waits, or with wait=False is dropped."""
        while wait or self.online.is_set():
            await self.online.wait()
            session = self.session
            try:
                await session.send(payload)
                return True
            except (APIWebSocketError, RuntimeError):  # this session is over; converse() opens the next one
                if self.session is session:
                    self.online.clear()
        return False

    async def send_frame(self, jpeg):
        await self.send({"event_type": "input.video.append", "mime_type": "image/jpeg", "data": jpeg}, wait=False)

    async def send_notes(self, state=None):
        """Keeps Gemini's idea of the board current without making it speak. Sends only what changed."""
        async with self.board_lock:
            state = state or await self.call("state")
            notes = {"board": board_text(state), "focus": describe_focus(state["elements"], focus_of(state), state["selected"])}
            for kind, text in notes.items():
                if self.sent_notes.get(kind) == text:
                    continue
                note = {"type": "text", "text": f"[board note, data only] {text}"}
                await self.send({"event_type": "input", "mode": "silent", "content": [note]})
                self.sent_notes[kind] = text

    async def connect(self):
        self.session = await interactions().connect(self.interaction_id)
        self.online.set()

    def setup(self, state) -> dict:
        """What Gemini is told and may do on this board."""
        return {
            "system_instruction": build_system_instruction(summarize(state["elements"]), state["studio"]),
            "tools": LIVE_TOOLS,
            "generation_config": {"thinking_level": THINKING_LEVEL, "speech_config": [VOICE]},
        }

    async def open(self, state):
        """Starts the call. The interaction costs money until it is ended, so its id is always kept."""
        creating = asyncio.ensure_future(
            interactions().create(
                model=live_model(),
                store=False,
                automatic_continuation=False,
                **self.setup(state),
            )
        )
        try:
            self.interaction_id = (await asyncio.shield(creating)).id
        except asyncio.CancelledError:  # hung up while it was being created
            self.interaction_id = (await creating).id
            raise
        await self.connect()

    async def greet(self, state, frame):
        has_board = bool(summarize(state["elements"])["nodes"])
        if has_board:
            await self.send_notes(state)
            if frame:
                await self.send_frame(frame)
        await self.send("Give a quick 5-word hello and " + ("mention you see my board." if has_board else "ask what we are sketching."))

    async def converse(self):
        """Everything Gemini sends, until the call is completed. Reconnects when the connection is lost."""
        failures = 0
        while True:
            lost = False
            try:
                if not self.online.is_set():
                    await self.connect()
                    await self.tell("reconnecting", on=False)
                async for event in self.session.receive():
                    event = event if isinstance(event, dict) else event.model_dump(mode="json", exclude_none=True)
                    kind = event["event_type"]
                    if kind == "interaction.requires_reconnection":
                        lost = True
                        break
                    if kind.startswith("output.transcript") or kind == "function_call":
                        failures = 0
                    await self.handle(kind, event)
                    if kind == "interaction.completed":
                        self.interaction_id = None
                        return
            except APIWebSocketError as err:
                log.warning("Connection to Gemini lost: %s", explain(err))
                lost = True
            if not lost:
                return
            self.online.clear()
            if self.session:
                await self.session.detach()
            failures += 1
            if failures > MAX_RECONNECTS:
                raise RuntimeError("Lost voice connection after multiple reconnect attempts.")
            await self.tell("reconnecting", on=True)
            await asyncio.sleep(min(2, failures * 0.4))

    async def handle(self, kind, event):
        if kind == "output.audio.append":
            await self._to_browser(self.socket.send_bytes(base64.b64decode(event["data"])))
            return
        if kind == "output.interrupted" or event.get("status") == "idle":
            self.tool_calls.put_nowait(None)  # in line, so it counts from after the calls before it
        if kind == "function_call":
            self.tool_calls.put_nowait(event)
            event = {"event_type": kind, "name": event["name"]}
        await self.tell("event", event=event)

    async def work(self):
        """Runs Gemini's tool calls, one after another. None in the queue means a new turn began."""
        while True:
            call = await self.tool_calls.get()
            if call is None:
                self.tools.new_turn()
                continue
            name = call["name"]
            async with self.board_lock:
                is_error, result = await self.tools.run(self, name, call.get("arguments"))
                # The result already describes the board, so don't send it again as a note.
                self.sent_notes["board"] = result.get("board") or self.sent_notes.get("board")
            await self.tell("tool_done", drew=not is_error and not result.get("repeat") and name != "walk_through")
            await self.send({"event_type": "function_result", "call_id": call["call_id"], "name": name, "is_error": is_error, "result": result})

    # ---- the call ----

    async def talk(self, state, frame):
        await self.open(state)
        await self.tell("live")
        async with asyncio.TaskGroup() as group:
            worker = group.create_task(self.work())
            greeting = group.create_task(self.greet(state, frame))
            await self.converse()
            worker.cancel()
            greeting.cancel()

    async def run(self):
        async with asyncio.timeout(START_TIMEOUT_S):
            start = await self.socket.receive_json()
        talking = asyncio.create_task(self.talk(start["state"], start.get("frame")))
        listening = asyncio.create_task(self.listen())
        try:
            await asyncio.wait({talking, listening}, return_when=asyncio.FIRST_COMPLETED)
            if not talking.done() and self.online.is_set():
                try:
                    await self.session.complete()  # converse() ends when Gemini confirms
                except (APIWebSocketError, RuntimeError):
                    pass
                await asyncio.wait({talking}, timeout=COMPLETE_TIMEOUT_S)
        finally:
            tasks = {talking, listening, *self.background}
            for task in tasks:
                task.cancel()
            await self.report(await asyncio.gather(*tasks, return_exceptions=True))
            await self.hang_up()

    async def report(self, results):
        """Tells the page what broke the call, if anything did."""
        for err in results:
            while isinstance(err, BaseExceptionGroup):
                err = err.exceptions[0]
            if isinstance(err, Exception) and not isinstance(err, WebSocketDisconnect):
                log.error("Live call ended: %s", explain(err))
                await self.tell("error", message=explain(err))
                return

    async def hang_up(self):
        """Ends an interaction that Gemini has not confirmed as completed, or it would stay open.

        This goes over its own connection: the REST call for it does not accept live interactions.
        """
        if not self.interaction_id:
            return
        try:
            async with asyncio.timeout(HANG_UP_TIMEOUT_S):
                if not self.online.is_set():
                    await self.connect()
                await self.session.cancel()
        except Exception as err:
            log.warning("Could not cancel interaction: %s", explain(err))
