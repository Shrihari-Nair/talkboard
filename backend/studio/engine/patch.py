"""What changed between two revisions, as JSON Patch (RFC 6902)."""

from .model import Document


def _key(raw: str) -> str:
    return raw.replace("~", "~0").replace("/", "~1")


def json_patch(old: Document, new: Document) -> list[dict]:
    patch = [{"op": "replace", "path": "/rev", "value": new.rev}]
    if old.theme != new.theme:
        patch.append({"op": "replace", "path": "/theme", "value": new.theme})
    for id in old.nodes.keys() - new.nodes.keys():
        patch.append({"op": "remove", "path": f"/nodes/{id}"})
    for id, node in new.nodes.items():
        before = old.nodes.get(id)
        if before is None or before.component != node.component:
            patch.append({"op": "add", "path": f"/nodes/{id}", "value": node.model_dump()})
            continue
        if before.children != node.children:
            patch.append({"op": "replace", "path": f"/nodes/{id}/children", "value": node.children})
        for key in before.props.keys() - node.props.keys():
            patch.append({"op": "remove", "path": f"/nodes/{id}/props/{_key(key)}"})
        for key, value in node.props.items():
            if key not in before.props or before.props[key] != value or type(before.props[key]) is not type(value):
                patch.append({"op": "add", "path": f"/nodes/{id}/props/{_key(key)}", "value": value})
    return patch
