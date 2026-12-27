"""The diagram engine behind the agent's tools: builds and edits whiteboard elements.

Elements are plain dicts in ExcaliFlow's format, so fields this code does not know survive.
Layout and arrow paths are worked out in the browser, which needs that maths for hand drawing too.
`geo` is how this code asks for them:

    await geo.layout(elements, direction, ids)  -> {box id: [x, y]}
    await geo.measure(elements, quick)          -> {routes: {arrow id: {outSide, inSide, key, turns, len}},
                                                    through, crossings, overlaps}
"""

import json
import math
import re
from dataclasses import dataclass, field, replace

BOX_TYPES = {"rectangle", "ellipse", "diamond", "sticky", "text"}
FLOATING = {"sticky", "text"}  # people overlap these on purpose
FONTS = {"hand", "sans", "code"}
FILLS = {"solid", "hachure", "cross-hatch", "none"}
STROKE_STYLES = {"solid", "dashed", "dotted"}
CURVES = {"curved", "elbow", "straight"}
PALETTE = ["#0070f3", "#7928ca", "#10b981", "#06b6d4", "#f59e0b", "#ef4444", "#171717"]
COLORS = {
    "blue": "#0070f3", "purple": "#7928ca", "violet": "#7928ca", "green": "#10b981", "emerald": "#10b981",
    "cyan": "#06b6d4", "teal": "#06b6d4", "amber": "#f59e0b", "orange": "#f59e0b", "yellow": "#f59e0b",
    "red": "#ef4444", "crimson": "#ef4444", "black": "#171717", "dark": "#171717", "gray": "#171717", "grey": "#171717",
}  # fmt: skip
NODE_ALIASES = {
    "circle": "ellipse", "oval": "ellipse", "db": "ellipse", "database": "ellipse", "decision": "diamond",
    "rhombus": "diamond", "gateway": "diamond", "note": "sticky", "callout": "sticky", "label": "text",
}  # fmt: skip
CURVE_ALIASES = {"orthogonal": "elbow", "step": "elbow", "right-angle": "elbow", "line": "straight", "direct": "straight"}
FONT_SIZES = {"s": 13, "small": 13, "m": 15, "medium": 15, "l": 19, "large": 19, "xl": 24, "huge": 24}
STROKE_WIDTHS = {"thin": 1.5, "light": 1.5, "medium": 2.2, "bold": 2.2, "normal": 2.2, "heavy": 3.6, "thick": 3.6}
ROUGHNESS = {
    "clean": 0, "architectural": 0, "crisp": 0, "sketch": 0.85, "artist": 0.85, "normal": 0.85,
    "rough": 1.75, "cartoon": 1.75, "sloppy": 1.75,
}  # fmt: skip
ZONE_PAD_X, ZONE_PAD_TOP, ZONE_PAD_BOTTOM = 28, 32, 20
BOARD_TEXT_MAX_CHARS = 7500
MIN_BOX_GAP = 40
SMALL_NUDGE = 60
SIDES = ["top", "right", "bottom", "left"]

# ---------------------------------------------------------------- small helpers


def to_text(raw) -> str:
    """Whatever the model sent, as text. None and other empty values become ''."""
    if raw is None or raw is False:
        return ""
    if raw is True:
        return "true"
    if isinstance(raw, float) and raw.is_integer():
        return str(int(raw))
    return str(raw)


def low(raw) -> str:
    return to_text(raw).strip().lower()


def rnd(x) -> int:
    """Rounds halves up, like the browser does, so both sides agree on positions."""
    return math.floor(x + 0.5)


def number(raw) -> float | None:
    if isinstance(raw, bool):
        return None
    if isinstance(raw, str) and not re.fullmatch(r"\s*[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?\s*", raw, re.I):
        return None
    try:
        value = float(raw)
    except (TypeError, ValueError, OverflowError):
        return None
    return value if math.isfinite(value) else None


def as_list(raw) -> list:
    return raw if isinstance(raw, list) else []


def dicts(raw) -> list[dict]:
    return [item for item in as_list(raw) if isinstance(item, dict)]


def clamp(value, lowest, highest):
    return max(lowest, min(highest, value))


def make_seed(text: str) -> int:
    h = 2166136261
    data = (text or "el").encode("utf-16-le")
    for i in range(0, len(data), 2):
        h = ((h ^ int.from_bytes(data[i : i + 2], "little")) * 16777619) & 0xFFFFFFFF
    signed = h - (1 << 32) if h >= 1 << 31 else h
    return abs(signed) % 2147483647 or 1337


def is_box(el) -> bool:
    return bool(el) and el.get("type") in BOX_TYPES


def boxes_of(elements) -> list[dict]:
    return [e for e in elements if is_box(e)]


def arrows_of(elements) -> list[dict]:
    return [e for e in elements if e and e.get("type") == "arrow"]


def zones_of(elements) -> list[dict]:
    return [e for e in elements if e and e.get("type") == "zone"]


def width(el):
    return el.get("width") or 160


def height(el):
    return el.get("height") or 70


def mid_x(el):
    return el["x"] + width(el) / 2


def mid_y(el):
    return el["y"] + height(el) / 2


def ends(arrow) -> tuple:
    return (arrow.get("startBinding") or {}).get("elementId"), (arrow.get("endBinding") or {}).get("elementId")


def first_line(el) -> str:
    return to_text((el or {}).get("text") or (el or {}).get("id") or "").split("\n")[0]


def touch(el):
    el["versionNonce"] = (el.get("versionNonce") or 1) + 1


def arrows_between(elements, from_id, to_id) -> list[dict]:
    return [a for a in arrows_of(elements) if ends(a) == (from_id, to_id)]


# ---------------------------------------------------------------- what the model may say for a setting


def node_type(raw, fallback="rectangle"):
    t = low(raw)
    return t if t in BOX_TYPES else NODE_ALIASES.get(t, fallback)


def color(raw, fallback="#0070f3"):
    s = low(raw)
    if not re.fullmatch(r"#[0-9a-f]{6}", s):
        return COLORS.get(s, fallback)
    rgb = lambda h: [int(h[i : i + 2], 16) for i in (1, 3, 5)]
    return min(PALETTE, key=lambda p: sum((a - b) ** 2 for a, b in zip(rgb(s), rgb(p))))


def font_family(raw, fallback=None):
    s = low(raw)
    return s if s in FONTS else "sans" if s == "normal" else fallback


def fill_style(raw, fallback=None):
    return low(raw) if low(raw) in FILLS else fallback


def font_size(raw):
    if isinstance(raw, (int, float)) and number(raw) is not None:
        return clamp(rnd(raw), 10, 48)
    s = low(raw)
    if s in FONT_SIZES:
        return FONT_SIZES[s]
    n = number(s.removesuffix("px"))
    return min(48, rnd(n)) if n is not None and n >= 10 else None


def stroke_width(raw):
    if isinstance(raw, (int, float)) and number(raw) is not None:
        return clamp(raw, 1, 6)
    s = low(raw)
    n = STROKE_WIDTHS.get(s, number(s))
    return clamp(n, 1, 6) if n is not None and n > 0 else None


def roughness(raw):
    if isinstance(raw, (int, float)) and number(raw) is not None:
        return clamp(raw, 0, 3)
    s = low(raw)
    n = ROUGHNESS.get(s, number(s))
    return clamp(n, 0, 3) if n is not None and n >= 0 else None


def curve_type(raw, fallback="curved"):
    s = low(raw)
    return s if s in CURVES else CURVE_ALIASES.get(s, fallback)


def stroke_style(raw, fallback="solid"):
    s = low(raw)
    return s if s in STROKE_STYLES else "dashed" if s == "stream" else fallback


def or_default(value, default):
    return default if value is None else value


# ---------------------------------------------------------------- making elements


