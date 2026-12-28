"""Turns what happens to a design into AG-UI events."""

import json

from ag_ui.core import (
    BaseEvent,
    CustomEvent,
    StateDeltaEvent,
    TextMessageContentEvent,
    TextMessageEndEvent,
    TextMessageStartEvent,
    ToolCallArgsEvent,
    ToolCallEndEvent,
    ToolCallResultEvent,
    ToolCallStartEvent,
)


def view_event(rev: int, view: dict) -> CustomEvent:
    """How to draw this revision. It comes right before the patch that leads to it."""
    return CustomEvent(name="view", value={"rev": rev, **view})


def edit_events(edit: dict) -> list[BaseEvent]:
    return [view_event(edit["rev"], edit["view"]), StateDeltaEvent(delta=edit["patch"])]


def text_start(id: str) -> BaseEvent:
    return TextMessageStartEvent(message_id=id, role="assistant")


def text_content(id: str, text: str) -> BaseEvent:
    return TextMessageContentEvent(message_id=id, delta=text)


def text_end(id: str) -> BaseEvent:
    return TextMessageEndEvent(message_id=id)


def tool_call(id: str, name: str, args: dict) -> list[BaseEvent]:
    return [
        ToolCallStartEvent(tool_call_id=id, tool_call_name=name),
        ToolCallArgsEvent(tool_call_id=id, delta=json.dumps(args, ensure_ascii=False)),
        ToolCallEndEvent(tool_call_id=id),
    ]


def tool_result(id: str, result: dict) -> BaseEvent:
    return ToolCallResultEvent(message_id=f"{id}-result", tool_call_id=id, content=json.dumps(result, ensure_ascii=False))
