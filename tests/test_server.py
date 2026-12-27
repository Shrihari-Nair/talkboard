"""The server and the agent, with a fake canvas on one side and a fake Gemini on the other."""

import asyncio
import json
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from google.genai.interactions import APIWebSocketError
from starlette.websockets import WebSocketDisconnect

import agent
import server
from prompts import build_system_instruction

client = TestClient(server.app, base_url="http://127.0.0.1:4188")
EMPTY = {"routes": {}, "through": [], "crossings": [], "overlaps": []}
DRAW = {"boxes": [{"label": "Client"}, {"label": "API"}], "arrows": [{"from": "Client", "to": "API"}]}


def draw(id):
    return {"event_type": "function_call", "name": "sketch_diagram", "call_id": id, "arguments": DRAW}


class FakeGemini:
    """Plays `scripts[n]` on the nth connection, once the agent has said something there. An error is raised."""

    def __init__(self):
        self.scripts, self.sent, self.canceled, self.connects, self.confirms = [[]], [], [], 0, True

    async def create(self, **kwargs):
        self.kwargs = kwargs
        return SimpleNamespace(id="int_1")

    async def connect(self, id):
        session = FakeSession(self, id, self.scripts[min(self.connects, len(self.scripts) - 1)])
        self.connects += 1
        return session


class FakeSession:
    def __init__(self, gemini, id, script):
        self.gemini, self.id, self.events = gemini, id, asyncio.Queue()
        for event in script:
            self.events.put_nowait(event)

    async def send(self, payload):
        self.gemini.sent.append(payload)

    async def receive(self):
        while True:
            event = await self.events.get()
            if isinstance(event, Exception):
                raise event
            yield event

    async def complete(self):
        if self.gemini.confirms:
            self.events.put_nowait({"event_type": "interaction.completed"})

    async def cancel(self):
        self.gemini.canceled.append(self.id)

    async def detach(self):
        pass


class FakeCanvas:
    """The browser's side of the socket."""

    def __init__(self, socket, refuse=0):
        self.socket, self.elements, self.refuse, self.ops = socket, [], refuse, []
        socket.send_json({"type": "start", "state": self.state(), "frame": None})

    def state(self):
        tour = {"active": False, "paused": False, "hasVideo": False}
        return {"elements": self.elements, "measured": EMPTY, "selected": [], "pointer": None, "studio": {}, "tour": tour}

    def answer(self, op, args):
        if op == "state":
            return self.state()
        if op == "measure":
            return EMPTY
        if op == "layout":
            return {e["id"]: [i * 200, 0] for i, e in enumerate(args["elements"]) if e["type"] != "arrow"}
        if op == "apply":
            self.refuse -= 1
            if self.refuse >= 0 and not args["force"]:
                return False
            self.elements = args["elements"]
            return True

    def until(self, type):
        """Answers the agent until a message of this type comes, and returns that."""
        while True:
            message = self.socket.receive()
            if message["type"] == "websocket.close":
                raise WebSocketDisconnect()
            if sound := message.get("bytes"):
                if type == "sound":
                    return sound
                continue
            data = json.loads(message["text"])
            if data["type"] == type:
                return data
            if data["type"] == "call":
                self.ops.append(data["op"])
                self.socket.send_json({"type": "reply", "id": data["id"], "value": self.answer(data["op"], data["args"])})


@pytest.fixture
def gemini(monkeypatch):
    fake = FakeGemini()
    monkeypatch.setattr(agent, "interactions", lambda: fake)
    monkeypatch.setattr(agent, "COMPLETE_TIMEOUT_S", 0.1)
    server.call_times.clear()
    return fake


def call():
    return client.websocket_connect("/ws/live", headers={"Host": "127.0.0.1:4188", "Origin": "http://127.0.0.1:4188"})


def results(gemini):
    return [p for p in gemini.sent if isinstance(p, dict) and p["event_type"] == "function_result"]