def estimate_size(kind, text, size=16) -> tuple[int, int]:
    scale = max(0.8, (number(size) or 16) / 16)
    lines = [line.strip() for line in to_text(text or "Node").split("\n") if line.strip()]
    longest = max([6, *map(len, lines)])
    count = max(1, len(lines))
    if kind == "diamond":
        return clamp(rnd((longest * 10 + 56) * scale), 150, 320), max(92, rnd((count * 24 + 48) * scale))
    if kind == "ellipse":
        return clamp(rnd((longest * 9.5 + 52) * scale), 156, 320), max(76, rnd((count * 22 + 38) * scale))
    return clamp(rnd((longest * 9.2 + 42) * scale), 148, 340), max(66, rnd((count * 22 + 32) * scale))


def slug(label, fallback="node") -> str:
    clean = re.sub(r"[^a-z0-9]+", "_", to_text(label).lower().split("\n")[0]).strip("_")[:28]
    return clean or fallback


def unique_id(wanted, used: set) -> str:
    candidate, n = wanted, 2
    while candidate in used:
        candidate, n = f"{wanted}_{n}", n + 1
    used.add(candidate)
    return candidate


def make_box(id, text, *, kind=None, x=0, y=0, size=None, color_name=None, fallback_color="#0070f3", rough=0.42, spec=None):
    spec = spec or {}
    kind = node_type(kind)
    letters = font_size(spec.get("font_size") or spec.get("fontSize")) or 16
    w, h = size or estimate_size(kind, text, letters)
    return {
        "id": id,
        "type": kind,
        "x": rnd(x),
        "y": rnd(y),
        "width": w,
        "height": h,
        "text": to_text(text).strip()[:80],
        "strokeColor": color(color_name, fallback_color),
        "fillStyle": fill_style(spec.get("fill"), "solid"),
        "fontFamily": font_family(spec.get("font"), "hand"),
        "fontSize": letters,
        "roughness": or_default(roughness(spec.get("roughness")), rough),
        "strokeWidth": stroke_width(spec.get("stroke_width") or spec.get("strokeWidth")) or 2,
        "strokeStyle": stroke_style(spec.get("stroke_style") or spec.get("strokeStyle")),
        "seed": make_seed(id),
        "versionNonce": 1,
        "flowEnabled": True,
    }


def side_of(angle) -> str:
    deg = math.degrees(angle)
    if -45 <= deg <= 45:
        return "right"
    if 45 < deg < 135:
        return "bottom"
    if -135 < deg < -45:
        return "top"
    return "left"


def arrow_ends(a, b) -> dict:
    """Points an arrow at its boxes. `auto` tells the router these sides are not a user's choice."""
    ax, ay, bx, by = mid_x(a), mid_y(a), mid_x(b), mid_y(b)
    out, into = math.atan2(by - ay, bx - ax), math.atan2(ay - by, ax - bx)
    end = lambda el, angle: {"elementId": el["id"], "focusAngle": angle, "side": side_of(angle), "gap": 5, "auto": True}
    return {"x": rnd(ax), "y": rnd(ay), "x2": rnd(bx), "y2": rnd(by), "startBinding": end(a, out), "endBinding": end(b, into)}


def make_arrow(id, a, b, *, color_name=None, style=None, curve=None, rough=0.42, flow=True):
    return {
        "id": id,
        "type": "arrow",
        **arrow_ends(a, b),
        "text": "",
        "strokeColor": color(color_name, a.get("strokeColor") or "#0070f3"),
        "strokeWidth": 2,
        "strokeStyle": stroke_style(style),
        "roughness": or_default(roughness(rough), 0.42),
        "curveType": curve_type(curve),
        "curveOffset": 0,
        "flowEnabled": flow is not False,
        "seed": make_seed(id),
        "versionNonce": 1,
    }


def zone_bounds(members) -> dict:
    left, top = min(m["x"] for m in members), min(m["y"] for m in members)
    right, bottom = max(m["x"] + width(m) for m in members), max(m["y"] + height(m) for m in members)
    return {
        "x": rnd(left - ZONE_PAD_X),
        "y": rnd(top - ZONE_PAD_TOP),
        "width": rnd(right - left + ZONE_PAD_X * 2),
        "height": rnd(bottom - top + ZONE_PAD_TOP + ZONE_PAD_BOTTOM),
    }


def make_zone(id, label, members, color_name=None):
    return {
        "id": id,
        "type": "zone",
        "memberIds": [m["id"] for m in members],
        **zone_bounds(members),
        "text": to_text(label or "Layer").strip()[:48],
        "strokeColor": color(color_name, members[0].get("strokeColor") or "#0070f3"),
        "fillStyle": "solid",
        "strokeWidth": 1.5,
        "strokeStyle": "dashed",
        "roughness": 0,
        "seed": make_seed(id),
        "versionNonce": 1,
        "flowEnabled": False,
    }


# ---------------------------------------------------------------- finding what the user means

SELECTED = {"selected", "selection"}
POINTED = {
    "this", "that", "it", "these", "those", "this one", "that one", "this box", "that box",
    "these boxes", "those boxes", "pointed", "pointer",
}  # fmt: skip
ALL = {"all", "everything", "all boxes"}
UNLABELED = {"unlabeled", "empty", "blank", "empty box", "blank box", "unlabeled box"}
PLACES = {
    **dict.fromkeys(["last", "latest", "last box", "last added"], lambda nodes: nodes[-1]),
    **dict.fromkeys(["leftmost", "leftmost box"], lambda nodes: min(nodes, key=lambda n: n["x"])),
    **dict.fromkeys(["rightmost", "rightmost box"], lambda nodes: max(nodes, key=lambda n: n["x"] + width(n))),
    **dict.fromkeys(["top", "topmost", "top box"], lambda nodes: min(nodes, key=lambda n: n["y"])),
    **dict.fromkeys(["bottom", "bottommost", "bottom box"], lambda nodes: max(nodes, key=lambda n: n["y"] + height(n))),
}
# Words that may surround a label without naming another box: "the red API box" is the box "API".
FILLER = {"the", "a", "an", "my", "our", "this", "that", "box", "node", "shape", "step", "one", "called", "named", *COLORS}
ORDINALS = {"first": 0, "1st": 0, "second": 1, "2nd": 1, "third": 2, "3rd": 2, "fourth": 3, "4th": 3, "last": -1}


@dataclass
class Focus:
    """What the user has selected, and the element under the pointer."""

    selected: set = field(default_factory=set)
    pointer: str | None = None
    renamed: dict = field(default_factory=dict)  # old label -> box id, for the rest of the request that renamed it


class Id(str):
    """The id of a box we already found, as opposed to words that may name one."""


def find_boxes(ref, elements, focus: Focus = Focus(), strict=False) -> list[dict]:
    """strict: "Refund Database" is not the box "Database". For what must not hit the wrong box."""
    if isinstance(ref, Id):
        return [n for n in boxes_of(elements) if n["id"] == ref]
    target = to_text(ref).strip()
    name = target.lower()
    nodes = boxes_of(elements)
    if not name or not nodes:
        return []
    text = lambda n: to_text(n.get("text")).lower()
    line = lambda n: text(n).split("\n")[0].strip()
    first = lambda test: next(([n] for n in nodes if test(n)), None)

    if name in SELECTED:
        return [n for n in nodes if n["id"] in focus.selected]
    if name in UNLABELED:
        return [n for n in nodes if not text(n).strip()][-1:]
    if name in ALL:
        return nodes
    if name in POINTED and not any(text(n) == name for n in nodes):
        return [n for n in nodes if n["id"] in focus.selected] or [n for n in nodes if n["id"] == focus.pointer]

    # An id comes from the first label and stays when the box is renamed, so labels go first and an old name
    # does not count. describe_board shows ids only for boxes that their label does not tell apart.
    labels = [text(n).strip() for n in nodes]
    known_by_id = lambda n: labels.count(text(n).strip()) > 1 or not text(n).strip() or n["id"].startswith(slug(n.get("text")))
    found = (
        first(lambda n: text(n) == name)
        or first(lambda n: line(n) == name)
        or first(lambda n: n["id"].lower() == name and known_by_id(n))
        or first(lambda n: n["id"] == focus.renamed.get(name))
    )
    if found:
        return found
    if name in PLACES:
        return [PLACES[name](nodes)]

    if m := re.match(r"(first|1st|second|2nd|third|3rd|fourth|4th|last)\s+(.+)$", name, re.S):
        query, index = m[2].strip(), ORDINALS[m[1]]
        if matches := [n for n in nodes if query in text(n)]:
            return matches[index:][:1]  # nothing when there is no second one

    if found := first(lambda n: name in text(n)):
        return found
    # "the API box" names the box "API": the longest label that appears in the words wins.
    named = [n for n in nodes if len(line(n)) >= 2 and re.search(rf"\b{re.escape(line(n))}\b", name, re.A)]
    if strict:
        words = lambda s: set(re.findall(r"\w+", s))
        named = [n for n in named if words(name) - words(text(n)) <= FILLER]
    return [max(named, key=lambda n: len(line(n)))] if named else []


