"""Draws a poster as SVG. The board shows exactly what is exported, because both come from here."""

import base64
import math
from html import escape
from pathlib import Path

from ..catalog import FONTS, ICONS, catalog
from ..model import ROOT, Document, Node
from .text import face, fit, height, tight, width, wrap

FONT_FOLDER = Path(__file__).parents[4] / "frontend" / "public" / "fonts"
LEADING = 1.42
ANCHOR = {"start": "start", "center": "middle", "end": "end"}
INNER = {"burst": (0.62, 0.5), "circle": (0.72, 0.56), "pill": (0.78, 0.5), "tag": (0.7, 0.56), "ticket": (0.62, 0.6), "rectangle": (0.84, 0.66), "rounded": (0.84, 0.66), "hexagon": (0.64, 0.56), "seal": (0.68, 0.54), "heart": (0.56, 0.36), "bubble": (0.82, 0.5), "ribbon": (0.62, 0.62), "starburst": (0.5, 0.42)}


def sheet(doc: Document) -> tuple[int, int]:
    known = catalog("poster")
    size = known.data["formats"][known.props(doc.nodes[ROOT])["format"]]
    return size["w"], size["h"]


def area(doc: Document, p: dict) -> tuple[float, float, float, float]:
    """x, y, width and height in the units of the drawing."""
    (w, h), grid = sheet(doc), catalog("poster").data["grid"]
    return p["x"] * w / grid, p["y"] * h / grid, p["w"] * w / grid, p["h"] * h / grid


def n(value: float) -> str:
    return f"{value:.2f}".rstrip("0").rstrip(".") if value else "0"


# ---- text


def headline(doc: Document, p: dict) -> dict:
    x, y, w, h = area(doc, p)
    text = {"upper": str.upper, "lower": str.lower}.get(p.get("case"), str)(p["text"])
    if "shape" in p:  # a badge: the text sits inside the stamp
        kx, ky = INNER[p["shape"]]
        if p["shape"] in KEEP:
            side = min(w, h)
            x, y, w, h = x + (w - side) / 2, y + (h - side) / 2, side, side
        x, y, w, h = x + w * (1 - kx) / 2, y + h * (1 - ky) / 2, w * kx, h * ky
    type_ = face(p["font"])
    size, lines = fit(text or " ", type_, w, h)
    return {"box": (x, y, w, h), "size": size, "lines": lines, "face": type_, "leading": tight(type_), "tall": height(lines, type_, tight(type_)) * size}


def paragraph(doc: Document, p: dict) -> dict:
    x, y, w, h = area(doc, p)
    size = catalog("poster").data["tokens"]["textSize"][p["size"]] * min(sheet(doc)) / 1000
    type_ = face(p["font"], p["bold"])
    lines = wrap(p["text"], type_, w / size)
    tall = height(lines, type_, LEADING) * size if lines else math.inf
    return {"box": (x, y, w, h), "size": size, "lines": lines or p["text"].split("\n"), "face": type_, "leading": LEADING, "tall": tall, "fits": tall <= h + 0.5}


def _set(doc: Document, node: Node) -> tuple[dict, dict]:
    p = catalog("poster").props(node)
    return p, paragraph(doc, p) if "size" in p else headline(doc, p)


def text_size(doc: Document, node: Node) -> float:
    return _set(doc, node)[1]["size"]


def text_area(doc: Document, node: Node) -> tuple[float, float, float, float]:
    """Left, top, right and bottom of the letters themselves, or of the whole stamp for a badge."""
    p, t = _set(doc, node)
    if "shape" in p:
        x, y, w, h = area(doc, p)
        return x, y, x + w, y + h
    x, y, w, h = t["box"]
    wide = min(max(width(line, t["face"]) for line in t["lines"]) * t["size"], w)
    left, top = _start(p, x, w, wide), _start_y(p, y, h, min(t["tall"], h))
    return left, top, left + wide, top + min(t["tall"], h)


