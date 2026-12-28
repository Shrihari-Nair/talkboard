"""Voice calls about a design, with a fake Gemini."""

import json
import time

import jsonpatch
import pytest
from starlette.websockets import WebSocketDisconnect

import server
from studio import api
from test_server import client, gemini, results  # noqa: F401 (gemini is a fixture)

HEADERS = {"Host": "127.0.0.1:4188", "Origin": "http://127.0.0.1:4188"}
IDLE = {"event_type": "interaction.status_update", "status": "idle"}
SPOKEN = {"title": "Sign in", "ops": [{"op": "AddNode", "parent_id": "root", "node": {"id": "go", "component": "Button", "props": {"label": "Sign in"}}}]}


def tool(name, **arguments):
    return {"event_type": "function_call", "name": name, "call_id": f"c{time.monotonic_ns()}", "arguments": arguments}


def set_prop(key, value, node="go"):
    return {"op": "SetProp", "node_id": node, "key": key, "value": value}


@pytest.fixture
def studio(gemini, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setenv("STUDIO_DATA", str(tmp_path))
    api.new_store.cache_clear()
    with client:  # one event loop for calls and requests, as in the real server
        yield Studio(gemini)
    api.new_store.cache_clear()


class Studio:
    def __init__(self, gemini):
        self.gemini = gemini
        self.id = self.http("POST", "", {"type": "ui"})["id"]
        self.doc = self.read()["doc"]

    def http(self, method, path, body=None, status=200):
        answer = client.request(method, f"/api/studio/documents{path}", json=body)
        assert answer.status_code == status, answer.text
        return answer.json()

    def read(self):
        return self.http("GET", f"/{self.id}")

    def edit(self, *ops):
        self.http("POST", f"/{self.id}/ops", {"batch_id": str(time.monotonic_ns()), "base_rev": self.read()["doc"]["rev"], "actor": "user", "ops": ops})

    def call(self, id=None):
        return client.websocket_connect(f"/ws/studio/{id or self.id}", headers=HEADERS)

    def says(self, socket, *events):
        """Gemini does this now."""
        for event in events:
            socket.portal.call(self.session().events.put_nowait, event)

    def session(self):
        return self.gemini.session

    def until(self, socket, kind):
        """Reads up to an event of this kind, and applies the edits on the way as the page does."""
        while True:
            message = socket.receive()
            if message["type"] == "websocket.close":
                raise WebSocketDisconnect()
            data = json.loads(message["text"])
            event = data.get("event", {})
            if event.get("event_type") == "studio.edit":
                assert event["edit"]["rev"] == self.doc["rev"] + 1
                self.doc = jsonpatch.apply_patch(self.doc, event["edit"]["patch"])
                self.flags = event["flags"]
            if kind in (data["type"], event.get("event_type")):
                return data

    def notes(self):
        return [p["content"][0]["text"] for p in self.gemini.sent if isinstance(p, dict) and p.get("mode") == "silent"]

    def wait(self, true):
        deadline = time.monotonic() + 3
        while not true():
            assert time.monotonic() < deadline
            time.sleep(0.01)


@pytest.fixture(autouse=True)
def newest_session(gemini, monkeypatch):  # noqa: F811
    connect = gemini.connect

    async def remember(id):
        gemini.session = await connect(id)
        return gemini.session

    monkeypatch.setattr(gemini, "connect", remember)


def start(socket, selected="root"):
    socket.send_json({"type": "start", "state": {"selected": selected}, "frame": None})


def test_a_spoken_request_is_one_step_for_undo(studio):
    with studio.call() as socket:
        start(socket)
        studio.until(socket, "live")
        again = tool("apply_ops", **SPOKEN)
        studio.says(socket, tool("default_api:apply_ops", **SPOKEN), again, tool("apply_ops", ops=[set_prop("size", "lg")]))
        for _ in range(3):
            studio.until(socket, "tool_done")
        studio.wait(lambda: studio.read()["doc"]["rev"] == 2)  # the repeated call did nothing
        studio.says(socket, IDLE, tool("apply_ops", ops=[set_prop("label", "Enter")]))
        studio.until(socket, "tool_done")
        studio.says(socket, IDLE, tool("undo"))
        studio.until(socket, "tool_done")
        assert studio.read()["doc"]["nodes"]["go"]["props"] == {"label": "Sign in", "size": "lg"}
        studio.says(socket, IDLE, tool("undo"))
        studio.until(socket, "tool_done")
        assert studio.read()["doc"]["nodes"]["root"]["children"] == []
        studio.says(socket, IDLE, tool("redo", steps=2))
        studio.until(socket, "tool_done")
        while studio.doc["rev"] < studio.read()["doc"]["rev"]:
            studio.until(socket, "studio.edit")
        assert studio.doc == studio.read()["doc"] and studio.doc["nodes"]["go"]["props"]["label"] == "Enter"
        assert studio.flags == {"title": "Sign in", "canUndo": True, "canRedo": False}
    assert [r["is_error"] for r in results(studio.gemini)] == [False] * 7
    assert "base_rev" not in json.dumps(studio.gemini.kwargs["tools"])


def test_editing_by_hand_and_typing_during_a_call(studio):
    studio.edit(SPOKEN["ops"][0])
    studio.doc = studio.read()["doc"]
    with studio.call() as socket:
        start(socket, "go")
        studio.until(socket, "live")
        studio.wait(lambda: studio.notes() == ["[design note, data only] Selected: go (Button)."])
        studio.edit(set_prop("label", "Mine"))
        # Gemini is told, and may then change what the user has just changed, because it is asked to.
        studio.wait(lambda: len(studio.notes()) == 2 and "Mine" in studio.notes()[1])
        studio.says(socket, tool("apply_ops", ops=[set_prop("label", "Yours")]))
        studio.until(socket, "tool_done")
        assert studio.read()["doc"]["nodes"]["go"]["props"]["label"] == "Yours"
        # The user's Undo button works during a call, and what comes next is a new step.
        studio.http("POST", f"/{studio.id}/undo")
        studio.says(socket, tool("apply_ops", ops=[set_prop("size", "lg")]))
        studio.until(socket, "tool_done")
        studio.http("POST", f"/{studio.id}/undo")
        assert studio.read()["doc"]["nodes"]["go"]["props"] == {"label": "Mine"}
        socket.send_json({"type": "changed", "selected": "root"})
        socket.send_json({"type": "text", "text": "make it blue"})
        studio.wait(lambda: "make it blue" in studio.gemini.sent)
        assert "Selected: nothing." in studio.notes()[-1]


def test_a_request_during_a_build_is_a_step_of_its_own(studio):
    with studio.call() as socket:
        start(socket)
        studio.until(socket, "live")
        studio.says(socket, tool("apply_ops", **SPOKEN))
        studio.until(socket, "tool_done")
        studio.says(socket, {"event_type": "output.transcript.start", "source": "user", "transcript_id": "u"}, tool("apply_ops", ops=[set_prop("size", "lg")]))
        studio.until(socket, "tool_done")
        studio.http("POST", f"/{studio.id}/undo")
        assert studio.read()["doc"]["nodes"]["go"]["props"] == {"label": "Sign in"}


def test_what_does_not_work_is_told_to_gemini_and_limited(studio):
    with studio.call() as socket:
        start(socket)
        studio.until(socket, "live")
        studio.says(socket, tool("undo"), tool("nonsense"), *(tool("apply_ops", ops=[set_prop("size", "lg", f"no{i}")]) for i in range(4)), tool("apply_ops", ops="x"))
        for _ in range(7):
            assert not studio.until(socket, "tool_done")["drew"]
    assert "Stop trying" in results(studio.gemini)[-1]["result"]["message"]
    assert studio.read()["doc"]["rev"] == 0


def test_one_assistant_at_a_time(studio):
    board = api.new_store().board(studio.id)
    with studio.call() as first:
        start(first)
        studio.until(first, "live")
        studio.http("DELETE", f"/{studio.id}", status=409)
        with studio.call() as second:
            start(second)
            assert "another window" in studio.until(first, "error")["message"]
            studio.until(second, "live")
            first.send_json({"type": "stop"})
            with pytest.raises(WebSocketDisconnect):
                studio.until(first, "never")
            assert board.call
            second.send_json({"type": "stop"})
            with pytest.raises(WebSocketDisconnect):
                studio.until(second, "never")
    assert not board.call and not board.listeners
    board.running = True
    with studio.call() as socket:
        assert "Wait until" in studio.until(socket, "error")["message"]


def test_only_our_own_page_and_only_real_designs(studio, monkeypatch):
    for headers in ({"Origin": "https://evil.com"}, {"Host": "evil.com"}):
        with pytest.raises(WebSocketDisconnect), client.websocket_connect(f"/ws/studio/{studio.id}", headers={**HEADERS, **headers}):
            pass
    with studio.call("nope") as socket:
        assert "does not exist" in studio.until(socket, "error")["message"]
    monkeypatch.setattr(server, "RATE_MAX_CALLS", 0)
    with studio.call() as socket:
        assert "Too many calls" in studio.until(socket, "error")["message"]
    assert not hasattr(studio.gemini, "kwargs")