def find_box(ref, elements, focus: Focus = Focus()) -> dict | None:
    return next(iter(find_boxes(ref, elements, focus)), None)


def find_each(refs, elements, focus: Focus = Focus()) -> list[dict]:
    return list({n["id"]: n for ref in as_list(refs) for n in find_boxes(ref, elements, focus)}.values())


def find_zone(ref, elements) -> dict | None:
    target = low(ref)
    if not target:
        return None
    zones = zones_of(elements)
    text = lambda z: to_text(z.get("text")).lower()
    for test in (lambda z: z["id"].lower() == target, lambda z: text(z) == target, lambda z: target in text(z)):
        if found := next(filter(test, zones), None):
            return found
    return None


def find_arrows(spec, elements, focus: Focus) -> list[dict]:
    """Arrows named by from and to, by either end, or by target "all" / "selected" / "this"."""
    arrows = arrows_of(elements)
    key = low(spec.get("target"))
    if key == "all":
        return arrows
    if key == "selected" or key in POINTED or key in ("this arrow", "that arrow"):
        picked = [a for a in arrows if a["id"] in focus.selected]
        if picked or key == "selected":
            return picked
        if pointed := [a for a in arrows if a["id"] == focus.pointer]:
            return pointed
        # Pointing at a box while talking about arrows means that box's arrows.
        near = {n["id"] for n in find_boxes("this", elements, focus)}
        return [a for a in arrows if near & set(ends(a))]
    a = find_box(spec.get("from"), elements, focus)
    b = find_box(spec.get("to"), elements, focus)
    if (spec.get("from") and not a) or (spec.get("to") and not b) or not (a or b):
        return []
    return [w for w in arrows if (not a or ends(w)[0] == a["id"]) and (not b or ends(w)[1] == b["id"])]


# ---------------------------------------------------------------- layout


def infer_direction(nodes, arrows=()) -> str:
    if len(nodes) < 2:
        return "LR"
    by_id = {n["id"]: n for n in nodes}
    right = down = far_x = far_y = 0
    for arrow in arrows:
        a, b = (by_id.get(i) for i in ends(arrow))
        if not a or not b or a is b:
            continue
        dx, dy = mid_x(b) - mid_x(a), mid_y(b) - mid_y(a)
        # Long arrows count no more than one step, so the way back to the start of a row can't outweigh the row.
        right += clamp(dx, -200, 200)
        down += clamp(dy, -200, 200)
        far_x += abs(dx)
        far_y += abs(dy)
    if max(right, down) > 40:
        return "TB" if down > right else "LR"
    if far_x > 10 or far_y > 10:
        return "TB" if far_y > far_x else "LR"
    wide = max(n["x"] + width(n) for n in nodes) - min(n["x"] for n in nodes)
    tall = max(n["y"] + height(n) for n in nodes) - min(n["y"] for n in nodes)
    return "TB" if tall > wide * 1.15 else "LR"


async def lay_out(geo, elements, direction, ids=None):
    """Arranges boxes along the flow. With `ids`, only those move, and they stay around where they were."""
    places = await geo.layout(elements, direction, None if ids is None else sorted(ids))
    for n in boxes_of(elements):
        if n["id"] in places:
            n["x"], n["y"] = places[n["id"]]


def linked_ids(seeds, elements) -> set:
    """Everything linked to these boxes, by arrows or by sharing a zone."""
    links = [ends(a) for a in arrows_of(elements)]
    for z in zones_of(elements):
        members = z.get("memberIds") or []
        links += [(members[0], other) for other in members[1:]]
    seen, queue = set(), [s for s in seeds if s]
    while queue:
        at = queue.pop()
        if at in seen:
            continue
        seen.add(at)
        queue += [b if a == at else a for a, b in links if a and b and at in (a, b)]
    return seen


def bind_arrows(elements, moved=None, clear_pins=False):
    """Points every bound arrow at its boxes and clears old bends.

    moved: when given, arrows between boxes that did not move keep the bend and sides the user gave them.
    clear_pins: also forget sides asked for by voice, because a fresh layout makes them meaningless.
    """
    nodes = {n["id"]: n for n in boxes_of(elements)}
    for arrow in arrows_of(elements):
        a, b = (nodes.get(i) for i in ends(arrow))
        if not a or not b or a is b:
            continue
        start, end = arrow["startBinding"], arrow["endBinding"]
        old_router = start.get("lockSide") or end.get("lockSide")
        if moved is not None and a["id"] not in moved and b["id"] not in moved and not old_router:
            continue
        pins = (None, None) if clear_pins else (start.get("pin"), end.get("pin"))
        arrow.update(arrow_ends(a, b), curveType=curve_type(arrow.get("curveType")), curveOffset=0)
        set_pins(arrow, *pins)
        touch(arrow)


def refit_zones(elements):
    """Fits zones around their boxes and drops zones whose boxes are gone."""
    nodes = {n["id"]: n for n in boxes_of(elements)}
    for zone in reversed(zones_of(elements)):
        if isinstance(zone.get("memberIds"), list):
            members = [nodes[i] for i in zone["memberIds"] if i in nodes]
            if not members:
                remove(elements, zone)
                continue
        else:
            # A zone from another file does not list its boxes: they are the ones inside it.
            x, y = zone.get("x") or 0, zone.get("y") or 0
            w, h = zone.get("width") or 0, zone.get("height") or 0
            members = [n for n in nodes.values() if x <= mid_x(n) <= x + w and y <= mid_y(n) <= y + h]
            if not members:
                continue
        zone["memberIds"] = [m["id"] for m in members]
        zone.update(zone_bounds(members))
        touch(zone)


def index_of(elements, el) -> int:
    return next(i for i, e in enumerate(elements) if e is el)


def remove(elements, el):
    del elements[index_of(elements, el)]


def make_room(elements, keep=frozenset()):
    """Pushes boxes apart until arrows can pass between them. `keep` stay put when possible."""
    boxes = [b for b in boxes_of(elements) if b["type"] not in FLOATING]
    inside = lambda a, b: (
        a["x"] <= b["x"] and a["y"] <= b["y"]
        and a["x"] + a["width"] >= b["x"] + b["width"] and a["y"] + a["height"] >= b["y"] + b["height"]
    )  # fmt: skip
    for turn in range(200):
        moved = False
        for i, a in enumerate(boxes):
            for b in boxes[i + 1 :]:
                if inside(a, b) or inside(b, a):
                    continue
                dx = b["x"] + b["width"] / 2 - (a["x"] + a["width"] / 2)
                dy = b["y"] + b["height"] / 2 - (a["y"] + a["height"] / 2)
                need_x = (a["width"] + b["width"]) / 2 + MIN_BOX_GAP - abs(dx)
                need_y = (a["height"] + b["height"]) / 2 + MIN_BOX_GAP - abs(dy)
                if need_x <= 0.5 or need_y <= 0.5:
                    continue
                axis, gap = ("x", dx) if need_x < need_y else ("y", dy)
                need, sign = min(need_x, need_y), 1 if gap >= 0 else -1
                # A box caught between two kept ones would bounce forever, so eventually everything gives a little.
                keep_a, keep_b = (turn < 30 and n["id"] in keep for n in (a, b))
                share = 0.5 if keep_a == keep_b else 0 if keep_a else 1
                a[axis] = rnd(a[axis] - sign * need * share)
                b[axis] = rnd(b[axis] + sign * need * (1 - share))
                moved = True
        if not moved:
            return