def _start(p, x, w, wide):
    return {"start": x, "center": x + (w - wide) / 2, "end": x + w - wide}[p.get("align", "center")]


def _start_y(p, y, h, tall):
    return {"start": y, "center": y + (h - tall) / 2, "end": y + h - tall}[p.get("valign", "center")]


def _text(p: dict, t: dict, color: str) -> str:
    x, y, w, h = t["box"]
    align, size = p.get("align", "center"), t["size"]
    at = {"start": x, "center": x + w / 2, "end": x + w}[align]
    base = _start_y(p, y, h, min(t["tall"], h)) + t["face"]["cap"] * size
    paint = f'fill="none" stroke="{color}" stroke-width="{n(size * 0.022)}" stroke-linejoin="round"' if p.get("style") == "outline" else f'fill="{color}"'
    look, shift = p.get("style"), size * 0.055
    lines = "".join(f'<tspan x="{n(at)}" y="{n(base + i * t["leading"] * size)}">{escape(line)}</tspan>' for i, line in enumerate(t["lines"]) if line)
    draw = lambda paint: (
        f'<text font-family="\'{escape(p["font"])}\', sans-serif" font-weight="{t["face"]["weight"]}" font-size="{n(size)}" '
        f'text-anchor="{ANCHOR[align]}" {paint} style="font-kerning:none;font-variant-ligatures:none">{lines}</text>'
    )
    behind = ""
    if look == "shadow":
        behind = f'<g transform="translate({n(shift)} {n(shift)})" opacity="0.28">{draw(paint)}</g>'
    elif look == "echo":
        thin = f'fill="none" stroke="{color}" stroke-width="{n(size * 0.012)}" stroke-linejoin="round"'
        behind = "".join(f'<g transform="translate({n(shift * i)} {n(shift * i)})" opacity="{0.75 - i * 0.2:g}">{draw(thin)}</g>' for i in (3, 2, 1))
    return behind + draw(paint)


# ---- shapes: each returns SVG for a box from 0,0 to w,h


def _points(points) -> str:
    return "M" + "L".join(f"{n(x)} {n(y)}" for x, y in points) + "Z"


def _spikes(count, inner, outer=0.5, turn=0.0):
    for i in range(count * 2):
        angle, r = math.pi * i / count - math.pi / 2 + turn, outer if i % 2 == 0 else inner
        yield 0.5 + r * math.cos(angle), 0.5 + r * math.sin(angle)


