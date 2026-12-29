"""Themes can be read, the options of the whole design work, and every shape in the catalog is drawn."""

import re

import pytest

from samples import add, batch, document
from studio.engine.catalog import catalog
from studio.engine.color import contrast
from studio.engine.export.react import export
from studio.engine.export.svg import render
from studio.engine.ops import OpError, SetProp, apply_batch, new_history

UI, POSTER = catalog("ui"), catalog("poster")
BRANDS = ["#ffe000", "#101010", "#ffffff", "#7a3cff", "#00a878", "#ff5a5f"]
root = lambda key, value: SetProp(node_id="root", key=key, value=value)


def unreadable(c):
    pairs = [(a, b) for a in ("text", "muted", "primary") for b in ("background", "surface")]
    pairs += [("onPrimary", "primary"), ("text", "subtle"), ("primary", "subtle")]
    pairs += [("background", tone) for tone in ("accent", "danger", "success")]
    return [(a, b, round(contrast(c[a], c[b]), 2)) for a, b in pairs if contrast(c[a], c[b]) < 4.5]


@pytest.mark.parametrize("theme", [t for t in UI.themes if t not in ("light", "dark")])  # those two are older than this rule
def test_screen_themes_can_be_read(theme):
    assert not unreadable(UI.themes[theme]["colors"])


@pytest.mark.parametrize("theme", list(POSTER.themes)[8:])  # the first eight are older than this rule
def test_poster_themes_can_be_read(theme):
    c = POSTER.themes[theme]["colors"]
    assert contrast(c["ink"], c["paper"]) >= 4.5 and contrast(c["accent"], c["paper"]) >= 3


@pytest.mark.parametrize("brand", BRANDS)
def test_any_brand_color_can_be_read(brand):
    for theme in UI.themes:
        css = UI.css(document("ui", [root("brand", brand)], theme))
        assert css["--color-primary"] == brand
        assert contrast(css["--color-onPrimary"], brand) >= 4.5
        assert min(contrast(css["--color-link"], css[f"--color-{b}"]) for b in ("background", "surface")) >= 4.5, theme


def test_brand_color_of_a_poster():
    doc = document("poster", [root("brand", "#00a878"), add("b", "Badge")])
    assert "#00a878" in render(doc)


def test_font_and_corners_replace_those_of_the_theme():
    plain = UI.css(document("ui"))
    css = UI.css(document("ui", [root("font", "lora"), root("corners", "sharp")]))
    assert "Lora" in css["--font"] and "Lora" not in plain["--font"]
    assert css["--radius-button"] != plain["--radius-button"] and css["--radius-full"] == plain["--radius-full"]


@pytest.mark.parametrize("key, value", [("brand", "red"), ("brand", "#fff;}"), ("font", "Comic Sans"), ("corners", "8px")])
def test_wrong_looks_are_refused(key, value):
    with pytest.raises(OpError):
        document("ui", [root(key, value)])


def test_the_look_belongs_to_the_whole_design():
    history = new_history(document("ui", [add("c", "Column")]))
    with pytest.raises(OpError):
        apply_batch(history, batch([SetProp(node_id="c", key="brand", value="#00a878")], base_rev=history.doc.rev))
    assert not re.search(r"brand|corners=", export(document("ui", [root("brand", "#00a878"), root("corners", "pill")]))["Screen.tsx"])


@pytest.mark.parametrize("component, key", [("Shape", "kind"), ("Badge", "shape"), ("Photo", "mask"), ("Photo", "treatment"), ("Headline", "style"), ("Headline", "case"), ("Poster", "texture"), ("Poster", "format")])
def test_every_option_is_drawn(component, key):
    known = {}
    for value in POSTER.choices(POSTER.component(component)["props"][key]):
        ops = [root(key, value)] if component == "Poster" else [add("n", component, **{key: value})]
        svg = render(document("poster", ops))
        assert component == "Photo" or svg not in known, f"{value} looks like {known.get(svg)}"
        known[svg] = value


def test_a_wrong_icon_name_gets_a_short_answer():
    with pytest.raises(OpError) as err:
        document("ui", [add("i", "Icon", name="pie-chart")])
    assert "chart-pie" in err.value.message and len(err.value.message) < 250


def test_the_agent_may_count_too_far_but_not_the_page():
    op = add("n", "Text").model_copy(update={"index": 9})
    history = new_history(document("ui"))
    with pytest.raises(OpError):
        apply_batch(history, batch([op]))
    apply_batch(history, batch([op], "agent"))
    assert history.doc.nodes["root"].children == ["n"]