def free_slot(x, y, w, h, others, offsets) -> tuple[int, int]:
    pad = 24
    for ox, oy in offsets:
        cx, cy = rnd(x + ox), rnd(y + oy)
        if not any(
            cx - pad < n["x"] + width(n) and cx + w + pad > n["x"] and cy - pad < n["y"] + height(n) and cy + h + pad > n["y"]
            for n in others
        ):
            return cx, cy
    return rnd(x), rnd(y)


def beside(anchor, w, h, direction, gap) -> tuple[int, int]:
    side = to_text(direction or "right").lower()
    if side in ("above", "top", "up"):
        return rnd(anchor["x"] + (width(anchor) - w) / 2), rnd(anchor["y"] - h - gap)
    if side in ("below", "bottom", "down"):
        return rnd(anchor["x"] + (width(anchor) - w) / 2), rnd(anchor["y"] + height(anchor) + gap)
    if side == "left":
        return rnd(anchor["x"] - w - gap), rnd(anchor["y"] + (height(anchor) - h) / 2)
    return rnd(anchor["x"] + width(anchor) + gap), rnd(anchor["y"] + (height(anchor) - h) / 2)


# ---------------------------------------------------------------- describing the board to the model


def summarize(elements) -> dict:
    nodes = [
        {"id": e["id"], "text": to_text(e.get("text")).replace("\n", " / ").strip(), "type": e["type"], "color": e.get("strokeColor") or "#0070f3"}
        for e in boxes_of(elements)
    ]
    names = {n["id"]: n["text"] for n in nodes}
    edges = [
        {"id": e["id"], "from": a, "fromLabel": names.get(a) or a or "?", "to": b, "toLabel": names.get(b) or b or "?"}
        for e in arrows_of(elements)
        for a, b in [ends(e)]
    ]
    return {"nodes": nodes, "edges": edges, "zones": [{"id": z["id"], "text": to_text(z.get("text")).strip()} for z in zones_of(elements)]}


def one_line(raw, limit) -> str:
    """Labels are whatever people typed: kept on one line, so they cannot pose as part of a note."""
    return re.sub(r"[\s\x00-\x1f\x7f]+", " ", to_text(raw)).strip()[:limit]


def describe_board(elements, selected, measured) -> str:
    s = summarize(elements)
    if not s["nodes"]:
        return "Empty board"
    by_id = {e["id"]: e for e in elements if e}
    texts = [n["text"].lower() for n in s["nodes"]]

    def listed(items, limit, show):
        extra = [f"(+{len(items) - limit} more)"] if len(items) > limit else []
        return ", ".join([show(i) for i in items[:limit]] + extra)

    def box(n):
        tag = f" [{n['id']}]" if not n["text"] or texts.count(n["text"].lower()) > 1 else ""
        el = by_id[n["id"]]
        chosen = " *selected*" if n["id"] in selected else ""
        return f"{one_line(n['text'], 48) or '(unlabeled box)'}{tag} ({rnd(mid_x(el))},{rnd(mid_y(el))}){chosen}"

    def edge(e):
        g = measured["routes"].get(e["id"]) or {}
        sides = f" ({g['outSide']} to {g['inSide']})" if g.get("outSide") else ""
        return f"{one_line(e['fromLabel'], 32)}->{one_line(e['toLabel'], 32)}{sides}"

    parts = [f"Boxes (center x right, y down): {listed(s['nodes'], 60, box)}"]
    if s["edges"]:
        parts.append(f"Arrows (side it leaves to side it enters): {listed(s['edges'], 80, edge)}")
    if s["zones"]:
        parts.append(f"Zones: {listed(s['zones'], 20, lambda z: one_line(z['text'], 32))}")
    problems = f"Problems: {describe_problems(elements, measured)}"
    out, room = " | ".join(parts), BOARD_TEXT_MAX_CHARS - len(problems) - 3
    return f"{out if len(out) <= room else out[: room - 16] + ' ... (truncated)'} | {problems}"


def describe_problems(elements, measured) -> str:
    """ "none", or a short list a person could act on."""
    by_id = {e["id"]: e for e in elements if e}
    box = lambda i: re.sub(r"\s+", " ", first_line(by_id.get(i)))[:32] or "unlabeled box"
    arrow = lambda i: "->".join(box(end) for end in ends(by_id[i]))
    found = [
        *(f"{arrow(a)} goes through {box(b)}" for a, b in measured["through"]),
        *(f"{arrow(a)} crosses {arrow(b)}" for a, b in measured["crossings"]),
        *(f"{box(a)} overlaps {box(b)}" for a, b in measured["overlaps"]),
    ]
    return "; ".join(found[:8]) + (f"; +{len(found) - 8} more" if len(found) > 8 else "") or "none"


# ---------------------------------------------------------------- sketch_diagram


async def build_diagram(geo, spec, existing=(), studio=None) -> list[dict]:
    """New elements for a whole diagram. With `existing`, they are placed below what is there."""
    studio = studio or {}
    rough = or_default(roughness(studio.get("roughness")), 0.42)
    used = {e["id"] for e in existing if e.get("id")}
    nodes = []
    for i, raw in enumerate(dicts(spec.get("boxes"))):
        label = to_text(raw.get("text") or raw.get("label") or raw.get("id") or f"Node {i + 1}").strip()
        id = unique_id(to_text(raw.get("id")) or slug(label, f"n_{i + 1}"), used)
        nodes.append(make_box(id, label, kind=raw.get("type"), color_name=raw.get("color"), fallback_color=PALETTE[i % len(PALETTE)], rough=rough, spec=raw))  # fmt: skip
    if not nodes:
        return []

    arrows = []
    for raw in dicts(spec.get("arrows")):
        a, b = find_box(raw.get("from"), nodes), find_box(raw.get("to"), nodes)
        if not a or not b or a is b:
            continue
        id = unique_id(to_text(raw.get("id")) or f"edge_{a['id']}_{b['id']}", used)
        curve = raw.get("curve") or curve_type(spec.get("arrow_curve") or studio.get("arrow_curve"))
        arrows.append(make_arrow(id, a, b, color_name=raw.get("color"), style=raw.get("style") or raw.get("strokeStyle"), curve=curve, rough=rough, flow=raw.get("flowEnabled")))  # fmt: skip

    zones = []
    for i, raw in enumerate(dicts(spec.get("zones"))):
        if members := find_each(raw.get("boxes"), nodes):
            zones.append(make_zone(unique_id(slug(raw.get("label"), f"zone_{i + 1}"), used), raw.get("label"), members, raw.get("color")))

    elements = [*zones, *nodes, *arrows]
    await lay_out(geo, elements, "TB" if to_text(spec.get("direction")).strip().upper() == "TB" else "LR")
    if there := boxes_of(existing):
        dx = rnd(min(n["x"] for n in there) - min(n["x"] for n in nodes))
        dy = rnd(max(n["y"] + height(n) for n in there) + 96 - min(n["y"] for n in nodes))
        for n in nodes:
            n["x"] += dx
            n["y"] += dy
    refit_zones(elements)
    bind_arrows(elements)
    return elements


# ---------------------------------------------------------------- update_diagram