BLOB = "M0.52 0.02C0.74 -0.03 0.93 0.12 0.97 0.34C1.02 0.58 0.95 0.83 0.74 0.95C0.52 1.06 0.24 0.98 0.1 0.8C-0.04 0.62 0.01 0.42 0.13 0.27C0.24 0.13 0.34 0.06 0.52 0.02Z"
ARCH = "M0 1V0.5A0.5 0.5 0 0 1 1 0.5V1Z"
UNIT = {  # in a box of 1 by 1. The first group keeps its proportions, the second one stretches.
    "circle": "M0 0.5A0.5 0.5 0 1 1 1 0.5A0.5 0.5 0 1 1 0 0.5Z",
    "ring": "M0 0.5A0.5 0.5 0 1 1 1 0.5A0.5 0.5 0 1 1 0 0.5ZM0.2 0.5A0.3 0.3 0 1 0 0.8 0.5A0.3 0.3 0 1 0 0.2 0.5Z",
    "star": _points(_spikes(5, 0.2)),
    "sunburst": _points(_spikes(18, 0.36)),
    "burst": _points(_spikes(14, 0.42)),
    "flower": "".join(
        f"M{n(0.5 + 0.3 * math.cos(a) - 0.2)} {n(0.5 + 0.3 * math.sin(a))}a0.2 0.2 0 1 1 0.4 0a0.2 0.2 0 1 1 -0.4 0Z" for a in (i * math.pi / 4 for i in range(8))
    )
    + "M0.2 0.5A0.3 0.3 0 1 1 0.8 0.5A0.3 0.3 0 1 1 0.2 0.5Z",
    "cross": "M0.34 0H0.66V0.34H1V0.66H0.66V1H0.34V0.66H0V0.34H0.34Z",
    "rectangle": "M0 0H1V1H0Z",
    "half": "M0 1A0.5 1 0 0 1 1 1Z",
    "quarter": "M0 1V0A1 1 0 0 1 1 1Z",
    "triangle": "M0.5 0L1 1H0Z",
    "arch": ARCH,
    "blob": BLOB,
    "wave": "M0 0.35C0.125 0.02 0.25 0.02 0.375 0.35S0.625 0.68 0.75 0.35S0.95 0.1 1 0.2V1H0Z",
    "arrow": "M0 0.32H0.58V0L1 0.5L0.58 1V0.68H0Z",
    "diamond": "M0.5 0L1 0.5L0.5 1L0 0.5Z",
    "tag": "M0.16 0H1V1H0.16L0 0.5Z",
    "ellipse": "M0 0.5A0.5 0.5 0 1 1 1 0.5A0.5 0.5 0 1 1 0 0.5Z",
    "hexagon": "M0.25 0.067L0.75 0.067L1 0.5L0.75 0.933L0.25 0.933L0 0.5Z",
    "octagon": "M0.293 0H0.707L1 0.293V0.707L0.707 1H0.293L0 0.707V0.293Z",
    "parallelogram": "M0.24 0H1L0.76 1H0Z",
    "drop": "M0.5 0C0.62 0.2 0.86 0.42 0.86 0.64A0.36 0.36 0 0 1 0.14 0.64C0.14 0.42 0.38 0.2 0.5 0Z",
    "heart": "M0.5 0.95C0.2 0.72 0.01 0.54 0.01 0.32C0.01 0.16 0.13 0.05 0.27 0.05C0.37 0.05 0.46 0.11 0.5 0.2C0.54 0.11 0.63 0.05 0.73 0.05C0.87 0.05 0.99 0.16 0.99 0.32C0.99 0.54 0.8 0.72 0.5 0.95Z",
    "crescent": "M0.7 0.04A0.48 0.48 0 1 0 0.96 0.7A0.4 0.4 0 0 1 0.7 0.04Z",
    "cloud": "M0.24 0.9A0.22 0.27 0 0 1 0.17 0.4A0.2 0.24 0 0 1 0.4 0.2A0.22 0.27 0 0 1 0.77 0.33A0.22 0.28 0 0 1 0.8 0.9Z",
    "leaf": "M0.02 0.98C-0.04 0.4 0.3 0.02 0.98 0.02C0.98 0.7 0.6 1.04 0.02 0.98Z",
    "bolt": "M0.6 0L0.12 0.56H0.44L0.34 1L0.88 0.4H0.54Z",
    "sparkle": "M0.5 0C0.54 0.32 0.68 0.46 1 0.5C0.68 0.54 0.54 0.68 0.5 1C0.46 0.68 0.32 0.54 0 0.5C0.32 0.46 0.46 0.32 0.5 0Z",
    "eye": "M0 0.5C0.2 0.14 0.8 0.14 1 0.5C0.8 0.86 0.2 0.86 0 0.5ZM0.32 0.5A0.18 0.18 0 1 0 0.68 0.5A0.18 0.18 0 1 0 0.32 0.5ZM0.41 0.5A0.09 0.09 0 1 1 0.59 0.5A0.09 0.09 0 1 1 0.41 0.5Z",
    "bubble": "M0.12 0H0.88A0.12 0.16 0 0 1 1 0.16V0.6A0.12 0.16 0 0 1 0.88 0.76H0.42L0.2 1V0.76H0.12A0.12 0.16 0 0 1 0 0.6V0.16A0.12 0.16 0 0 1 0.12 0Z",
    "mountains": "M0 1L0.3 0.28L0.44 0.56L0.66 0L1 1Z",
    "steps": "M0 1V0.75H0.25V0.5H0.5V0.25H0.75V0H1V1Z",
    "ribbon": "M0 0H1L0.88 0.5L1 1H0L0.12 0.5Z",
    "seal": _points((0.5 + (0.46 + 0.04 * math.cos(16 * a)) * math.cos(a), 0.5 + (0.46 + 0.04 * math.cos(16 * a)) * math.sin(a)) for a in (i * math.pi / 80 for i in range(160))),
    "starburst": _points(_spikes(9, 0.3)),
}  # fmt: skip
KEEP = {"circle", "ring", "star", "sunburst", "burst", "flower", "cross", "hexagon", "octagon", "heart", "crescent", "drop", "sparkle", "seal", "starburst"}


