"""One run of the agent: the user's words in, operation batches out. It can do nothing else."""

from uuid import uuid4

from pydantic import TypeAdapter, ValidationError

from ..adapters import agui
from ..engine.lint import lint
from ..engine.model import OpError
from ..engine.ops import Op, OpBatch, apply_batch, new_history
from ..storage import Board
from .client import LLMClient, ToolCall, ToolResult
from .prompt import outline, system_prompt, user_message

MAX_CALLS = 20
MAX_REFUSED = 3  # batches in a row

OPS = {
    "type": "array",
    "minItems": 1,
    "items": {
        "type": "object",
        "properties": {
            "op": {"type": "string", "enum": ["AddNode", "DeleteNode", "MoveNode", "SetProp", "UnsetProp", "SetTheme"]},
            "node": {
                "type": "object",
                "properties": {"id": {"type": "string"}, "component": {"type": "string"}, "props": {"type": "object", "additionalProperties": True}},
                "required": ["id", "component", "props"],
            },
            "parent_id": {"type": "string"},
            "index": {"type": "integer"},
            "node_id": {"type": "string"},
            "new_parent_id": {"type": "string"},
            "key": {"type": "string"},
            "value": {"anyOf": [{"type": "string"}, {"type": "integer"}, {"type": "boolean"}]},
            "theme": {"type": "string"},
        },
        "required": ["op"],
    },
}
NOTHING = {"type": "object", "properties": {}}
TOOLS = [
    {"name": "get_document", "description": "The current design and its revision.", "parameters": NOTHING},
    {
        "name": "apply_ops",
        "description": "Change the design. All operations are applied, or none.",
        "parameters": {"type": "object", "properties": {"base_rev": {"type": "integer"}, "ops": OPS}, "required": ["base_rev", "ops"]},
    },
    {"name": "lint", "description": "Current problems with the design.", "parameters": NOTHING},
    {
        "name": "show_options",
        "description": "Show the user 2 or 3 choices to click. Each has the operations that would be applied.",
        "parameters": {
            "type": "object",
            "properties": {
                "options": {
                    "type": "array",
                    "minItems": 2,
                    "maxItems": 3,
                    "items": {
                        "type": "object",
                        "properties": {"title": {"type": "string"}, "note": {"type": "string", "description": "One short sentence"}, "ops": OPS},
                        "required": ["title", "note", "ops"],
                    },
                }
            },
            "required": ["options"],
        },
    },
]
read_ops = TypeAdapter(list[Op]).validate_python


def _line_breaks(value):
    """Some models write a line break as a backslash and an n."""
    if isinstance(value, str):
        return value.replace("\\n", "\n")
    if isinstance(value, dict):
        return {k: _line_breaks(v) for k, v in value.items()}
    return [_line_breaks(v) for v in value] if isinstance(value, list) else value


def clean(ops) -> list:
    """Checks the form of the operations and says in one line what is wrong with it."""
    try:
        return read_ops(_line_breaks(ops))
    except ValidationError as err:
        first = err.errors()[0]
        index = first["loc"][0] if first["loc"] and isinstance(first["loc"][0], int) else None
        raise OpError("INVALID_OP", f"{'.'.join(map(str, first['loc'][1:]))}: {first['msg']}", index) from None


class Run:
    def __init__(self, board: Board, llm: LLMClient, run_id: str, emit):
        self.board, self.llm, self.run_id, self.emit = board, llm, run_id, emit
        self.calls = self.refused = 0

    async def start(self, text: str, selected: str | None, earlier: list[tuple[str, str]]):
        chat = self.llm.chat(system_prompt(self.board.doc.type), TOOLS, earlier)
        message = user_message(self.board.doc, selected, text)
        while message:
            results, said = [], None
            try:
                async for part in chat.send(message):
                    if isinstance(part, str):
                        if not said:
                            said = uuid4().hex
                            self.emit(agui.text_start(said))
                        self.emit(agui.text_content(said, part))
                        continue
                    if said:
                        self.emit(agui.text_end(said))
                        said = None
                    if stop := self._limit():
                        return self._say(stop)
                    results.append(self._call(part))
            finally:
                if said:
                    self.emit(agui.text_end(said))
            if self.refused >= MAX_REFUSED:
                return self._say("I could not make the last part work, so I stopped there. Everything that worked is still on the board.")
            message = results

    def _limit(self) -> str | None:
        self.calls += 1
        if self.calls > MAX_CALLS:
            return "This is as far as I get in one go. Everything so far is on the board: tell me what to do next."
        return None

    def _say(self, text: str):
        id = uuid4().hex
        for event in (agui.text_start(id), agui.text_content(id, text), agui.text_end(id)):
            self.emit(event)

    def _call(self, call: ToolCall) -> ToolResult:
        for event in agui.tool_call(call.id, call.name, call.args):
            self.emit(event)
        try:
            result = {"ok": True, **self._do(call)}
            if call.name in ("apply_ops", "show_options"):
                self.refused = 0
        except OpError as err:
            self.refused += 1
            result = {"ok": False, **err.as_dict(), "rev": self.board.doc.rev}
        self.emit(agui.tool_result(call.id, result))
        return ToolResult(call, result)

    def _do(self, call: ToolCall) -> dict:
        board, args = self.board, call.args
        if call.name == "get_document":
            return {"document": outline(board.doc)}
        if call.name == "lint":
            return {"problems": [i.model_dump(include={"rule", "node_id", "severity", "message"}) for i in lint(board.doc)]}
        if call.name == "show_options":
            board.options = [self._option(o) for o in (args.get("options") or [])[:3]]
            self.emit(agui.CustomEvent(name="options", value=len(board.options)))
            return {"shown": len(board.options)}
        if call.name != "apply_ops":
            raise OpError("UNKNOWN_TOOL", f"There is no tool {call.name}")
        ops, base = clean(args.get("ops")), args.get("base_rev")
        if not ops:
            raise OpError("INVALID_OP", "The batch has no operations")
        base = int(base) if isinstance(base, (int, float)) else -1
        board.apply(OpBatch(batch_id=uuid4().hex, base_rev=base, actor="agent", run_id=self.run_id, ops=ops))
        # The next batch starts from this revision, so the agent has to hear what the user did until here.
        theirs = [e for e in board.history.log if e.rev > base and e.batch.actor != "agent"]
        news = {"changed_by_user": [op.model_dump() for e in theirs for op in e.batch.ops][:40]} if theirs else {}
        return {"rev": board.doc.rev, **news}

    def _option(self, option: dict) -> dict:
        """An option is tried out on a copy, so that everything the user can click works."""
        ops = clean(option.get("ops"))
        if not ops:
            raise OpError("INVALID_OP", "An option has no operations")
        copy = new_history(self.board.doc.model_copy(deep=True))
        apply_batch(copy, OpBatch(batch_id=uuid4().hex, base_rev=copy.doc.rev, actor="agent", ops=ops))
        return {"title": str(option.get("title") or "Option")[:80], "note": str(option.get("note") or "")[:200], "ops": ops}
