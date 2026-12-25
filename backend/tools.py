"""Runs the agent's tool calls on the whiteboard, and describes the board back to Gemini.

The board itself lives in the browser. `board` is the way to it: `await board.call(op, **args)` runs one of
the operations in frontend/client/board-ops.mjs, and `board.tour_stops` holds the walkthrough Gemini is asked about.
"""

import json
import logging
import time

from diagram import Focus, arrows_of, bind_arrows, boxes_of, build_diagram, curve_type, describe_board, describe_problems, ends, find_boxes, low, to_text, update_diagram, zones_of  # fmt: skip
from tour import plan_tour, stop_message

log = logging.getLogger("uvicorn.error")
REPEAT_WINDOW_S = 6
APPLY_TRIES = 3


class ToolError(Exception):
    """Something Gemini should know went wrong. `extra` is added to its result."""

    def __init__(self, message, **extra):
        super().__init__(message)
        self.extra = extra


class Geometry:
    """Layout and arrow paths, worked out by the browser. See diagram.py."""

    def __init__(self, board):
        self.board = board

    async def layout(self, elements, direction, ids):
        return await self.board.call("layout", elements=elements, direction=direction, ids=ids)

    async def measure(self, elements, quick):
        return await self.board.call("measure", elements=elements, quick=quick)


def focus_of(state) -> Focus:
    return Focus(set(state["selected"]), state["pointer"])


def board_text(state) -> str:
    """Boxes, arrows, sides and problems, on one line."""
    return describe_board(state["elements"], set(state["selected"]), state["measured"])


def describe_focus(elements, focus, selected) -> str:
    """What "this" means right now."""
    by_id = {e["id"]: e for e in elements}
    box = lambda id: " ".join(to_text((by_id.get(id) or {}).get("text")).split())[:48] or "unlabeled box"

    def name(id):
        el = by_id.get(id)
        if not el:
            return None
        return "arrow " + "->".join(map(box, ends(el))) if el["type"] == "arrow" else box(id)

    names = ", ".join(filter(None, map(name, selected[:12])))
    return f"Selected: {names or 'nothing'}. Pointing at: {name(focus.pointer) or 'nothing'}."


async def board_now(board) -> dict:
    state = await board.call("state")
    return {"problems": describe_problems(state["elements"], state["measured"]), "board": board_text(state)}


async def edit_board(board, change):
    """Reads the board, lets `change(state)` work out (elements, options, outcome), and puts the result on the canvas.

    The user can drag a box in the meantime. The canvas then refuses, and the change is worked out again.
    `change` returns None for elements when there is nothing to put on the canvas.
    """
    for attempt in range(1, APPLY_TRIES + 1):
        elements, options, outcome = await change(await board.call("state"))
        if elements is None:
            return outcome
        # Someone who keeps dragging changes the board on every frame: the last try goes through regardless.
        if await board.call("apply", elements=elements, options=options, force=attempt == APPLY_TRIES):
            return outcome
    raise ToolError("The canvas did not accept the change")


async def sketch(board, args):
    if not args.get("boxes") or not isinstance(args["boxes"], list):
        raise ToolError("sketch_diagram requires at least one box")

    async def change(state):
        existing = [] if args.get("replace") else state["elements"]
        new = await build_diagram(Geometry(board), args, existing, state["studio"])
        if not new:
            raise ToolError("No valid boxes could be built")
        options = {"fit": True, "animateFit": True, "animateIds": [e["id"] for e in new], "recordHistory": True, "preserveSelection": bool(existing)}  # fmt: skip
        return [*existing, *new], options, (len(boxes_of(new)), not existing)

    count, replaced = await edit_board(board, change)
    if replaced and (curve := curve_type(args.get("arrow_curve"), None)):
        await board.call("control", settings={"arrow_curve": curve}, options={"silentToast": True})
    await board.call("say", text=f"Sketched {count} {'box' if count == 1 else 'boxes'}")
    return {"ok": True, "summary": f"Drew {count} boxes", **await board_now(board)}


