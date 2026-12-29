"""Exports a UI design as React: document -> checked tree -> intermediate form -> TSX."""

import json
import re
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

from ..catalog import ICONS, catalog
from ..model import ROOT, Document, Node, check_tree

KIT = Path(__file__).parents[4] / "frontend" / "studio" / "src" / "kit"
WIDE = 110  # a tag that is longer gets one line per prop
PLAIN = re.compile(r"[^\"&\\{}<>\x00-\x1f\u2028\u2029]*")  # text that JSX reads back unchanged between quotes


# ---- the intermediate form


@dataclass(frozen=True)
class Param:
    """A value that the extracted component receives from outside."""

    name: str


@dataclass
class Element:
    tag: str
    props: list[tuple[str, object]] = field(default_factory=list)
    children: list["Element"] = field(default_factory=list)


@dataclass
class Part:
    """A component of its own, for a group that appears three times or more next to each other."""

    name: str
    params: list[tuple[str, str]]  # name and TypeScript type
    body: Element


@dataclass
class Screen:
    root: Element
    parts: list[Part]


def _shape(doc: Document, id: str) -> tuple:
    node = doc.nodes[id]
    return node.component, tuple(_shape(doc, c) for c in node.children)


def _element(doc: Document, node: Node, children) -> Element:
    defaults = catalog(doc.type).component(node.component)["props"]
    props = [(k, node.props[k]) for k, spec in defaults.items() if k in node.props and node.props[k] != spec["default"] and not spec.get("root")]
    return Element(node.component, props, children)


def to_ir(doc: Document) -> Screen:
    check_tree(doc)
    catalog(doc.type).check(doc)
    parts: list[Part] = []

    def build(id: str) -> Element:
        node = doc.nodes[id]
        shapes = {c: _shape(doc, c) for c in node.children if doc.nodes[c].children}
        often = {s for s, count in Counter(shapes.values()).items() if count >= 3}
        ready = {}
        for shape in dict.fromkeys(shapes.values()):
            if shape in often:
                ready |= _extract(doc, [c for c in shapes if shapes[c] == shape], parts)
        return _element(doc, node, [ready[c] if c in ready else build(c) for c in node.children])

    return Screen(build(ROOT), parts)


def _extract(doc: Document, ids: list[str], parts: list[Part]) -> dict[str, Element]:
    """Turns groups of the same shape into one component. What differs between them becomes a parameter."""
    known, params, used = catalog(doc.type), [], {id: Element("") for id in ids}

    def body(same: list[str]) -> Element:
        nodes = [doc.nodes[id] for id in same]
        element = Element(nodes[0].component)
        values = [known.props(n) for n in nodes]
        for key, spec in known.component(nodes[0].component)["props"].items():
            if all(v[key] == values[0][key] for v in values):
                if values[0][key] != spec["default"]:
                    element.props.append((key, values[0][key]))
                continue
            taken = {name for name, _ in params}
            name = next(n for n in [key, *(f"{key}{i}" for i in range(2, 999))] if n not in taken)
            simple = {"string": "string", "url": "string", "bool": "boolean"}
            params.append((name, simple.get(spec["type"]) or f'{nodes[0].component}Props["{key}"]'))
            element.props.append((key, Param(name)))
            for id, value in zip(ids, values):
                used[id].props.append((name, value[key]))
        element.children = [body(list(group)) for group in zip(*(n.children for n in nodes))]
        return element

    built = body(ids)
    count = sum(p.name.rstrip("0123456789") == f"{built.tag}Item" for p in parts)
    name = f"{built.tag}Item{count + 1 if count else ''}"
    parts.append(Part(name, params, built))
    for element in used.values():
        element.tag = name
    return used


# ---- TSX


def _literal(text: str) -> str:
    return json.dumps(text, ensure_ascii=False).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")


def _prop(key: str, value) -> str:
    if isinstance(value, Param):
        return f"{key}={{{value.name}}}"
    if value is True:
        return key
    if isinstance(value, str):
        return f'{key}="{value}"' if PLAIN.fullmatch(value) else f"{key}={{{_literal(value)}}}"
    return f"{key}={{{json.dumps(value)}}}"


