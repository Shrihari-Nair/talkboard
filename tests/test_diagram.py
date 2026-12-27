"""Edits must hit the box the user means, and leave the rest alone."""

import asyncio

import pytest

from diagram import Focus, boxes_of, make_arrow, make_box, update_diagram


class Geometry:
    async def layout(self, elements, direction, ids):
        return {}

    async def measure(self, elements, quick):
        return {"routes": {}, "through": [], "crossings": [], "overlaps": []}


def edit(elements, focus=Focus(), **args):
    return asyncio.run(update_diagram(Geometry(), elements, args, focus))


def labels(done):
    return [b["text"] for b in boxes_of(done.elements)]


def colors(done):
    return {b["text"]: b["strokeColor"] for b in boxes_of(done.elements)}


@pytest.fixture
def board():
    return [make_box("api", "API", x=0, y=0), make_box("database", "Database", x=400, y=0)]


def test_a_renamed_box_does_not_answer_to_its_old_name(board):
    renamed = edit(board, rename=[{"target": "API", "label": "Gateway"}]).elements
    assert labels(edit(renamed, remove=["API"])) == ["Gateway", "Database"]
    both = edit(renamed, add=[{"label": "API", "from": "Gateway"}])
    assert colors(edit(both.elements, style=[{"target": "API", "color": "red"}])) == {**colors(both), "API": "#ef4444"}
    link = next(e for e in both.elements if e["type"] == "arrow")
    assert (link["startBinding"]["elementId"], link["endBinding"]["elementId"]) == ("api", "api_2")


def test_the_old_name_still_counts_within_the_request_that_renames(board):
    done = edit(board, rename=[{"target": "API", "label": "Gateway"}], style=[{"target": "API", "color": "red"}])
    assert colors(done)["Gateway"] == "#ef4444"


def test_boxes_with_the_same_label_are_told_apart_by_id():
    twins = [make_box("worker", "Worker"), make_box("worker_2", "Worker", x=400)]
    assert [b["id"] for b in boxes_of(edit(twins, remove=["worker_2"]).elements)] == ["worker"]
    assert [b["id"] for b in boxes_of(edit(twins, remove=["second worker"]).elements)] == ["worker"]


def test_removes_only_what_was_named(board):
    for name in ("second API", "Refund Database", "the second API box", "Cache"):
        assert not edit(board, remove=[name]).changed, name
    for name in ("API", "the API box", "first api", "the red API box", "last api"):
        assert labels(edit(board, remove=[name])) == ["Database"], name


def test_removes_a_box_with_two_lines_by_its_spoken_name(board):
    board.append(make_box("load", "Load\nBalancer", x=800))
    for name in ("Load Balancer", "Load\nBalancer", "the load balancer box", "first Load\nBalancer", "load"):
        assert labels(edit(board, remove=[name])) == ["API", "Database"], name


def test_delete_this_means_the_selection_or_else_what_is_pointed_at(board):
    board.append(make_arrow("link", board[0], board[1]))
    assert labels(edit(board, Focus(set(), "database"), remove=["this"])) == ["API"]
    assert labels(edit(board, Focus({"api"}, "database"), remove=["this"])) == ["Database"]
    done = edit(board, Focus(set(), "link"), remove=["this"])
    assert labels(done) == ["API", "Database"] and len(done.elements) == 2
    assert not edit(board, Focus(set(), "database"), remove=["selected"]).changed


def test_says_when_a_color_does_not_exist(board):
    assert '"pink" is not available' in edit(board, style=[{"target": "API", "color": "pink"}]).summary
    assert "No matching" in edit(board, style=[{"target": "Cache", "color": "pink"}]).summary


def test_rename_keeps_a_height_set_by_hand(board):
    height = lambda done: boxes_of(done.elements)[0]["height"]
    board[0]["height"] = 300
    assert height(edit(board, rename=[{"target": "API", "label": "Gateway"}])) == 300
    two = edit([make_box("a", "One\nTwo\nThree")], rename=[{"target": "One", "label": "One"}])
    assert height(two) == make_box("b", "One")["height"]  # one that only fitted its text still shrinks