@dataclass
class Edit:
    """One update_diagram call in progress."""

    geo: object
    elements: list
    focus: Focus
    rough: float
    curve: str
    used: set
    direction: str
    added: list = field(default_factory=list)
    placed: set = field(default_factory=set)
    beside: dict = field(default_factory=dict)  # new box -> the box it was put next to
    done: list = field(default_factory=list)
    reasons: list = field(default_factory=list)
    already: list = field(default_factory=list)
    boxes_changed: bool = False
    arrows_changed: bool = False

    def find(self, ref):
        return find_box(ref, self.elements, self.focus)

    def find_all(self, ref):
        return find_boxes(ref, self.elements, self.focus)

    @property
    def changed(self) -> bool:
        return bool(self.done)

    @property
    def already_done(self) -> bool:
        return not self.done and bool(self.already)

    @property
    def summary(self) -> str:
        if self.done or self.already:
            return " · ".join([*self.done, *self.already, *self.reasons])
        return "; ".join(self.reasons) or "No matching boxes or arrows found"


async def update_diagram(geo, current, args, focus: Focus = Focus(), studio=None) -> Edit:
    studio = studio or {}
    elements = json.loads(json.dumps(current))
    nodes, arrows = boxes_of(elements), arrows_of(elements)
    curves = [curve_type(a["curveType"]) for a in arrows if a.get("curveType")]
    ctx = Edit(
        geo=geo,
        elements=elements,
        focus=replace(focus, renamed={}),
        rough=or_default(roughness(studio.get("roughness")), 0.42),
        curve=max(dict.fromkeys(curves), key=curves.count) if curves else curve_type(studio.get("arrow_curve")),
        used={e["id"] for e in elements if e.get("id")},
        direction=infer_direction(nodes, arrows),
    )
    place = lambda n: (n["x"], n["y"], n.get("width"), n.get("height"))
    before = {n["id"]: place(n) for n in nodes}
    moves = dicts(args.get("move"))
    align = args.get("align") if isinstance(args.get("align"), dict) else None

    remove_items(ctx, as_list(args.get("remove")))
    rename_boxes(ctx, dicts(args.get("rename")))
    link, unlink, loose = add_boxes(ctx, as_list(args.get("add")), dicts(args.get("connect")), dicts(args.get("disconnect")))
    duplicate_boxes(ctx, dicts(args.get("duplicate")))
    change_links(ctx, unlink, link, dicts(args.get("flip_arrows")))
    style_boxes(ctx, dicts(args.get("style")))
    style_arrows(ctx, dicts(args.get("style_arrows")))

    refit_zones(elements)  # settles who belongs to which zone before boxes move
    touched = change_zones(ctx, as_list(args.get("remove_zones")), dicts(args.get("update_zones")), as_list(args.get("add_zones")))
    refit_zones(elements)
    # A new box next to a zone's box belongs in there too. One that merely lands in a zone makes it rearrange.
    for id, neighbour in ctx.beside.items():
        for zone in zones_of(elements):
            if any(n["id"] == id for n in strangers_in(zone, elements)):
                if neighbour in (zone.get("memberIds") or []):
                    zone["memberIds"].append(id)
                else:
                    touched.append(zone)
    refit_zones(elements)

    crowded = [z for z in touched if strangers_in(z, elements)]
    arrange = [*loose, *(i for z in crowded for i in [*(z.get("memberIds") or []), *(n["id"] for n in strangers_in(z, elements))])]
    if arrange and not moves and not align:
        if crowded and not loose:
            ctx.done.append("Moved boxes so the zone holds only its own")
        await lay_out(geo, elements, ctx.direction, linked_ids(arrange, elements))
        ctx.boxes_changed = True

    move_boxes(ctx, moves)
    align_boxes(ctx, align)
    layer_boxes(ctx, dicts(args.get("layer")))

    if ctx.boxes_changed:
        make_room(elements, ctx.placed | set(ctx.added))
    refit_zones(elements)
    if ctx.boxes_changed or ctx.arrows_changed:
        bind_arrows(elements, moved={n["id"] for n in boxes_of(elements) if before.get(n["id"]) != place(n)})
    await route_arrows(ctx, dicts(args.get("route_arrows")))
    return ctx


def remove_items(ctx, refs):
    gone = {}
    for ref in refs:
        key = low(ref)
        this = key in (*POINTED, "this arrow", "that arrow") and not any(low(n.get("text")) == key for n in boxes_of(ctx.elements))
        if this or key in SELECTED:  # anything can be selected or pointed at, not only boxes
            targets = [e for e in ctx.elements if e["id"] in ctx.focus.selected]
            if this and not targets:
                targets = [e for e in ctx.elements if e["id"] == ctx.focus.pointer]
        else:
            targets = find_boxes(ref, ctx.elements, ctx.focus, strict=True)
        for el in targets:
            if el["id"] not in gone:
                gone[el["id"]] = el
                ctx.done.append(f"Removed {first_line(el) if is_box(el) else el['type']}")
    if not gone:
        return
    kept = []
    for el in ctx.elements:
        is_arrow = el["type"] == "arrow"
        if el["id"] in gone or (is_arrow and gone.keys() & set(ends(el))):
            ctx.arrows_changed |= is_arrow
            ctx.boxes_changed |= is_box(el)
        else:
            kept.append(el)
    ctx.elements[:] = kept


def text_size(node) -> tuple[int, int]:
    return estimate_size(node["type"], node.get("text"), node.get("fontSize"))


def new_height(old, fitted, needed):
    """A box as tall as its text follows the text. One that was made taller by hand stays that tall."""
    return needed if old <= fitted else max(old, needed)


def resize(ctx, node, fitted):
    """fitted: the height the text needed before the change."""
    w, h = text_size(node)
    old = (node.get("width") or 0, node.get("height") or 0)
    node["width"], node["height"] = max(old[0], w), new_height(old[1], fitted, h)
    ctx.boxes_changed |= (node["width"], node["height"]) != old


def rename_boxes(ctx, items):
    for item in items:
        if not item.get("target") or "label" not in item:
            continue
        for node in ctx.find_all(item["target"]):
            fitted = text_size(node)[1]
            ctx.focus.renamed.update({low(node.get("text")): node["id"], low(first_line(node)): node["id"]})
            node["text"] = to_text(item["label"]).strip()[:80]
            resize(ctx, node, fitted)
            touch(node)
            ctx.done.append(f"Renamed to {first_line(node)}")