def _band(x: float, band: float, w: float, h: float) -> str:
    """The part of a slanted band, from x at the bottom to x + h at the top, that lies in the box."""
    corners = [(x, h), (x + band, h), (x + band + h, 0), (x + h, 0)]
    for limit, keep in ((0, 1), (w, -1)):
        cut = []
        for a, b in zip(corners, corners[1:] + corners[:1]):
            inside = lambda p: (p[0] - limit) * keep >= 0
            if inside(a):
                cut.append(a)
            if inside(a) != inside(b):
                cut.append((limit, a[1] + (b[1] - a[1]) * (limit - a[0]) / (b[0] - a[0])))
        corners = cut
        if len(corners) < 3:
            return ""
    return _points(corners)


def _confetti(cells, cell: float, tall: float) -> str:
    """Small pieces, thrown the same way every time."""
    out, side = "", min(cell, tall)
    for i, j in cells:
        seed = (i * 73 + j * 151 + i * j * 37) % 97 / 97
        x, y, turn = (i + 0.2 + 0.6 * seed) * cell, (j + 0.2 + 0.6 * (seed * 7 % 1)) * tall, seed * math.tau
        long, short = side * 0.2, side * 0.08
        out += _points((x + a * math.cos(turn) - b * math.sin(turn), y + a * math.sin(turn) + b * math.cos(turn)) for a, b in ((-long, -short), (long, -short), (long, short), (-long, short)))
    return out


