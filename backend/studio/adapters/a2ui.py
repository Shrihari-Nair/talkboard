"""Describes designs and edit panels as A2UI v1.0 messages. The only file that knows that format."""

from ..engine.catalog import catalog
from ..engine.lint import Issue
from ..engine.model import ROOT, Document, Node

VERSION = "1.0"
CANVAS, PANEL = "canvas", "panel"
PANEL_CATALOG = "talkboard.local/catalogs/panel/v1"


def _message(kind: str, surface: str, **body) -> dict:
    return {"version": VERSION, kind: {"surfaceId": surface, **body}}


# ---- the canvas


def _component(doc: Document, node: Node) -> dict:
    out = {"id": node.id, "component": node.component, **node.props}
    return out | {"children": node.children} if catalog(doc.type).component(node.component).get("container") else out


def canvas_messages(old: Document | None, new: Document) -> list[dict]:
    """The whole design the first time, after that only the components that changed."""
    if old is None:
        return [_message("createSurface", CANVAS, catalogId=new.catalog_id, components=[_component(new, n) for n in new.nodes.values()])]
    changed = [_component(new, n) for id, n in new.nodes.items() if old.nodes.get(id) != n]
    return [_message("updateComponents", CANVAS, components=changed)] if changed else []


# ---- the panel


PLACE = ("x", "y", "w", "h", "rotate")


def panel_messages(doc: Document, node_id: str, issues: list[Issue], options: list[dict], first: bool) -> list[dict]:
    """The controls for a node, made from the catalog alone. Then what the linter found, and the agent's suggestions."""
    known = catalog(doc.type)
    node = doc.nodes.get(node_id) or doc.nodes[ROOT]
    spec, values = known.component(node.component), known.props(node)
    parts: list[dict] = []

    def put(id: str, component: str, **props) -> str:
        parts.append({"id": id, "component": component, **props})
        return id

    def control(key: str) -> str:
        return put(f"p_{node.id}_{key}", **_control(doc, known, node.id, key, spec["props"][key]))

    keys = [k for k in spec["props"] if k not in PLACE and not spec["props"][k].get("root")]
    place = [k for k in spec["props"] if k in PLACE]
    body = [put("head", "Heading", title="Screen" if (node.id, doc.type) == (ROOT, "ui") else node.component, note="The whole phone screen." if (node.id, doc.type) == (ROOT, "ui") else spec["description"], icon=spec["icon"])]
    if options:
        cards = [
            put(f"option_{i}", "OptionCard", title=o["title"], note=o["note"], action=_event("apply_option", index=i)) for i, o in enumerate(options)
        ]
        body.insert(0, put("options", "Group", title="Pick one", children=cards))
    if node.id == ROOT:
        shown = ("background", "primary", "accent", "subtle", "text") if doc.type == "ui" else known.data["colors"]
        themes = [{"value": k, "label": t["label"], "colors": [t["colors"][c] for c in shown]} for k, t in known.themes.items()]
        whole = [k for k in spec["props"] if spec["props"][k].get("root")]
        body.append(put("theme", "Themes", label="Theme", value={"@path": "/theme"}, options=themes, action=_event("set_theme", value={"@path": "/theme"})))
        body.append(put("look", "Group", title="", children=[control(k) for k in whole]))
    body.append(put(f"props_{node.id}", "Group", title="", children=[control(k) for k in keys]))
    if place:
        body.append(put(f"place_{node.id}", "Group", title="Place", columns=2, children=[control(k) for k in place]))
    if issues:  # for the whole design they come first, for a single node they must not push away what is being typed in
        mine = sorted(issues, key=lambda i: i.node_id != node.id)
        cards = [_issue(put, doc, n, i) for n, i in enumerate(mine[:12])]
        checks = put("checks", "Group", title=f"{len(issues)} to check", children=cards)
        body.insert(body.index("head") + 1 if node.id == ROOT else len(body), checks)
    put(ROOT, "Stack", children=body)
    data = {"props": values, "theme": doc.theme}
    if first:
        return [_message("createSurface", PANEL, catalogId=PANEL_CATALOG, components=parts, dataModel=data)]
    return [_message("updateDataModel", PANEL, path="/", value=data), _message("updateComponents", PANEL, components=parts)]


def _event(event: str, **context) -> dict:
    return {"event": {"name": event, "context": context}}


def _issue(put, doc: Document, n: int, issue: Issue) -> str:
    more = {"fixLabel": issue.fix_label, "fix": _event("apply_fix", rule=issue.rule, node_id=issue.node_id)} if issue.fix else {}
    return put(f"issue_{n}", "IssueCard", severity=issue.severity, message=issue.message, show=_event("select", node_id=issue.node_id), **more)


def _control(doc: Document, known, node_id: str, key: str, spec: dict) -> dict:
    bound = {"@path": f"/props/{key}"}
    common = {"label": spec["label"], "value": bound, "action": _event("set_prop", node_id=node_id, key=key, value=bound)}
    kind = spec["type"]
    if kind == "bool":
        return {"component": "Toggle", **common}
    if kind == "int":
        return {"component": "Stepper", "min": spec["min"], "max": spec["max"], **common}
    if kind == "icon":
        return {"component": "IconPicker", **common}
    if kind == "hex":
        return {"component": "ColorInput", "shown": known.color(doc, "primary" if doc.type == "ui" else "accent"), **common}
    if kind == "asset":
        return {"component": "PictureInput", **common}
    if kind == "color":
        return {"component": "Swatches", "options": [{"value": c, "label": c, "color": known.color(doc, c) or ""} for c in known.choices(spec)], **common}
    if choices := known.choices(spec):
        named = known.data.get(spec.get("group"), {})  # formats, typefaces and corners have names of their own
        labels = {c: named[c]["label"] if c in named else "As the theme" if c == "theme" else c.replace("-", " ") if kind != "font" else c for c in choices}
        return {"component": "Choice", "font": kind == "font", "options": [{"value": c, "label": labels[c]} for c in choices], **common}
    return {"component": "TextInput", "multiline": bool(spec.get("multiline")) or kind == "path", "max": spec.get("max", 8000), **common}

