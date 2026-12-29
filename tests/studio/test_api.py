"""The studio over HTTP, with a scripted model."""

import json
from pathlib import Path
from uuid import uuid4

import jsonpatch
import jsonschema
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from referencing import Registry, Resource

from samples import UI, random_document
from studio.adapters import a2ui
from studio.api import create_router
from studio.engine.catalog import catalog
from studio.engine.lint import lint
from studio.llm.client import ToolCall
from studio.storage import Store

SCHEMAS = Path(__file__).parents[2] / "frontend/studio/node_modules/@a2ui/web_core/src/v1_0/schemas"
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 20


class Scripted:
    """Answers with the next step of a script: text, (tool, arguments), or a function to run in between."""

    def __init__(self):
        self.turns, self.heard = [], []

    def chat(self, system, tools, earlier):
        self.system, self.earlier = system, earlier
        return self

    async def send(self, message):
        self.heard.append(message)
        for step in self.turns.pop(0) if self.turns else ["Done."]:
            if callable(step):
                step = step()
            if isinstance(step, tuple):
                yield ToolCall(uuid4().hex, *step)
            elif step:
                yield step


class Studio:
    def __init__(self, folder):
        self.folder, self.llm = folder, Scripted()
        self.open()

    def open(self):
        app = FastAPI()
        self.store = Store(self.folder)
        app.include_router(create_router(lambda: "", lambda: self.llm, lambda: self.store))
        self.http = TestClient(app)

    def call(self, method, path, status=200, **kw):
        answer = self.http.request(method, f"/api/studio{path}", **kw)
        assert answer.status_code == status, answer.text
        return answer.json()

    def new(self, type="ui", template=None):
        self.id = self.call("POST", "/documents", json={"type": type, "template": template})["id"]
        return self.id

    @property
    def doc(self):
        return self.call("GET", f"/documents/{self.id}")["doc"]

    def ops(self, *ops, base=None, status=200):
        rev = self.doc["rev"] if base is None else base
        return self.call("POST", f"/documents/{self.id}/ops", status, json={"batch_id": uuid4().hex, "base_rev": rev, "actor": "user", "ops": list(ops)})

    def run(self, text, *turns, selected=None):
        self.llm.turns = list(turns)
        body = {"threadId": self.id, "runId": "run", "messages": [{"id": "1", "role": "user", "content": text}], "forwardedProps": {"selected": selected}}
        answer = self.http.post("/api/studio/agent", json=body)
        assert answer.status_code == 200, answer.text
        return [json.loads(line[6:]) for line in answer.text.splitlines() if line.startswith("data: ")]


def put(id, component="Text", parent="root", **props):
    return {"op": "AddNode", "parent_id": parent, "node": {"id": id, "component": component, "props": props}}


def prop(id, key, value):
    return {"op": "SetProp", "node_id": id, "key": key, "value": value}


@pytest.fixture
def studio(tmp_path):
    studio = Studio(tmp_path)
    studio.new()
    return studio


def test_edit_undo_reload(studio):
    old = studio.doc
    made = studio.ops(put("t", text="Hello"))
    assert jsonpatch.apply_patch(old, made["patch"]) == studio.doc and made["canUndo"]
    assert made["view"]["a2ui"][0]["updateComponents"]["components"][-1] == {"id": "t", "component": "Text", "text": "Hello"}
    studio.open()  # like a restart
    assert studio.doc["nodes"]["t"]["props"] == {"text": "Hello"}
    studio.call("POST", f"/documents/{studio.id}/undo")
    assert studio.doc["nodes"] == old["nodes"]
    studio.open()
    studio.call("POST", f"/documents/{studio.id}/redo")
    assert "t" in studio.doc["nodes"]


def test_refusals(studio):
    assert studio.ops(put("t", "Nope"), status=409)["code"] == "UNKNOWN_COMPONENT"
    studio.call("GET", "/documents/unknown", 404)
    studio.call("POST", f"/documents/{studio.id}/undo", 409)
    studio.call("POST", "/documents", 403, json={"type": "ui"}, headers={"origin": "https://evil.example"})
    studio.call("POST", "/assets", 415, content=b"<svg onload=alert(1)>")
    studio.call("GET", "/assets/..%2Fstudio.db", 404)


def test_lint_and_fix(studio):
    studio.ops(put("t", text="x", color="surface"))
    issue = studio.call("GET", f"/documents/{studio.id}/lint")[0]
    studio.call("POST", f"/documents/{studio.id}/fix", json={"rule": issue["rule"], "node_id": issue["node_id"]})
    assert studio.call("GET", f"/documents/{studio.id}/lint") == []


def test_poster_export_stands_on_its_own(studio):
    src = studio.call("POST", "/assets", content=PNG)["src"]
    studio.new("poster", "jazz")
    studio.ops(put("p", "Photo", src=src, alt="a"))
    svg = studio.call("POST", f"/documents/{studio.id}/export")["files"]["poster.svg"]
    assert "data:image/png;base64," in svg and "data:font/woff2;base64," in svg and "/api/" not in svg and "data-layer" not in svg
    assert studio.http.get(f"/api/studio/documents/{studio.id}/export.zip").content[:2] == b"PK"