async def update(board, args):
    async def change(state):
        edit = await update_diagram(Geometry(board), state["elements"], args, focus_of(state), state["studio"])
        options = {"fit": edit.boxes_changed, "animateFit": True, "animateIds": edit.added, "recordHistory": True, "preserveSelection": True}
        return edit.elements if edit.changed else None, options, edit

    edit = await edit_board(board, change)
    if edit.already_done:
        return {"ok": True, "changed": False, "summary": edit.summary, **await board_now(board)}
    if not edit.changed:
        raise ToolError(edit.summary, ok=False, **await board_now(board))
    await board.call("say", text=edit.summary)
    return {"ok": True, "summary": edit.summary, **await board_now(board)}


async def control(board, args):
    # "Export the video" right after a walkthrough means the walkthrough, not the canvas's four second loop.
    if low(args.get("export")) == "video" and (await board.call("state"))["tour"]["hasVideo"]:
        return await save_tour(board)
    tidy = low(args.get("action")) == "tidy"
    curve = curve_type(args.get("arrow_curve"), None)
    settings = {k: v for k, v in args.items() if not (tidy and k == "action")}
    if curve:
        settings["arrow_curve"] = curve

    applied, errors, in_history = [], [], False  # one voice command is one undo step
    if settings:
        res = await board.call("control", settings=settings) or {}
        applied += res.get("applied") or []
        errors += res.get("warnings") or []
        if not res.get("ok") and res.get("error"):
            errors.append(res["error"])
        in_history = bool(res.get("historyPushed"))

    if curve:

        async def recurve(state):
            arrows = arrows_of(state["elements"])
            for arrow in arrows:
                arrow["curveType"] = curve
            bind_arrows(state["elements"])
            return state["elements"] if arrows else None, {"fit": False, "recordHistory": not in_history, "preserveSelection": True}, bool(arrows)

        in_history = await edit_board(board, recurve) or in_history
    if tidy:
        if len(boxes_of((await board.call("state"))["elements"])) < 2:
            errors.append("Need at least 2 boxes to tidy layout")
        elif await board.call("tidy", options={"recordHistory": not in_history}):
            applied.append("Tidied layout")

    if not applied:
        raise ToolError("; ".join(errors) or "No studio setting changed")
    await board.call("say", text=" · ".join(applied))
    warnings = {"warnings": errors} if errors else {}
    return {"ok": True, "applied": applied, **warnings, "studio": (await board.call("state"))["studio"], **await board_now(board)}


async def pulse(board, args):
    target = to_text(args.get("from") or "all").strip()
    ids = ["all"]
    if target.lower() != "all":
        state = await board.call("state")
        ids = [n["id"] for n in find_boxes(target, state["elements"], focus_of(state))]
        if not ids and target.lower() in ("selected", "this", "selection"):
            ids = [a["id"] for a in arrows_of(state["elements"]) if a["id"] in state["selected"]]
    if not ids:
        raise ToolError(f'No matching box found for "{target}"')
    reason = to_text(args.get("reason"))
    out = await board.call("pulse", ids=ids, reason=reason)
    if not out["spawned"]:
        raise ToolError(f'No outgoing arrows from "{target}" to pulse', pulsed=[])
    await board.call("say", text=reason or ("Pulsed flow" if target.lower() == "all" else f"Pulsed {target}"))
    return {"ok": True, **out}


async def save_tour(board):
    saved = await board.call("tour_save_video")
    return {"ok": True, "summary": "Saved the video of the walkthrough that just ran" if saved else "The video is almost ready and saves itself in a moment"}


def boxes_named(refs, state) -> list[str]:
    """Boxes by name, or a whole zone by its name."""
    elements, ids = state["elements"], []
    story = [s["id"] for s in plan_tour(elements)]
    for ref in refs:
        zone = next((z for z in zones_of(elements) if low(z.get("text")) == low(ref)), None)
        if zone:
            ids += [id for id in story if id in (zone.get("memberIds") or [])]
        else:
            ids += [n["id"] for n in find_boxes(ref, elements, focus_of(state))]
    return list(dict.fromkeys(ids))


