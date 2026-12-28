import pytest

from samples import add, batch, document, random_document, template
from studio.engine.lint import RULES, errors, fixed, lint
from studio.engine.ops import SetProp, apply_batch, new_history
from studio.templates import TEMPLATES

# rule: a design that breaks it, and one that does not
UI = {
    "contrast": ([add("t", "Text", color="onPrimary")], [add("t", "Text")]),
    "touch-target": ([add("b", "Button", size="sm")], [add("b", "Button")]),
    "missing-label": ([add("b", "Button", label="", icon="x")], [add("b", "Button", label="", icon="x", accessibleLabel="Close")]),
    "spacing": (
        [op for i, gap in enumerate(["sm", "sm", "lg"]) for op in (add(f"c{i}", "Card", gap=gap), add(f"p{i}", "Text", f"c{i}"), add(f"q{i}", "Text", f"c{i}"))],
        [op for i in range(3) for op in (add(f"c{i}", "Card"), add(f"p{i}", "Text", f"c{i}"), add(f"q{i}", "Text", f"c{i}"))],
    ),
    "primary-action": ([add("a", "Button"), add("b", "Button")], [add("a", "Button"), add("b", "Button", variant="outline")]),
    "empty-container": ([add("t", "Text"), add("r", "Row")], [add("r", "Row"), add("t", "Text", "r")]),
}
HEAD = add("h", "Headline", text="Big", x=2, y=2, w=20, h=8)
POSTER = {
    "contrast": ([add("h", "Headline", color="soft")], [HEAD]),
    "safe-area": ([add("h", "Headline", x=-4)], [HEAD]),
    "overlap": ([HEAD, add("p", "Headline", text="Over", x=2, y=2, w=20, h=7)], [HEAD, add("p", "Paragraph", y=16)]),
    "overflow": ([HEAD, add("p", "Paragraph", text="word " * 80, size="xl", y=14, h=5)], [HEAD, add("p", "Paragraph", y=14)]),
    "headline": ([add("p", "Paragraph")], [HEAD, add("p", "Paragraph")]),
    "missing-label": ([HEAD, add("f", "Photo", y=12)], [HEAD, add("f", "Photo", y=12, alt="A pear")]),
}
FIXED = {"ui": {"contrast", "touch-target", "spacing", "empty-container"}, "poster": {"contrast", "safe-area", "overflow"}}


@pytest.mark.parametrize("type, rule", [("ui", r) for r in UI] + [("poster", r) for r in POSTER])
def test_rule(type, rule):
    bad, good = {"ui": UI, "poster": POSTER}[type][rule]
    found = [i for i in lint(document(type, bad)) if i.rule == rule]
    assert found and not [i for i in lint(document(type, good)) if i.rule == rule]
    assert bool(found[0].fix) == (rule in FIXED[type])
    if found[0].fix:
        assert rule not in {i.rule for i in lint(fixed(document(type, bad), found[0]))}


def test_every_rule_is_tested():
    assert len(UI) == len(RULES["ui"]) and len(POSTER) == len(RULES["poster"])


def test_a_fix_never_adds_an_error():
    for seed in range(40):
        doc = random_document(seed, ["ui", "poster"][seed % 2])
        before = lint(doc)
        for issue in before:
            if issue.fix:
                assert errors(lint(fixed(doc, issue))) <= errors(before)


@pytest.mark.parametrize("type, name", [(t, n) for t in TEMPLATES for n in TEMPLATES[t]])
def test_templates_are_clean(type, name):
    assert lint(template(type, name)) == []


@pytest.mark.parametrize("format", ["tall", "square", "landscape", "post", "portrait"])
def test_poster_templates_have_no_errors_in_any_format(format):
    for name in TEMPLATES["poster"]:
        history = new_history(template("poster", name))
        apply_batch(history, batch([SetProp(node_id="root", key="format", value=format)]))
        assert not [i.message for i in lint(history.doc) if i.severity == "error"], name
