"""Plans a walkthrough: which boxes to visit, in which order, and what Gemini is asked at each stop."""

import re
from functools import cmp_to_key

from diagram import FLOATING, arrows_of, boxes_of, ends, to_text


def _clean(raw, limit=60) -> str:
    return re.sub(r"[\s\x00-\x1f\x7f]+", " ", to_text(raw)).replace('"', "'").strip()[:limit]


def _name(box) -> str:
    return _clean(to_text(box.get("text")).split("\n")[0])


def _reading_order(a, b):
    """Top to bottom, and left to right for boxes on about the same height."""
    return a["y"] - b["y"] if abs(a["y"] - b["y"]) > 16 else a["x"] - b["x"]


def _first(boxes):
    return sorted(boxes, key=cmp_to_key(_reading_order))[0]


def _story_order(boxes, edges) -> list[dict]:
    """Sources before targets, one branch at a time, each box once."""
    after = {b["id"]: [t for f, t in edges if f == b["id"]] for b in boxes}
    waits_for = {b["id"]: {f for f, t in edges if t == b["id"]} for b in boxes}
    left = {b["id"]: b for b in boxes}
    order = []
    while left:
        ready = lambda ids: [left[i] for i in ids if i in left and not waits_for[i]]
        # Go on from the latest box that leads somewhere, so the tour finishes a branch before the next one.
        branch = next((found for id in reversed(order) if (found := ready(after[id]))), None)
        # When only loops are left: enter where the story already is, or else at the top.
        reached = [b for id, b in left.items() if any(id in after[o] for o in order)]
        pick = _first(branch or ready(left) or reached or left.values())
        del left[pick["id"]]
        order.append(pick["id"])
        for id in after[pick["id"]]:
            waits_for[id].discard(pick["id"])
    return order


def plan_tour(elements, only=None) -> list[dict]:
    """Stops: {id, name, label, from: names, to: names, arrows: ids of arrows from boxes already visited}."""
    boxes = {b["id"]: b for b in boxes_of(elements)}
    edges = [(a["id"], *ends(a)) for a in arrows_of(elements)]
    edges = [(id, f, t) for id, f, t in edges if f in boxes and t in boxes and f != t]
    if only is not None:
        order = [i for i in only if i in boxes]
    else:
        linked = {i for _, f, t in edges for i in (f, t)}
        story = [b for id, b in boxes.items() if id in linked or (b["type"] not in FLOATING and _name(b))]
        order = _story_order(story or list(boxes.values()), [(f, t) for _, f, t in edges])

    names = lambda ids: list(dict.fromkeys(filter(None, (_name(boxes[i]) for i in ids))))[:5]
    stops, seen = [], set()
    for id in order:
        if not _name(boxes[id]):
            continue
        stops.append({
            "id": id,
            "name": _name(boxes[id]),
            "label": _clean(boxes[id].get("text")),
            "from": names(f for _, f, t in edges if t == id),
            "to": names(t for _, f, t in edges if f == id),
            "arrows": [arrow for arrow, f, t in edges if t == id and f in seen],
        })  # fmt: skip
        seen.add(id)
    return stops


def stop_message(stops, i) -> str:
    s = stops[i]
    came = f"Comes from: {', '.join(s['from'])}." if s["from"] else "Nothing leads into it."
    goes = f"Goes to: {', '.join(s['to'])}." if s["to"] else "Nothing follows it."
    return f'[tour] Box {i + 1} of {len(stops)}: "{s["label"] or s["name"]}". {came} {goes} One short sentence about what it does here.'
