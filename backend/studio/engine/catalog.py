"""What a design may consist of. Everything about components comes from catalog/*.json."""

import json
import re
from difflib import get_close_matches
from functools import cache
from pathlib import Path

from .color import contrast, readable
from .model import ROOT, Document, Node, OpError

FOLDER = Path(__file__).parents[3] / "catalog"
ICONS = json.loads((FOLDER / "icons.json").read_text("utf-8"))
FONTS = json.loads((FOLDER / "fonts.json").read_text("utf-8"))
CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff\ufffe\uffff]")  # not allowed in SVG
HTTPS = re.compile(r"https://[^\s\"'<>\\]{1,2000}")
ASSET = re.compile(r"[0-9a-f]{64}\.(png|jpg|webp)")
HEX = re.compile(r"#[0-9a-fA-F]{6}")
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
        kind, extra = spec["type"], ["none"] if spec.get("none") else ["theme"] if spec.get("theme") else []
        if kind == "enum":
            return spec["values"]
        if kind == "token":
            return extra + list(self.data.get(spec["group"]) or self.data["tokens"][spec["group"]])
        if kind == "color":
            return extra + self.data["colors"]
        if kind == "font":
            return self.data["fonts"]
        if kind == "icon":
            return ["none", *ICONS]
        return None

    def check_prop(self, component: str, key: str, value, root=False):
        props = self.component(component)["props"]
        if key not in props:
            raise OpError("UNKNOWN_PROP", f'{component} has no prop "{key}". It has: {", ".join(props)}')
        spec, kind = props[key], props[key]["type"]
        if spec.get("root") and not root:
            raise OpError("ROOT_PROP", f"{key} belongs to the whole design: set it on the root")
        bad = lambda want: OpError("INVALID_VALUE", f"{component}.{key} must be {want}, not {json.dumps(value)[:80]}")
        if (choices := self.choices(spec)) is not None:
            if not isinstance(value, str) or value not in choices:
                near = get_close_matches(str(value), choices, 8, 0.5) if len(choices) > 40 else choices  # 300 icon names help nobody
                raise bad(f"one of {', '.join(near)}" if near else "one of the names you were told, or none")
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
        elif kind == "hex" and value and not HEX.fullmatch(value):
            raise bad('a color such as #1a7f5a, or ""')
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
                self.check_prop(node.component, key, value, node.id == ROOT)

    def props(self, node: Node) -> dict:
        """All props of a node, with the defaults filled in."""
        return {k: node.props.get(k, spec["default"]) for k, spec in self.component(node.component)["props"].items()}

    def colors(self, doc: Document) -> dict[str, str]:
        """The colors of the theme, with the user's own color in place of the main one."""
        colors, brand = self.themes[doc.theme]["colors"], self.props(doc.nodes[ROOT])["brand"].lower()
        if not brand:
            return colors
        if self.type == "poster":
            return {**colors, "accent": brand}
        return {**colors, "primary": brand, "onPrimary": max("#ffffff", "#111111", key=lambda c: contrast(c, brand))}

    def color(self, doc: Document, token: str) -> str | None:
        return self.colors(doc).get(token)

    def typeface(self, doc: Document) -> dict:
        font = self.props(doc.nodes[ROOT])["font"]
        return self.data["typefaces"][self.themes[doc.theme]["font"] if font == "theme" else font]

    def look(self, doc: Document) -> dict[str, str]:
        """What the page needs to know besides the design itself."""
        return self.css(doc) if self.type == "ui" else self.colors(doc)

    def css(self, doc: Document) -> dict[str, str]:
        """The tokens and the look of a design as CSS variables, for the components in frontend/studio/src/kit."""
        names = {"spacing": "space", "radius": "radius", "imageHeight": "image", "controlHeight": "control", "iconSize": "icon", "avatarSize": "avatar", "chartHeight": "chart"}
        colors, type_, corners = self.colors(doc), self.typeface(doc), self.props(doc.nodes[ROOT])["corners"]
        out = {"--color-none": "transparent"} | {f"--color-{k}": v for k, v in colors.items()}
        out["--color-link"] = readable(colors["primary"], [colors[c] for c in ("background", "surface", "subtle")])  # a brand color can be too pale for text
        out |= {f"--{names[g]}-{k}": f"{v}px" for g, sizes in self.data["tokens"].items() for k, v in sizes.items()}
        for name, style in self.data["typeScale"].items():
            out |= {f"--text-{name}-size": f"{style['size']}px", f"--text-{name}-weight": str(style["weight"])}
        out |= {"--control-text-sm": "14px", "--control-text-md": "16px", "--control-text-lg": "17px", "--control-text-xl": "19px"}
        corners = self.data["corners"][self.themes[doc.theme]["corners"] if corners == "theme" else corners]
        out |= {f"--radius-{k}": f"{v}px" for k, v in corners.items() if k != "label"}
        return out | {"--font": f'"{type_["body"]}", system-ui, sans-serif', "--font-heading": f'"{type_["heading"]}", system-ui, sans-serif'}

    def new_document(self, id: str) -> Document:
        root = Node(id="root", component=self.root, props=dict(self.data["rootProps"]))
        return Document(id=id, type=self.type, catalog_id=self.id, theme=next(iter(self.themes)), nodes={"root": root})


@cache
def catalog(type: str) -> Catalog:
    return Catalog(json.loads((FOLDER / f"{type}.json").read_text("utf-8")))
