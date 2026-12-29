"""Designs for the tests: the templates, plus random ones that are the same on every run."""

import random
from uuid import uuid4

from studio.engine.catalog import FONTS, ICONS, catalog
from studio.engine.model import Node
from studio.engine.ops import AddNode, OpBatch, SetProp, apply_batch, new_history
from studio.templates import TEMPLATES

NASTY = ['"><script>alert(1)</script>', "{process.exit()}", "`${x}` \\ \u2028 \n two", "a & b &amp; 'c'", "", "🙂 Ünï", "*/ </style> //"]


def batch(ops, actor="user", base_rev=0, run_id=None):
    return OpBatch(batch_id=uuid4().hex, base_rev=base_rev, actor=actor, run_id=run_id, ops=ops)


def document(type="ui", ops=(), theme=None):
    history = new_history(catalog(type).new_document("doc"))
    if ops:
        apply_batch(history, batch(list(ops)))
    if theme:
        history.doc.theme = theme
    return history.doc


def add(id, component, parent="root", **props):
    return AddNode(node=Node(id=id, component=component, props=props), parent_id=parent)


def value(type, spec, rng):
    known = catalog(type)
    if choices := known.choices(spec):
        return rng.choice(choices)
    if spec["type"] == "bool":
        return rng.random() < 0.5
    if spec["type"] == "int":
        return rng.randint(spec["min"], spec["max"])
    if spec["type"] == "path":
        return "M0 0L10 10"
    if spec["type"] == "url":
        return "https://example.com/a.png?b=1&c=2"
    if spec["type"] == "asset":
        return ""
    if spec["type"] == "hex":
        return rng.choice(["", "#7a3cff", "#ffe000"])
    return rng.choice([*NASTY, "Plain words"])[: spec["max"]]


def random_document(seed, type="ui", size=30):
    rng, known = random.Random(seed), catalog(type)
    parents, ops = ["root"], []
    names = [n for n, c in known.components.items() if not c.get("rootOnly")]
    for i in range(size):
        name = rng.choice(names)
        props = {k: value(type, s, rng) for k, s in known.component(name)["props"].items() if not s.get("root") and rng.random() < 0.5}
        ops.append(add(f"n{i}", name, rng.choice(parents), **props))
        if known.component(name).get("container"):
            parents.append(f"n{i}")
    return document(type, ops, rng.choice(list(known.themes)))


def template(type, name):
    return document(type, TEMPLATES[type][name][1])


def repeated():
    ops = []
    for i, (title, note) in enumerate([("One", "first"), ("Two & a half", "second"), ("Three", "third")]):
        ops += [add(f"c{i}", "Card", elevation=["low", "low", "high"][i]), add(f"a{i}", "Text", f"c{i}", text=title, variant="heading"), add(f"b{i}", "Text", f"c{i}", text=note)]
    return document("ui", ops)


UI = {name: lambda name=name: template("ui", name) for name in TEMPLATES["ui"]} | {"empty": document, "repeated": repeated} | {f"random{i}": lambda i=i: random_document(i) for i in range(15)}