def _shape(kind: str, w: float, h: float, color: str) -> str:
    side = min(w, h)
    if kind in UNIT:
        kw, kh = (side, side) if kind in KEEP else (w, h)
        return f'<path transform="translate({n((w - kw) / 2)} {n((h - kh) / 2)}) scale({n(kw)} {n(kh)})" d="{UNIT[kind]}" fill="{color}"/>'
    if kind in ("rounded", "pill"):
        r = side * (0.5 if kind == "pill" else 0.12)
        return f'<rect width="{n(w)}" height="{n(h)}" rx="{n(r)}" fill="{color}"/>'
    if kind == "ticket":
        r = side * 0.16
        return f'<path d="M0 0H{n(w)}V{n(h / 2 - r)}a{n(r)} {n(r)} 0 0 0 0 {n(2 * r)}V{n(h)}H0V{n(h / 2 + r)}a{n(r)} {n(r)} 0 0 0 0 {n(-2 * r)}Z" fill="{color}"/>'
    if kind in ("zigzag", "squiggle"):
        count = max(2, min(24, round(w / h * 1.6)))
        step, thick = w / count, h * 0.24
        low, high = h - thick, thick
        path = f"M{n(thick / 2)} {n(low)}"
        for i in range(count):
            x, y = (i + 1) * step - (thick / 2 if i == count - 1 else 0), high if i % 2 == 0 else low
            path += f"L{n(x)} {n(y)}" if kind == "zigzag" else f"C{n((i + 0.5) * step)} {n(low if i % 2 == 0 else high)} {n((i + 0.5) * step)} {n(y)} {n(x)} {n(y)}"
        return f'<path d="{path}" fill="none" stroke="{color}" stroke-width="{n(thick)}" stroke-linecap="round" stroke-linejoin="round"/>'
    if kind == "frame":
        t = side * 0.06
        return f'<rect x="{n(t / 2)}" y="{n(t / 2)}" width="{n(w - t)}" height="{n(h - t)}" fill="none" stroke="{color}" stroke-width="{n(t)}"/>'
    if kind == "rings":
        return f'<g fill="none" stroke="{color}" stroke-width="{n(side * 0.045)}">' + "".join(f'<circle cx="{n(w / 2)}" cy="{n(h / 2)}" r="{n(side * r)}"/>' for r in (0.475, 0.375, 0.275, 0.175, 0.075)) + "</g>"
    if kind == "spiral":
        turns = [(w / 2 + side * 0.46 * i / 120 * math.cos(i * math.pi / 15), h / 2 + side * 0.46 * i / 120 * math.sin(i * math.pi / 15)) for i in range(121)]
        return f'<path d="{_points(turns)[:-1]}" fill="none" stroke="{color}" stroke-width="{n(side * 0.05)}" stroke-linecap="round" stroke-linejoin="round"/>'
    # patterns
    across = 8 if w >= h else max(2, round(8 * w / h))
    cell = w / across
    down = max(1, round(h / cell))
    tall = h / down
    cells = [(i, j) for j in range(down) for i in range(across)]
    if kind == "dots":
        r = min(cell, tall) * 0.3
        return f'<g fill="{color}">' + "".join(f'<circle cx="{n((i + 0.5) * cell)}" cy="{n((j + 0.5) * tall)}" r="{n(r)}"/>' for i, j in cells) + "</g>"
    if kind == "checks":
        return f'<path fill="{color}" d="' + "".join(f"M{n(i * cell)} {n(j * tall)}h{n(cell)}v{n(tall)}h{n(-cell)}Z" for i, j in cells if (i + j) % 2 == 0) + '"/>'
    if kind == "triangles":
        return f'<path fill="{color}" d="' + "".join(f"M{n(i * cell)} {n((j + 0.9) * tall)}h{n(cell * 0.86)}l{n(cell * -0.43)} {n(tall * -0.75)}Z" for i, j in cells) + '"/>'
    if kind == "waves":
        rows = "".join(f"M0 {n((j + 0.5) * tall)}" + "".join(f"q{n(cell / 4)} {n(-tall * 0.4)} {n(cell / 2)} 0t{n(cell / 2)} 0" for _ in range(across)) for j in range(down))
        return f'<path d="{rows}" fill="none" stroke="{color}" stroke-width="{n(min(cell, tall) * 0.14)}"/>'
    if kind == "diagonal":  # bands of one width, cut off at the box
        band = max(w, h) / 12
        bands = "".join(_band(i * band * 2 - h, band, w, h) for i in range(math.ceil((w + h) / band / 2) + 1))
        return f'<path fill="{color}" d="{bands}"/>'
    if kind == "confetti":
        return f'<path fill="{color}" d="{_confetti(cells, cell, tall)}"/>'
    assert kind == "stripes", kind
    count = max(3, min(40, round(h / max(w, h) * 14)))
    gap = h / (count * 2 - 1)
    return f'<path fill="{color}" d="' + "".join(f"M0 {n(i * 2 * gap)}H{n(w)}v{n(gap)}H0Z" for i in range(count)) + '"/>'


# ---- layers