def add_boxes(ctx, items, connect, disconnect):
    """Adds boxes. Returns links to make, links to cut, and new boxes that still need a place in the flow."""
    link, unlink, loose, by_label = [*connect], [*disconnect], [], {}
    for i, item in enumerate(items):
        if not isinstance(item, dict) or not item.get("label"):
            continue
        label = to_text(item["label"]).strip()[:80]
        source, dest, near = item.get("from"), item.get("to"), item.get("near")
        # The same label again with other links ("X from A", "X from B") means one box with both links.
        # The same label with the same links means several boxes ("three workers under the supervisor").
        links = f"{to_text(source)}|{to_text(dest)}".lower()
        known = by_label.get(label.lower())
        same_box = bool(known and (source or dest) and not near and links not in known[1])
        id = known[0] if same_box else unique_id(slug(label, f"node_{i + 1}"), ctx.used)
        if same_box:
            known[1].add(links)
        elif not known:
            by_label[label.lower()] = (id, {links})

        nodes = boxes_of(ctx.elements)
        a, b = find_box(source, nodes, ctx.focus), find_box(dest, nodes, ctx.focus)
        source, dest = Id(a["id"]) if a else source, Id(b["id"]) if b else dest
        style = {}
        if source and dest:
            # The new box goes in between, and its arrows look like the one they replace.
            if a and b and (old := arrows_between(ctx.elements, a["id"], b["id"])):
                style = {"curve": old[0].get("curveType"), "style": old[0].get("strokeStyle"), "flowEnabled": old[0].get("flowEnabled")}
            for pending in reversed([p for p in link if (p.get("from"), p.get("to")) == (source, dest)]):
                if not style and (pending.get("curve") or pending.get("style")):
                    style = {k: pending.get(k) for k in ("curve", "style", "flowEnabled")}
                remove(link, pending)
            unlink.append({"from": source, "to": dest})
        if source:
            link.append({"from": source, "to": Id(id), **style})
        if dest:
            link.append({"from": Id(id), "to": dest, **style})
        if same_box:
            continue

        kind = node_type(item.get("type"))
        w, h = estimate_size(kind, label)
        x, y = 120, 240
        side = item.get("position")
        if near and (anchor := find_box(near, nodes, ctx.focus)):
            ctx.beside[id] = anchor["id"]
            x, y = beside(anchor, w, h, side, 86)
        elif a and b:
            x, y = rnd((mid_x(a) + mid_x(b)) / 2 - w / 2), rnd((mid_y(a) + mid_y(b)) / 2 - h / 2)
        elif a:
            x, y = beside(a, w, h, side, 90)
        elif b:
            x, y = beside(b, w, h, side or "left", 90)
        elif nodes:
            x, y = rnd(max(n["x"] + width(n) for n in nodes) + 90), rnd(min(n["y"] for n in nodes))
        x, y = free_slot(x, y, w, h, nodes, [(0, 0), (0, h + 52), (0, -(h + 52)), (w + 84, 0), (-(w + 84), 0), (0, (h + 52) * 2)])
        fallback = PALETTE[(len(ctx.elements) + i) % len(PALETTE)]
        ctx.elements.append(make_box(id, label, kind=kind, x=x, y=y, size=(w, h), color_name=item.get("color"), fallback_color=fallback, rough=ctx.rough))  # fmt: skip
        ctx.added.append(id)
        if not near and not side and (source or dest or connect):
            loose.append(id)
        ctx.done.append(f"Added {label.split(chr(10))[0]}")
        ctx.boxes_changed = True
    return link, unlink, loose


def duplicate_boxes(ctx, items):
    for item in items:
        sources = ctx.find_all(item.get("target"))
        for i, source in enumerate(sources):
            wanted = item.get("label")
            label = f"{first_line(source)} Copy" if not wanted else to_text(wanted) if len(sources) == 1 else f"{to_text(wanted)} {i + 1}"
            label = label.strip()[:80]
            id = unique_id(slug(label, f"{source['id']}_copy"), ctx.used)
            w, h = estimate_size(source["type"], label, source.get("fontSize"))
            h = new_height(source.get("height") or 0, text_size(source)[1], h)
            x, y = beside(source, w, h, item.get("position") or "below", 64)
            x, y = free_slot(x, y, w, h, boxes_of(ctx.elements), [(0, 0), (0, h + 48), (w + 64, 0), (0, -(h + 48))])
            size = {"width": max(source.get("width") or 0, w), "height": h}
            ctx.elements.append({**source, "id": id, "x": x, "y": y, **size, "text": label, "seed": make_seed(id), "versionNonce": 1})
            ctx.added.append(id)
            ctx.beside[id] = source["id"]
            ctx.done.append(f"Duplicated {label.split(chr(10))[0]}")
            ctx.boxes_changed = True


def change_links(ctx, unlink, link, flip):
    def pairs(items):
        for item in items:
            a, b = ctx.find(item.get("from")), ctx.find(item.get("to"))
            if a and b:
                yield item, a, b

    for _, a, b in pairs(unlink):
        for arrow in arrows_between(ctx.elements, a["id"], b["id"]):
            remove(ctx.elements, arrow)
            ctx.done.append(f"Unlinked {first_line(a)} → {first_line(b)}")
            ctx.arrows_changed = True
    for item, a, b in pairs(link):
        if a is b or arrows_between(ctx.elements, a["id"], b["id"]):
            continue
        id = unique_id(f"edge_{a['id']}_{b['id']}", ctx.used)
        style = item.get("style") or item.get("strokeStyle")
        ctx.elements.append(make_arrow(id, a, b, color_name=item.get("color") or a.get("strokeColor"), style=style, curve=item.get("curve") or ctx.curve, rough=ctx.rough, flow=item.get("flowEnabled")))  # fmt: skip
        ctx.added.append(id)
        ctx.done.append(f"Linked {first_line(a)} → {first_line(b)}")
        ctx.arrows_changed = True
    for _, a, b in pairs(flip):
        for arrow in arrows_between(ctx.elements, a["id"], b["id"]):
            arrow["startBinding"], arrow["endBinding"] = arrow["endBinding"], arrow["startBinding"]
            if arrow.get("curveOffset"):
                arrow["curveOffset"] = -arrow["curveOffset"]  # keep the bend on the same side
            touch(arrow)
            ctx.done.append(f"Flipped {first_line(a)} ↔ {first_line(b)}")
            ctx.arrows_changed = True


def set_fields(el, **values) -> bool:
    """Sets what was understood, ignores the rest. True when anything was set."""
    known = {k: v for k, v in values.items() if v is not None}
    el.update(known)
    if known:
        touch(el)
    return bool(known)


def check_color(ctx, item):
    if item.get("color") and not color(item["color"], None):
        ctx.reasons.append(f'"{to_text(item["color"])}" is not available: the colors are blue, purple, green, cyan, amber, red and black')


def style_boxes(ctx, items):
    for item in items:
        targets = ctx.find_all(item.get("target"))
        styled = False
        for node in targets:
            size, kind = font_size(item.get("font_size")), node_type(item.get("type"), None)
            fitted = text_size(node)[1]
            styled |= set_fields(
                node,
                strokeColor=color(item.get("color"), None),
                fontFamily=font_family(item.get("font")),
                fontSize=size,
                type=kind,
                fillStyle=fill_style(item.get("fill")),
                strokeWidth=stroke_width(item.get("stroke_width")),
                strokeStyle=stroke_style(item.get("stroke_style"), None),
                roughness=roughness(item.get("roughness")),
            )
            if size is not None or kind:
                resize(ctx, node, fitted)
        if targets:
            check_color(ctx, item)
        if styled:
            many = "all boxes" if low(item["target"]) in ALL else f"{len(targets)} boxes" if len(targets) > 1 else None
            ctx.done.append(f"Restyled {many or first_line(targets[0]) or 'box'}")


def style_arrows(ctx, items):
    for item in items:
        styled = 0
        arrows = find_arrows(item, ctx.elements, ctx.focus)
        if arrows:
            check_color(ctx, item)
        for arrow in arrows:
            curve = curve_type(item.get("curve"), None)
            flow = item.get("flow_enabled")
            styled += set_fields(
                arrow,
                strokeColor=color(item.get("color"), None),
                strokeStyle=stroke_style(item.get("style"), None),
                curveType=curve,
                curveOffset=0 if curve else None,
                strokeWidth=stroke_width(item.get("stroke_width")),
                flowEnabled=flow if isinstance(flow, bool) else None,
            )
            ctx.arrows_changed |= bool(curve)
        if styled:
            ctx.done.append("Updated arrow" if styled == 1 else f"Updated {styled} arrows")


def strangers_in(zone, elements) -> list[dict]:
    """Boxes that lie in a zone without belonging to it. Notes and labels may lie anywhere."""
    return [
        e
        for e in boxes_of(elements)
        if e["type"] not in FLOATING
        and e["id"] not in (zone.get("memberIds") or [])
        and e["x"] < zone["x"] + zone["width"]
        and e["x"] + e["width"] > zone["x"]
        and e["y"] < zone["y"] + zone["height"]
        and e["y"] + e["height"] > zone["y"]
    ]