def _print(element: Element, depth: int) -> str:
    pad, props = "  " * depth, [_prop(k, v) for k, v in element.props]
    end = ">" if element.children else " />"
    head = pad + " ".join([f"<{element.tag}", *props]) + end
    if len(head) > WIDE and props:
        head = "\n".join([f"{pad}<{element.tag}", *(f"{pad}  {p}" for p in props), pad + end.strip()])
    if not element.children:
        return head
    return "\n".join([head, *(_print(c, depth + 1) for c in element.children), f"{pad}</{element.tag}>"])


def _tags(element: Element):
    yield element.tag
    for child in element.children:
        yield from _tags(child)


def to_tsx(screen: Screen) -> str:
    own = {p.name for p in screen.parts}
    tags = {t for e in [screen.root, *(p.body for p in screen.parts)] for t in _tags(e)} - own
    types = {t.split("Props[")[0] for p in screen.parts for _, t in p.params if "Props[" in t}
    lines = ['import "./theme.css";', 'import "./kit/kit.css";']
    for tag in sorted(tags | types):
        names = [tag] * (tag in tags) + [f"type {tag}Props"] * (tag in types)
        lines.append(f'import {{ {", ".join(names)} }} from "./kit/{tag}";')
    out = "\n".join(lines) + "\n"
    for part in screen.parts:
        fields = "".join(f"  {name}: {type_};\n" for name, type_ in part.params)
        takes = f"{{ {', '.join(name for name, _ in part.params)} }}: {part.name}Props" if part.params else ""
        out += (f"\ntype {part.name}Props = {{\n{fields}}};\n" if part.params else "") + f"\nfunction {part.name}({takes}) {{\n  return (\n{_print(part.body, 2)}\n  );\n}}\n"
    return out + f'\nexport default function Screen() {{\n  return (\n    <main className="screen">\n{_print(screen.root, 3)}\n    </main>\n  );\n}}\n'


# ---- files


def _theme_css(doc: Document) -> str:
    known = catalog(doc.type)
    lines = "".join(f"  {k}: {v};\n" for k, v in known.css(doc).items())
    type_ = known.typeface(doc)
    fonts = " and ".join(f"{f} (free, npm: @fontsource/{f.lower().replace(' ', '-')})" for f in dict.fromkeys((type_["heading"], type_["body"])))
    return f"/* Fonts: {fonts}. Without them the system font is used. */\n:root {{\n{lines}}}\n\nbody {{\n  margin: 0;\n}}\n"


def export(doc: Document) -> dict[str, str]:
    """All files by path. The same document always gives the same files."""
    tsx = to_tsx(to_ir(doc))
    files, queue = {"Screen.tsx": tsx, "theme.css": _theme_css(doc)}, re.findall(r'from "\./kit/(\w+)"', tsx)
    for name in queue:  # only the components that are used, and what those import
        path = f"kit/{name}.tsx" if (KIT / f"{name}.tsx").exists() else f"kit/{name}.ts"
        if path in files:
            continue
        files[path] = (KIT / path.removeprefix("kit/")).read_text("utf-8")
        queue += re.findall(r'from "\./(\w+)"', files[path])
    if "kit/icons.ts" in files:
        del files["kit/icons.ts"]
        files["kit/icons.ts"] = _icons(doc, "".join(files.values()))
    files["kit/kit.css"] = (KIT / "kit.css").read_text("utf-8")
    return dict(sorted(files.items()))


def _icons(doc: Document, code: str) -> str:
    known, used = catalog(doc.type), set(re.findall(r'"([\w-]+)"', code)) & ICONS.keys()  # some components bring icons of their own
    for node in doc.nodes.values():
        specs = known.component(node.component)["props"]
        icons = [k for k, spec in specs.items() if spec["type"] == "icon"]
        used |= {name for k in icons for name in (specs[k]["default"], known.props(node)[k]) if name in ICONS}
    used |= {"star"}  # what Icon shows by default
    lines = "".join(f'  "{name}": {_literal(ICONS[name])},\n' for name in sorted(used))
    return f"// Icons: Lucide (ISC license).\nexport const icons = {{\n{lines}}};\n\nexport type IconName = keyof typeof icons;\n"