def _layer(doc: Document, node: Node, uid: str, picture) -> str:
    known = catalog("poster")
    p, kind = known.props(node), node.component
    x, y, w, h = area(doc, p)
    hue = lambda key: known.color(doc, p[key]) or "none"
    at = f'transform="translate({n(x)} {n(y)})"'
    if kind in ("Headline", "Paragraph"):
        t = headline(doc, p) if kind == "Headline" else paragraph(doc, p)
        body = _text(p, t, hue("color"))
    elif kind == "Badge":
        body = f"<g {at}>{_shape(p['shape'], w, h, hue('fill'))}</g>{_text(p, headline(doc, p), hue('color'))}"
    elif kind == "Shape":
        body = f'<g {at} opacity="{p["opacity"] / 100:g}">{_shape(p["kind"], w, h, hue("fill"))}</g>'
    elif kind == "Drawing":
        side = min(w, h)
        kx, ky = (w / 100, h / 100) if p["stretch"] else (side / 100, side / 100)
        move = f"translate({n(x + (w - 100 * kx) / 2)} {n(y + (h - 100 * ky) / 2)}) scale({kx:.4f} {ky:.4f})"
        line = f'stroke="{hue("stroke")}" stroke-width="{p["strokeWidth"]}" stroke-linecap="round" stroke-linejoin="round"' if p["stroke"] != "none" else ""
        body = f'<path transform="{move}" d="{escape(" ".join(p["path"].split()))}" fill="{hue("fill")}" {line} opacity="{p["opacity"] / 100:g}"/>'
    elif kind == "Symbol":
        side = min(w, h)
        weight = {"light": 1.2, "regular": 2, "bold": 3}[p["weight"]]
        move = f"translate({n(x + (w - side) / 2)} {n(y + (h - side) / 2)}) scale({side / 24:.4f})"
        body = f'<g transform="{move}" fill="none" stroke="{hue("color")}" stroke-width="{weight}" stroke-linecap="round" stroke-linejoin="round">{ICONS.get(p["name"], "")}</g>'
    else:
        body = f"<g {at}>{_photo(doc, p, w, h, f'{uid}-{node.id}', picture)}</g>"
    turn = f' transform="rotate({p["rotate"]} {n(x + w / 2)} {n(y + h / 2)})"' if p["rotate"] else ""
    return f"<g{turn}>{body}</g>"


def _curve(low: float, high: float) -> str:
    return "<feComponentTransfer>" + "".join(f'<feFunc{f} type="linear" slope="{high - low:g}" intercept="{low:g}"/>' for f in "RGB") + "</feComponentTransfer>"


def _photo(doc: Document, p: dict, w: float, h: float, id: str, picture) -> str:
    known, mask = catalog("poster"), p["mask"]
    clip = "" if mask == "none" else _shape(mask, w, h, "#fff")
    if p["mask"] == "circle":
        clip = _shape("circle", w, h, "#fff")
    defs = f'<clipPath id="{id}-c">{clip}</clipPath>' if clip else ""
    if not (href := picture(p["src"]) if p["src"] else None):
        side = min(w, h) * 0.24
        move = f"translate({n((w - side) / 2)} {n((h - side) / 2)}) scale({side / 24:.4f})"
        ink = known.color(doc, "ink")
        inner = f'<rect width="{n(w)}" height="{n(h)}" fill="{known.color(doc, "soft")}"/><g transform="{move}" fill="none" stroke="{ink}" stroke-width="1.6" opacity="0.55" stroke-linecap="round" stroke-linejoin="round">{ICONS["image"]}</g>'
    else:
        tint = ""
        if p["treatment"] != "none":
            steps, grey = {"faded": _curve(0.35, 1), "contrast": _curve(-0.25, 1.25)}.get(p["treatment"], ""), 0.45 if p["treatment"] == "faded" else 0
            if p["treatment"] in ("duotone", "tinted"):
                dark, light = sorted((known.color(doc, "ink" if p["treatment"] == "duotone" else "accent"), known.color(doc, "paper")), key=lambda c: sum(int(c[i : i + 2], 16) for i in (1, 3, 5)))
                channel = lambda c, i: f"{int(c[i : i + 2], 16) / 255:.3f}"
                steps = "<feComponentTransfer>" + "".join(f'<feFunc{f} type="table" tableValues="{channel(dark, i)} {channel(light, i)}"/>' for f, i in (("R", 1), ("G", 3), ("B", 5))) + "</feComponentTransfer>"
            defs += f'<filter id="{id}-f" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="{grey}"/>{steps}</filter>'
            tint = f' filter="url(#{id}-f)"'
        fit_ = "slice" if p["fit"] == "cover" else "meet"
        inner = f'<image href="{escape(href)}" width="{n(w)}" height="{n(h)}" preserveAspectRatio="xMidYMid {fit_}"{tint}/>'
    cut = f' clip-path="url(#{id}-c)"' if clip else ""
    return f"<defs>{defs}</defs><g{cut}>{inner}</g>" if defs else inner