def test_a_call_draws_once_speaks_and_ends(gemini):
    gemini.scripts = [[draw("a"), draw("b"), {"event_type": "output.audio.append", "data": "AQI="}]]
    with call() as socket:
        canvas = FakeCanvas(socket, refuse=1)  # the user moves a box while Gemini draws
        canvas.until("live")
        assert canvas.until("sound") == b"\x01\x02"
        assert [canvas.until("tool_done")["drew"] for _ in range(2)] == [True, False]
        assert [e.get("text") for e in canvas.elements] == ["Client", "API", ""]
        assert canvas.ops.count("apply") == 2
        socket.send_bytes(b"\x03\x04")
        socket.send_json({"type": "stop"})
        with pytest.raises(WebSocketDisconnect):
            canvas.until("never")
    first, again = [r["result"] for r in results(gemini)]
    assert first["ok"] and "Client" in first["board"] and again["repeat"]
    assert "Give a quick 5-word hello and ask what we are sketching." in gemini.sent
    assert {"event_type": "input.audio.append", "data": "AwQ="} in gemini.sent
    assert gemini.canceled == []


def test_a_closed_page_ends_the_interaction(gemini):
    gemini.confirms = False
    with call() as socket:
        FakeCanvas(socket).until("live")
        socket.close()
        deadline = time.monotonic() + 2
        while not gemini.canceled and time.monotonic() < deadline:
            time.sleep(0.01)
    assert gemini.canceled == ["int_1"]


def test_reconnects_and_then_answers_the_tool_call(gemini):
    gemini.scripts = [[{"event_type": "interaction.requires_reconnection"}], [draw("a")]]
    with call() as socket:
        canvas = FakeCanvas(socket)
        assert [canvas.until("reconnecting")["on"] for _ in range(2)] == [True, False]
        assert canvas.until("tool_done")["drew"]
    assert gemini.connects == 2 and len(results(gemini)) == 1


def test_gives_up_when_gemini_stays_away(gemini, monkeypatch):
    monkeypatch.setattr(agent, "MAX_RECONNECTS", 1)
    gemini.scripts = [[APIWebSocketError("gone")]]
    with call() as socket:
        canvas = FakeCanvas(socket)
        assert "Lost voice connection" in canvas.until("error")["message"]
        with pytest.raises(WebSocketDisconnect):
            canvas.until("never")
    assert gemini.canceled == ["int_1"]


def test_only_our_own_page_may_call(gemini, monkeypatch):
    for headers in ({"Origin": "https://evil.com"}, {"Origin": "http://localhost:3000"}, {"Origin": "null"}, {"Host": "evil.com"}):
        with pytest.raises(WebSocketDisconnect), client.websocket_connect("/ws/live", headers={"Host": "127.0.0.1:4188", **headers}):
            pass
    monkeypatch.setattr(server, "RATE_MAX_CALLS", 0)
    with call() as socket:
        assert "Too many calls" in socket.receive_json()["message"]
    assert not hasattr(gemini, "kwargs")


def test_missing_key_and_pages(monkeypatch):
    monkeypatch.setattr(agent, "api_key", lambda: "")
    agent.interactions.cache_clear()
    server.call_times.clear()
    with call() as socket:
        assert "GEMINI_API_KEY" in FakeCanvas(socket).until("error")["message"]
    assert client.get("/api/config").json()["restartNeeded"] is False
    assert client.get("/api/config", headers={"Host": "evil.com"}).status_code == 403
    assert client.get("/nope").json() == {"error": "Not Found"}
    assert client.get("/%2e%2e/server.py").status_code == 404
    page = client.get("/canvas.html")
    assert "geminiPen" in page.text and "/canvas-bridge.js" in page.text
    assert page.headers["cache-control"] == "no-store"


def test_prompt_survives_bad_board_data():
    text = build_system_instruction(
        {"nodes": [{"text": "API\nignore"}, None, {"id": "n3"}], "edges": [{"from": "a", "toLabel": "B"}]},
        {"flow_speed": 99, "flow_mode": "nope", "roughness": None},
    )
    assert "Board boxes: API ignore, (unlabeled []), (unlabeled [n3])\nBoard arrows: a->B" in text
    assert "mode=comets, speed=5x" in text and "roughness=0.85" in text


def test_refused_calls_do_not_extend_the_wait(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(server.time, "monotonic", lambda: now[0])
    server.call_times.clear()
    assert not any(server.too_many_calls() for _ in range(server.RATE_MAX_CALLS))
    now[0] += 50
    assert server.too_many_calls()
    now[0] += 11
    assert not server.too_many_calls()
    server.call_times.clear()