def change_zones(ctx, remove_refs, updates, adds) -> list[dict]:
    touched = []
    for ref in remove_refs:
        if zone := find_zone(ref, ctx.elements):
            remove(ctx.elements, zone)
            ctx.done.append(f"Removed zone {zone.get('text')}")
        else:
            ctx.reasons.append(f'Zone "{to_text(ref)}" not found')
    for item in updates:
        if not item.get("target"):
            continue
        zone = find_zone(item["target"], ctx.elements)
        if not zone:
            ctx.reasons.append(f'Zone "{to_text(item["target"])}" not found')
            continue
        members = [n["id"] for n in find_each(item.get("boxes"), ctx.elements, ctx.focus)]
        text = to_text(item["label"]).strip()[:48] if item.get("label") else None
        if set_fields(zone, text=text, strokeColor=color(item.get("color"), None), memberIds=members or None):
            touched.append(zone)
            ctx.done.append(f"Updated zone {zone.get('text')}")
    for i, item in enumerate(adds):
        if not isinstance(item, dict) or not item.get("label"):
            continue
        if members := find_each(item.get("boxes"), ctx.elements, ctx.focus):
            zone = make_zone(unique_id(slug(item["label"], f"zone_{i + 1}"), ctx.used), item["label"], members, item.get("color"))
            ctx.elements.insert(0, zone)
            touched.append(zone)
            ctx.added.append(zone["id"])
            ctx.done.append(f"Added zone {zone['text']}")
    return touched


def stop_short(node, others, ux, uy, dist):
    """ "A bit to the left" should not shove the neighbour: stop where the usual gap begins, if there is any room."""
    free = dist
    axis, size, cross, cross_size = ("x", "width", "y", "height") if ux else ("y", "height", "x", "width")
    for o in others:
        if o["type"] in FLOATING:
            continue
        apart = max(o[cross] - (node[cross] + node[cross_size]), node[cross] - (o[cross] + o[cross_size]))
        if apart >= MIN_BOX_GAP:
            continue
        gap = o[axis] - (node[axis] + node[size]) if ux + uy > 0 else node[axis] - (o[axis] + o[size])
        if gap >= 0:
            free = min(free, gap - MIN_BOX_GAP)
    return free if free >= 10 else dist


def move_boxes(ctx, items):
    steps = {**dict.fromkeys(("above", "up", "top"), (0, -1)), **dict.fromkeys(("below", "down", "bottom"), (0, 1)), "left": (-1, 0)}
    for item in items:
        side = to_text(item.get("direction") or "right").lower()
        asked = number(item.get("distance"))
        for node in ctx.find_all(item.get("target")):
            ctx.placed.add(node["id"])
            others = [n for n in boxes_of(ctx.elements) if n is not node]
            w, h = width(node), height(node)
            if ref := item.get("relative_to"):
                anchor = ctx.find(ref)
                if not anchor or anchor is node:
                    ctx.reasons.append(f'Anchor "{to_text(ref)}" not found')
                    continue
                x, y = beside(anchor, w, h, side, 86 if asked is None else clamp(asked, 24, 600))
                spots = [(0, 0), (0, -(h + 44)), (0, h + 44), (w + 64, 0), (-(w + 64), 0)]
                node["x"], node["y"] = free_slot(x, y, w, h, others, spots)
                ctx.done.append(f"Moved {first_line(node)} {side} {first_line(anchor)}")
            else:
                ux, uy = steps.get(side, (1, 0))
                wanted = 140 if asked is None else clamp(asked, 20, 800)
                dist = stop_short(node, others, ux, uy, wanted) if wanted <= SMALL_NUDGE else wanted
                node["x"], node["y"] = rnd(node["x"] + ux * dist), rnd(node["y"] + uy * dist)
                ctx.done.append(f"Moved {first_line(node)} {side}{' as far as the next box allows' if dist < wanted else ''}")
            touch(node)
            ctx.boxes_changed = True


def align_boxes(ctx, spec):
    if not spec or not spec.get("mode"):
        return
    mode = low(spec["mode"])
    if as_list(spec.get("targets")):
        targets = find_each(spec["targets"], ctx.elements, ctx.focus)
    else:
        chosen = ctx.find_all("selected")
        targets = chosen if len(chosen) >= 2 else boxes_of(ctx.elements)

    if mode in ("distribute_horizontal", "distribute_vertical"):
        if len(targets) < 3:
            return ctx.reasons.append("Need at least 3 boxes to distribute")
        axis, size, least = ("x", width, 48) if mode == "distribute_horizontal" else ("y", height, 40)
        row = sorted(targets, key=lambda n: n[axis])
        total, gaps = sum(map(size, row)), len(row) - 1
        gap = (max(total + least * gaps, row[-1][axis] + size(row[-1]) - row[0][axis]) - total) / gaps
        at = row[0][axis]
        for n in row:
            n[axis] = rnd(at)
            at += size(n) + gap
    elif len(targets) < 2:
        return ctx.reasons.append("Need at least 2 boxes to align")
    elif mode in ("left", "right", "center", "top", "bottom", "middle"):
        axis, size = ("x", width) if mode in ("left", "right", "center") else ("y", height)
        share = {"left": 0, "top": 0, "center": 0.5, "middle": 0.5, "right": 1, "bottom": 1}[mode]
        lines = [n[axis] + size(n) * share for n in targets]
        line = min(lines) if share == 0 else max(lines) if share == 1 else sum(lines) / len(lines)
        for n in targets:
            n[axis] = rnd(line - size(n) * share)
    else:
        return ctx.reasons.append(f'Unsupported align mode "{to_text(spec["mode"])}"')

    for n in targets:
        ctx.placed.add(n["id"])
        touch(n)
    ctx.done.append(f"Aligned {len(targets)} boxes ({mode.replace('_', ' ')})")
    ctx.boxes_changed = True


def layer_boxes(ctx, items):
    els = ctx.elements
    for item in items:
        if not item.get("target") or not item.get("order"):
            continue
        order = low(item["order"])
        if order not in ("front", "back", "forward", "backward"):
            ctx.reasons.append(f'Unsupported layer order "{to_text(item["order"])}"')
            continue
        for node in ctx.find_all(item["target"]):
            at = index_of(els, node)
            del els[at]
            floor = next((i for i, e in enumerate(els) if e["type"] != "zone"), len(els))
            if order == "front":
                spot = len(els)
            elif order == "back":
                spot = floor
            elif order == "forward":
                spot = next((k + 1 for k in range(at, len(els)) if is_box(els[k])), len(els))
            else:
                spot = next((k for k in range(min(at, len(els)) - 1, floor - 1, -1) if is_box(els[k])), floor)
            els.insert(spot, node)
            ctx.done.append(f"Moved {first_line(node)} {order}")


# ---------------------------------------------------------------- route_arrows


def problem_count(measured) -> int:
    return len(measured["through"]) + len(measured["crossings"]) + len(measured["overlaps"])


def route_of(measured, arrow) -> dict:
    return measured["routes"].get(arrow["id"]) or {}


def set_pins(arrow, out, into):
    for binding, pin in ((arrow["startBinding"], out), (arrow["endBinding"], into)):
        if pin:
            binding["pin"] = pin
        else:
            binding.pop("pin", None)


async def best_pins(ctx, arrow, outs, ins):
    """Tries each pair of sides: fewest problems on the board, then fewest turns, then the shortest line."""

    async def measure(pair, quick):
        set_pins(arrow, *pair)
        board = await ctx.geo.measure(ctx.elements, quick)
        g = route_of(board, arrow)
        return problem_count(board) * 10000 + (g.get("turns") or 0) * 200 + (g.get("len") or 0), pair, board

    pairs = [(out, into) for out in outs for into in ins]
    if len(pairs) > 3:  # a rough look at every pair, then a careful one at the most promising
        rough = [await measure(pair, True) for pair in pairs]
        pairs = [pair for _, pair, _ in sorted(rough, key=lambda r: r[0])[:3]]
    _, pair, board = min([await measure(pair, False) for pair in pairs], key=lambda r: r[0])
    return pair, board