async def walk_through(board, args):
    state = await board.call("state")
    tour, video = state["tour"], bool(args.get("save_video"))
    if tour["active"]:
        if video:
            await board.call("tour_want_video")
        return {"ok": True, "note": "The walkthrough is already running. Only say the sentence for the current box."}
    if video and not args.get("resume") and tour["hasVideo"]:
        return await save_tour(board)

    summary, at = "Continuing the walkthrough", None
    if args.get("resume") and tour["paused"]:
        at = await board.call("tour_resume")
    if at is None:
        refs = [r for r in args["boxes"] if r] if isinstance(args.get("boxes"), list) else []
        only = boxes_named(refs, state) if refs else None
        if refs and not only:
            raise ToolError(f"No box called {', '.join(map(to_text, refs))}")
        stops = plan_tour(state["elements"], only)
        if not stops:
            raise ToolError("There is nothing on the board to walk through yet")
        board.tour_stops = stops
        summary = f"Walkthrough of {len(stops)} {'box' if len(stops) == 1 else 'boxes'} started"
        at = await board.call("tour_begin", stops=stops)
    result = {"ok": True, "summary": summary, "say_now": stop_message(board.tour_stops, at)}
    if video:
        can_film = await board.call("tour_want_video")
        result["note"] = (
            "The video saves itself when the walkthrough ends. Do not announce it now."
            if can_film
            else "This browser cannot make a video. Say so in a few words after the first sentence."
        )
    return result


TOOLS = {
    "sketch_diagram": sketch,
    "update_diagram": update,
    "control_canvas": control,
    "pulse_flow": pulse,
    "walk_through": walk_through,
}


async def run_tool(board, name, args) -> tuple[bool, dict]:
    """Runs one call. Returns (is_error, result). Results carry the board as it now is, so Gemini can be honest."""
    if name not in TOOLS:
        return True, {"error": f"Unknown tool: {name}"}
    try:
        return False, await TOOLS[name](board, args)
    except ToolError as err:
        return True, {"error": str(err), **err.extra}
    except Exception as err:
        log.exception("Tool %s failed", name)
        return True, {"error": str(err) or "Tool execution failed"}


def _unordered(value):
    if isinstance(value, list):
        return sorted(json.dumps(_unordered(v), sort_keys=True) for v in value)
    if isinstance(value, dict):
        return {k: _unordered(v) for k, v in value.items()}
    return value


def request_key(name, args) -> str | None:
    """What makes a call "the same request": the boxes it creates, or else everything it says."""
    if name not in ("sketch_diagram", "update_diagram") or not args:
        return None  # "undo twice" is two equal calls on purpose
    made = args.get("boxes") if name == "sketch_diagram" else args.get("add") if len(args) == 1 else None
    labels = [low(b.get("label")) if isinstance(b, dict) else "" for b in made] if isinstance(made, list) else []
    if labels and all(labels):
        return f"{name} {'|'.join(sorted(labels))}"
    return f"{name} {json.dumps(_unordered(args), sort_keys=True)}"


class ToolRunner:
    """Gemini often does the same thing twice in one turn: draws the diagram again, or moves a box "a bit" twice.

    One request happens once, so a repeat is not run. It gets the first answer again, with a word that it is done.
    Boxes that are meant to be equal arrive together in one call, so they are not affected.
    Call new_turn() whenever Gemini has finished or was interrupted: after that, the same words mean "again".
    """

    def __init__(self, now=time.monotonic):
        self.now = now
        self.done = {}

    def new_turn(self):
        self.done.clear()

    async def run(self, board, name, args) -> tuple[bool, dict]:
        args = args if isinstance(args, dict) else {}
        key = request_key(name, args)
        first = self.done.get(key)
        if first and self.now() - first["at"] < REPEAT_WINDOW_S:
            first["at"] = self.now()
            note = "Already done by your previous call. Do not call again, just tell the user."
            try:
                now = await board_now(board)
            except ToolError:
                now = {}  # it was done all the same
            return False, {**first["result"], **now, "repeat": True, "note": note}
        is_error, result = await run_tool(board, name, args)
        if key and not is_error:
            self.done[key] = {"at": self.now(), "result": result}
        return is_error, result
