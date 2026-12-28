"""What a design may consist of. Everything about components comes from catalog/*.json."""

import json
import re
from functools import cache
from pathlib import Path

from .model import Document, Node, OpError

FOLDER = Path(__file__).parents[3] / "catalog"
ICONS = json.loads((FOLDER / "icons.json").read_text("utf-8"))
FONTS = json.loads((FOLDER / "fonts.json").read_text("utf-8"))
CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff\ufffe\uffff]")  # not allowed in SVG
HTTPS = re.compile(r"https://[^\s\"'<>\\]{1,2000}")
ASSET = re.compile(r"[0-9a-f]{64}\.(png|jpg|webp)")
PATH = re.compile(r"\s*[Mm][MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]{0,8000}")


class Catalog:
    def __init__(self, data: dict):
        self.data = data
        self.id, self.type, self.root = data["id"], data["type"], data["root"]
        self.components, self.themes = data["components"], data["themes"]

    def component(self, name: str) -> dict:
        if name not in self.components:
            raise OpError("UNKNOWN_COMPONENT", f'There is no component "{name}". Use one of: {", ".join(self.components)}')
        return self.components[name]

    def choices(self, spec: dict) -> list | None:
        """The allowed values, for props that have a fixed set."""
        kind, extra = spec["type"], ["none"] if spec.get("none") else []
        if kind == "enum":
            return spec["values"]
        if kind == "token":
            return list(self.data["formats"] if spec["group"] == "formats" else self.data["tokens"][spec["group"]])
        if kind == "color":
            return extra + self.data["colors"]
        if kind == "font":
            return self.data["fonts"]
        if kind == "icon":
            return ["none", *ICONS]
        return None

    def check_prop(self, component: str, key: str, value):
        props = self.component(component)["props"]
        if key not in props:
            raise OpError("UNKNOWN_PROP", f'{component} has no prop "{key}". It has: {", ".join(props)}')
        spec, kind = props[key], props[key]["type"]
        bad = lambda want: OpError("INVALID_VALUE", f"{component}.{key} must be {want}, not {json.dumps(value)[:80]}")
        if (choices := self.choices(spec)) is not None:
            if not isinstance(value, str) or value not in choices:
                raise bad(f"one of {', '.join(choices)}")
        elif kind == "bool":
            if not isinstance(value, bool):
                raise bad("true or false")
        elif kind == "int":
            if isinstance(value, bool) or not isinstance(value, int) or not spec["min"] <= value <= spec["max"]:
                raise bad(f"a whole number from {spec['min']} to {spec['max']}")
        elif not isinstance(value, str) or CONTROL.search(value):
            raise bad("plain text")
        elif kind == "string" and len(value) > spec["max"]:
            raise bad(f"at most {spec['max']} characters")
        elif kind == "url" and value and not HTTPS.fullmatch(value):
            raise bad("an https address")
        elif kind == "asset" and value and not ASSET.fullmatch(value):
            raise bad("an uploaded picture")
        elif kind == "path" and not PATH.fullmatch(value):
            raise bad("SVG path data that starts with M, at most 8000 characters")

    def check_theme(self, theme: str):
        if theme not in self.themes:
            raise OpError("UNKNOWN_THEME", f'There is no theme "{theme}". Use one of: {", ".join(self.themes)}')

    def check(self, doc: Document):
        """Everything in the document fits this catalog."""
        self.check_theme(doc.theme)
        for node in doc.nodes.values():
            spec = self.component(node.component)
            if node.children and not spec.get("container"):
                raise OpError("NOT_A_CONTAINER", f"{node.component} cannot have children")
            for key, value in node.props.items():
                self.check_prop(node.component, key, value)

    def props(self, node: Node) -> dict:
        """All props of a node, with the defaults filled in."""
        return {k: node.props.get(k, spec["default"]) for k, spec in self.component(node.component)["props"].items()}

    def color(self, doc: Document, token: str) -> str | None:
        return self.themes[doc.theme]["colors"].get(token)

    def css(self, theme: str) -> dict[str, str]:
        """The tokens and a theme as CSS variables, for the components in frontend/studio/src/kit."""
        names = {"spacing": "space", "radius": "radius", "imageHeight": "image", "controlHeight": "control", "iconSize": "icon"}
        out = {"--color-none": "transparent"} | {f"--color-{k}": v for k, v in self.themes[theme]["colors"].items()}
        out |= {f"--{names[g]}-{k}": f"{v}px" for g, sizes in self.data["tokens"].items() for k, v in sizes.items()}
        for name, style in self.data["typeScale"].items():
            out |= {f"--text-{name}-size": f"{style['size']}px", f"--text-{name}-weight": str(style["weight"])}
        out |= {"--control-text-sm": "14px", "--control-text-md": "16px", "--control-text-lg": "17px", "--control-text-xl": "19px"}
        return out | {"--font": '"Onest", system-ui, sans-serif'}

    def new_document(self, id: str) -> Document:
        root = Node(id="root", component=self.root, props=dict(self.data["rootProps"]))
        return Document(id=id, type=self.type, catalog_id=self.id, theme=next(iter(self.themes)), nodes={"root": root})


@cache
def catalog(type: str) -> Catalog:
    return Catalog(json.loads((FOLDER / f"{type}.json").read_text("utf-8")))