def fresh_ends(arrow, boxes):
    a, b = ends(arrow)
    arrow.update(arrow_ends(boxes[a], boxes[b]), curveOffset=0)
    arrow.pop("avoidIds", None)


async def route_arrows(ctx, items):
    """Leave / enter / avoid requests, and "clean this up". Says plainly when nothing needed to change."""
    boxes = {n["id"]: n for n in boxes_of(ctx.elements)}
    bound = lambda arrows: [a for a in arrows if ends(a)[0] in boxes and ends(a)[1] in boxes and ends(a)[0] != ends(a)[1]]
    find = lambda spec: bound(find_arrows(spec, ctx.elements, ctx.focus))
    for item in items:
        source, dest, clean_up = item.get("from"), item.get("to"), item.get("clean_up")
        spec = item
        if not item.get("target") and not source and not dest:
            spec = {"target": "all" if clean_up and not find_arrows({"target": "this"}, ctx.elements, ctx.focus) else "this"}
        arrows = find(spec)
        leave, enter = item.get("leave_side"), item.get("enter_side")
        if not arrows and clean_up and not source and not dest:
            arrows = bound(arrows_of(ctx.elements))
        if not arrows and source and dest:
            arrows = find({"from": dest, "to": source})
            leave, enter = enter, leave
        if not arrows:
            named = source or dest
            ctx.reasons.append(f"No arrow from {to_text(source) or 'any box'} to {to_text(dest) or 'any box'}" if named else "No arrow found: ask which one")
            continue

        before = await ctx.geo.measure(ctx.elements, False)
        asked = item.get("avoid")
        avoid = find_each(asked if isinstance(asked, list) else [asked], ctx.elements, ctx.focus)
        # Asked for a side or a box to avoid as well: that is the more specific request.
        if clean_up and not leave and not enter and not avoid:
            await (clean_arrow(ctx, arrows[0], before, boxes) if len(arrows) == 1 else clean_arrows(ctx, arrows, before, boxes))
            continue
        leave, enter = low(leave), low(enter)
        if bad := next((s for s in (leave, enter) if s and s not in (*SIDES, "side", "auto")), None):
            ctx.reasons.append(f'Unknown side "{bad}"')
            continue
        if not leave and not enter and not avoid:
            ctx.reasons.append("Say which side the arrow should use or which box to avoid")
            continue
        for arrow in arrows:
            await steer_arrow(ctx, arrow, leave, enter, [n["id"] for n in avoid], problem_count(before))
        report_routes(ctx, arrows, avoid, boxes, before, await ctx.geo.measure(ctx.elements, False))


async def steer_arrow(ctx, arrow, leave, enter, avoid, problems_before):
    if ids := [i for i in avoid if i not in ends(arrow)]:
        arrow["avoidIds"] = list(dict.fromkeys([*(arrow.get("avoidIds") or []), *ids]))
    arrow["curveOffset"] = 0
    touch(arrow)
    if not leave and not enter:
        return

    def choices(asked, other, now):
        """None leaves an end to the router. "side" means whichever of left and right works out better."""
        if asked == "side":
            return ["left", "right"]
        if asked == "auto":
            return [None]
        # "From the side" often names just one end; the other may join in if that makes a cleaner loop.
        return [None, "left", "right"] if not asked and other == "side" and not now else [asked or now or None]

    outs = choices(leave, enter, arrow["startBinding"].get("pin"))
    ins = choices(enter, leave, arrow["endBinding"].get("pin"))
    pair, board = await best_pins(ctx, arrow, outs, ins)
    if problem_count(board) > problems_before:
        # The asked side makes a mess on its own, so let the other end help.
        retry, retried = await best_pins(ctx, arrow, outs if leave else SIDES, ins if enter else SIDES)
        if problem_count(retried) < problem_count(board):
            pair = retry
    set_pins(arrow, *pair)


def arrow_name(arrow, boxes) -> str:
    return "->".join(first_line(boxes.get(i)) or "?" for i in ends(arrow))


def report_routes(ctx, arrows, avoid, boxes, before, after):
    moved = [a for a in arrows if route_of(after, a).get("key") != route_of(before, a).get("key")]
    ctx.arrows_changed |= bool(moved)
    clear = f"stay clear of {', '.join(map(first_line, avoid))}" if avoid else ""
    if len(arrows) > 2:
        what = clear or "use the sides you asked for"
        if moved:
            ctx.done.append(f"Re-routed {len(moved)} {'arrow' if len(moved) == 1 else 'arrows'}: all now {what}")
        else:
            ctx.already.append(f"All arrows already {what}")
        return
    for arrow in arrows:
        g = route_of(after, arrow)
        how = [
            g.get("outSide") and f"leaves from the {g['outSide']}",
            g.get("inSide") and f"enters from the {g['inSide']}",
            clear.replace("stay", "stays", 1),
        ]
        changed = any(a is arrow for a in moved)
        (ctx.done if changed else ctx.already).append(f"{arrow_name(arrow, boxes)} {'now' if changed else 'already'} {', '.join(filter(None, how))}")


async def clean_arrow(ctx, arrow, before, boxes):
    """One arrow: take out its bend and pins; if problems remain, look for sides that solve them."""
    fresh_ends(arrow, boxes)
    now = await ctx.geo.measure(ctx.elements, False)
    if problem_count(now):
        # The router already picks the neatest sides, so only overrule it to get rid of a real problem.
        # Routing a big board takes a while, so there only the entry side is tried.
        outs = SIDES if len(boxes) <= 25 else [route_of(now, arrow).get("outSide")]
        pair, board = await best_pins(ctx, arrow, outs, SIDES)
        if problem_count(board) < problem_count(now):
            now = board
        else:
            pair = (None, None)
        set_pins(arrow, *pair)
    name, g = arrow_name(arrow, boxes), route_of(now, arrow)
    if g.get("key") == route_of(before, arrow).get("key"):
        a, b = (first_line(boxes[i]) for i in ends(arrow))
        ctx.already.append(f"{name} already takes its cleanest path. Moving {a} further from {b} would open it up: offer that")
        return
    touch(arrow)
    ctx.arrows_changed = True
    ctx.done.append(f"Re-routed {name}: leaves from the {g.get('outSide')}, enters from the {g.get('inSide')}")


async def clean_arrows(ctx, arrows, before, boxes):
    """Many arrows: take out bends and pins first; move boxes only if arrows still cross or nothing changed."""
    els = ctx.elements
    for arrow in arrows:
        fresh_ends(arrow, boxes)
    now = await ctx.geo.measure(els, False)
    changed = lambda board: any(route_of(board, a).get("key") != route_of(before, a).get("key") for a in arrows)
    tidied = False
    if problem_count(now) or not changed(now):
        places = {id: (n["x"], n["y"]) for id, n in boxes.items()}
        saved = [(a, dict(a)) for a in arrows_of(els)]  # bind_arrows replaces bindings, so shallow copies will do
        refit_zones(els)
        await lay_out(ctx.geo, els, ctx.direction)
        bind_arrows(els, clear_pins=True)
        laid_out = await ctx.geo.measure(els, False)
        moved = any((boxes[id]["x"], boxes[id]["y"]) != spot for id, spot in places.items())
        if moved and (problem_count(laid_out) < problem_count(now) or not problem_count(laid_out)):
            now, tidied, ctx.boxes_changed = laid_out, True, True
        else:
            for id, (x, y) in places.items():
                boxes[id].update(x=x, y=y)
            for arrow, copy in saved:
                arrow.clear()
                arrow.update(copy)
        refit_zones(els)
    if not tidied and not changed(now):
        ctx.already.append("Arrows already take their cleanest paths")
        return
    ctx.arrows_changed = True
    fixed = problem_count(before) - problem_count(now)
    what = "Moved boxes and re-routed the arrows" if tidied else "Re-routed the arrows"
    ctx.done.append(what + (f", {fixed} {'problem' if fixed == 1 else 'problems'} fixed" if fixed > 0 else ""))