def _paper(doc: Document, uid: str) -> str:
    known, (w, h) = catalog("poster"), sheet(doc)
    p = known.props(doc.nodes[ROOT])
    paper, fade, ink = known.color(doc, p["background"]), known.color(doc, p["gradient"]), known.color(doc, p["textureColor"])
    full = f'width="{w}" height="{h}"'
    out = f'<rect {full} fill="{paper}"/>'
    if fade:
        stops = f'<stop offset="0" stop-color="{paper}"/><stop offset="1" stop-color="{fade}"/>'
        to = {"down": 'x1="0" y1="0" x2="0" y2="1"', "right": 'x1="0" y1="0" x2="1" y2="0"', "diagonal": 'x1="0" y1="0" x2="1" y2="1"'}.get(p["direction"])
        shape = f'<linearGradient id="{uid}-g" {to}>{stops}</linearGradient>' if to else f'<radialGradient id="{uid}-g" cx="0.5" cy="0.42" r="0.75">{stops}</radialGradient>'
        out = f'<defs>{shape}</defs><rect {full} fill="url(#{uid}-g)"/>'
    texture = p["texture"]
    if texture == "rays":
        cx, cy, far = w / 2, h * 0.42, w + h
        beam = lambda i: f"M{n(cx)} {n(cy)}L{n(cx + far * math.cos(i * math.pi / 14))} {n(cy + far * math.sin(i * math.pi / 14))}L{n(cx + far * math.cos((i + 1) * math.pi / 14))} {n(cy + far * math.sin((i + 1) * math.pi / 14))}Z"
        out += f'<path d="{"".join(beam(i) for i in range(0, 28, 2))}" fill="{ink}" opacity="0.1"/>'
    elif texture in ("dots", "lines", "grid"):
        step = min(w, h) / 40
        mark = {
            "dots": f'<circle cx="{n(step / 2)}" cy="{n(step / 2)}" r="{n(step * 0.09)}" fill="{ink}"/>',
            "lines": f'<path d="M0 {n(step / 2)}H{n(step)}" stroke="{ink}" stroke-width="1"/>',
            "grid": f'<path d="M0 0H{n(step)}M0 0V{n(step)}" stroke="{ink}" stroke-width="1"/>',
        }[texture]
        out += f'<defs><pattern id="{uid}-t" width="{n(step)}" height="{n(step)}" patternUnits="userSpaceOnUse">{mark}</pattern></defs><rect {full} fill="url(#{uid}-t)" opacity="0.28"/>'
    elif texture in ("diagonal", "crosshatch", "checks", "waves", "triangles", "confetti"):
        if texture == "confetti":
            down = round(24 * h / w)
            art = f'<path d="{_confetti([(i, j) for j in range(down) for i in range(24)], w / 24, h / down)}" fill="{ink}"/>'
            return out + f'<g opacity="0.3">{art}</g>'
        s = min(w, h) / 24
        line = lambda d: f'<path d="{d}" fill="none" stroke="{ink}" stroke-width="{n(s * 0.09)}"/>'
        slant = f"M{n(-s / 4)} {n(s / 4)}L{n(s / 4)} {n(-s / 4)}M0 {n(s)}L{n(s)} 0M{n(s * 0.75)} {n(s * 1.25)}L{n(s * 1.25)} {n(s * 0.75)}"
        other = f"M{n(-s / 4)} {n(s * 0.75)}L{n(s / 4)} {n(s * 1.25)}M0 0L{n(s)} {n(s)}M{n(s * 0.75)} {n(-s / 4)}L{n(s * 1.25)} {n(s / 4)}"
        mark = {
            "diagonal": line(slant),
            "crosshatch": line(slant + other),
            "checks": f'<path d="M0 0h{n(s / 2)}v{n(s / 2)}h{n(-s / 2)}ZM{n(s / 2)} {n(s / 2)}h{n(s / 2)}v{n(s / 2)}h{n(-s / 2)}Z" fill="{ink}" opacity="0.4"/>',
            "waves": line(f"M0 {n(s / 2)}Q{n(s / 4)} {n(s / 5)} {n(s / 2)} {n(s / 2)}T{n(s)} {n(s / 2)}"),
            "triangles": f'<path d="M{n(s * 0.3)} {n(s * 0.65)}h{n(s * 0.4)}l{n(-s * 0.2)} {n(-s * 0.35)}Z" fill="{ink}"/>',
        }[texture]
        out += f'<defs><pattern id="{uid}-t" width="{n(s)}" height="{n(s)}" patternUnits="userSpaceOnUse">{mark}</pattern></defs><rect {full} fill="url(#{uid}-t)" opacity="0.28"/>'
    return out