def test_run_streams_every_batch(studio):
    user = lambda: studio.store.board(studio.id) and studio.ops(prop("b", "label", "Mine")) and None
    events = studio.run(
        "a login screen",
        ["Here it ", "comes.", ("apply_ops", {"base_rev": 0, "ops": [put("b", "Button", label="Go")]})],
        [user, ("apply_ops", {"base_rev": 1, "ops": [put("t")]})],
        [("apply_ops", {"base_rev": 1, "ops": [prop("b", "label", "Its")]})],
        ["Done."],
    )
    kinds = [e["type"] for e in events]
    assert kinds[0] == "RUN_STARTED" and kinds[2] == "STATE_SNAPSHOT" and kinds[-1] == "RUN_FINISHED"
    state = events[2]["snapshot"]
    for event in events:
        if event["type"] == "STATE_DELTA":
            rev = state["rev"]
            state = jsonpatch.apply_patch(state, event["delta"])
            assert state["rev"] == rev + 1
    assert state == studio.doc and state["rev"] == 3  # the run's two batches, and the user's
    assert state["nodes"]["b"]["props"]["label"] == "Mine"
    after_second, refused = studio.llm.heard[2][0].result, studio.llm.heard[3][0].result
    assert after_second["changed_by_user"][0]["value"] == "Mine" and refused["code"] == "USER_CHANGED"
    assert studio.call("GET", "/documents?type=ui")[0]["title"] == "a login screen"


def test_one_undo_takes_back_the_run(studio):
    studio.ops(put("mine"))
    before = studio.doc["nodes"]
    studio.run("more", *[[("apply_ops", {"base_rev": i + 1, "ops": [put(f"n{i}")]})] for i in range(4)])
    assert len(studio.doc["nodes"]) == 6
    studio.call("POST", f"/documents/{studio.id}/undo")
    assert studio.doc["nodes"] == before


def test_limits(studio):
    bad = [("apply_ops", {"base_rev": 1, "ops": [prop("gone", "text", "x")]})]
    events = studio.run("x", [("apply_ops", {"base_rev": 0, "ops": [put("good")]})], bad, bad, bad, bad)
    assert len(studio.llm.heard) == 4 and "good" in studio.doc["nodes"] and events[-1]["type"] == "RUN_FINISHED"
    events = studio.run("x", *[[("lint", {})]] * 30)
    assert sum(e["type"] == "TOOL_CALL_START" for e in events) == 20
    events = studio.run("x", [("apply_ops", {"ops": "nonsense"})], [("apply_ops", {"base_rev": 1, "ops": [{"op": "Explode"}]})])
    assert events[-1]["type"] == "RUN_FINISHED"


def test_failing_model_ends_the_run(studio):
    def fail():
        raise RuntimeError("secret detail")

    events = studio.run("x", [("apply_ops", {"base_rev": 0, "ops": [put("good")]})], [fail])
    assert events[-1]["type"] == "RUN_ERROR" and "secret" not in events[-1]["message"]
    assert "good" in studio.doc["nodes"] and studio.run("again")[-1]["type"] == "RUN_FINISHED"


def test_options(studio):
    studio.run("ideas?", [("show_options", {"options": [{"title": t, "note": "", "ops": [put(t)]} for t in ("calm", "loud")]})])
    assert "calm" not in studio.doc["nodes"]
    panel = studio.call("GET", f"/documents/{studio.id}/panel")["messages"]
    assert any(c["component"] == "OptionCard" for c in panel[-1]["updateComponents"]["components"])
    studio.call("POST", f"/documents/{studio.id}/options/1")
    assert "loud" in studio.doc["nodes"]


def validator():
    if not SCHEMAS.exists():
        pytest.skip("run npm ci in frontend/studio first")
    # Python has no \\p{...}: "a word that does not start with a digit" is the same thing
    load = lambda name: json.loads((SCHEMAS / name).read_text().replace(r"[\\p{XID_Start}_][\\p{XID_Continue}]*", r"[^\\W\\d]\\w*"))
    registry = Registry().with_resources([(s["$id"], Resource.from_contents(s)) for s in (load("agent_to_renderer.json"), load("common_types.json"))])
    return jsonschema.Draft202012Validator(load("agent_to_renderer.json"), registry=registry)


def test_messages_follow_the_a2ui_schema():
    check = validator()
    with pytest.raises(jsonschema.ValidationError):
        check.validate({"version": "0.9", "createSurface": {"surfaceId": "x"}})
    docs = [make() for make in UI.values()] + [random_document(i, "poster") for i in range(6)]
    for old, new in zip(docs, docs[1:]):
        issues, options = lint(new)[:5], [{"title": "a", "note": "b", "ops": []}]
        messages = a2ui.canvas_messages(None, new) + a2ui.canvas_messages(old, new)
        for node in new.nodes:
            messages += a2ui.panel_messages(new, node, issues, options, True) + a2ui.panel_messages(new, node, issues, [], False)
        for message in messages:
            check.validate(message)


@pytest.mark.parametrize("type", ["ui", "poster"])
def test_every_prop_has_a_control(type):
    for seed in range(8):
        doc = random_document(seed, type)
        for node in doc.nodes.values():
            parts = a2ui.panel_messages(doc, node.id, [], [], True)[0]["createSurface"]["components"]
            keys = {p["action"]["event"]["context"].get("key") for p in parts if "action" in p}
            specs = catalog(type).component(node.component)["props"]
            assert {k for k, s in specs.items() if node.id == "root" or not s.get("root")} <= keys