def _grain(doc: Document, uid: str) -> str:
    """Paper grain lies on top of everything, like it does in print."""
    known, (w, h) = catalog("poster"), sheet(doc)
    p = known.props(doc.nodes[ROOT])
    if p["texture"] != "grain":
        return ""
    r, g, b = (int(known.color(doc, p["textureColor"])[i : i + 2], 16) / 255 for i in (1, 3, 5))
    matrix = f"0 0 0 0 {r:.3f} 0 0 0 0 {g:.3f} 0 0 0 0 {b:.3f} 0.9 0.9 0 0 -0.86"
    noise = f'<feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="7"/><feColorMatrix values="{matrix}"/>'
    return f'<filter id="{uid}-n" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">{noise}</filter><rect width="{w}" height="{h}" filter="url(#{uid}-n)" opacity="0.3"/>'


def fonts_used(doc: Document) -> list[tuple[str, dict]]:
    used = {}
    for node in doc.nodes.values():
        p = catalog("poster").props(node)
        if "font" in p:
            type_ = face(p["font"], p.get("bold", True))
            used[type_["file"]] = (p["font"], type_)
    return [used[k] for k in sorted(used)]


def render(doc: Document, picture=lambda src: f"/api/studio/assets/{src}", embed_fonts=False, uid="p", ids=False) -> str:
    """picture(src): the address or data URI of an uploaded picture. embed_fonts: for a file that stands on its own.
    ids: mark each layer, so that the board can move it while it is dragged."""
    w, h = sheet(doc)
    style = ""
    if embed_fonts:
        data = lambda f: base64.b64encode((FONT_FOLDER / f["file"]).read_bytes()).decode()
        style = "<style>" + "".join(f'@font-face{{font-family:"{name}";font-weight:{f["weight"]};src:url(data:font/woff2;base64,{data(f)}) format("woff2")}}' for name, f in fonts_used(doc)) + "</style>"
    mark = lambda id, layer: f'<g data-layer="{id}">{layer}</g>' if ids else layer
    layers = "".join(mark(id, _layer(doc, doc.nodes[id], uid, picture)) for id in doc.nodes[ROOT].children)
    clip = f'<clipPath id="{uid}-s"><rect width="{w}" height="{h}"/></clipPath>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">{style}<defs>{clip}</defs><g clip-path="url(#{uid}-s)">{_paper(doc, uid)}{layers}{_grain(doc, uid)}</g></svg>'


assert set(FONTS) == set(catalog("poster").data["fonts"])
