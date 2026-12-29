import jsonpatch
import pytest
from hypothesis import given, settings, strategies as st

from samples import add, batch, document, random_document, value
from studio.engine import history as past
from studio.engine.catalog import catalog
from studio.engine.model import Document, Node, OpError, check_tree
from studio.engine.ops import AddNode, DeleteNode, MoveNode, SetProp, SetTheme, UnsetProp, apply_batch, new_history, replay
from studio.engine.patch import json_patch


def content(doc):
    return doc.model_dump(exclude={"rev"})


def random_op(rng, type, doc, serial):
    known, ids = catalog(type), list(doc.nodes)
    names = [n for n, c in known.components.items() if not c.get("rootOnly")]
    node = doc.nodes[rng.choice(ids)]
    specs = known.component(node.component)["props"]
    key = rng.choice(list(specs))
    return rng.choice([
        lambda: add(f"x{serial}", rng.choice(names), rng.choice(ids)),
        lambda: AddNode(node=Node(id=f"x{serial}", component=rng.choice(names)), parent_id="root", index=rng.randint(0, 6)),
        lambda: DeleteNode(node_id=node.id),
        lambda: MoveNode(node_id=node.id, new_parent_id=rng.choice(ids), index=rng.choice([None, 0, 1, 5])),
        lambda: SetProp(node_id=node.id, key=key, value=value(type, specs[key], rng)),
        lambda: SetProp(node_id=node.id, key=key, value=rng.choice([None, 7, "#ff0000", {}, True])),
        lambda: UnsetProp(node_id=node.id, key=key),
        lambda: SetTheme(theme=rng.choice([*known.themes, "nope"])),
    ])()  # fmt: skip


@settings(max_examples=80, deadline=None)
@given(rng=st.randoms(use_true_random=False), type=st.sampled_from(["ui", "poster"]))
def test_random_edits(rng, type):
    """No batch breaks the document. A refused batch changes nothing, an accepted one can be taken back, the patch
    says exactly what changed, and the log rebuilds the document."""
    history = new_history(random_document(rng.randint(0, 40), type, 12))
    serial = 0
    for _ in range(14):
        before = history.doc.model_copy(deep=True)
        roll = rng.random()
        try:
            if roll < 0.12:
                past.undo(history)
            elif roll < 0.2:
                past.redo(history)
            else:
                ops = []
                for _ in range(rng.randint(1, 3)):
                    serial += 1
                    ops.append(random_op(rng, type, history.doc, serial))
                entry = apply_batch(history, batch(ops, rng.choice(["user", "agent"]), rng.randint(max(0, before.rev - 2), before.rev)))
                back = new_history(history.doc.model_copy(deep=True))
                apply_batch(back, batch(entry.inverse, base_rev=history.doc.rev), kind="undo")
                assert content(back.doc) == content(before)
        except OpError:
            assert history.doc == before
            continue
        check_tree(history.doc)
        catalog(type).check(history.doc)
        assert history.doc.rev == before.rev + 1
        assert jsonpatch.apply_patch(before.model_dump(), json_patch(before, history.doc)) == history.doc.model_dump()
    assert replay(history.start, history.log) == history.doc


def refused(history, *args, **kw):
    before = history.doc.model_copy(deep=True)
    with pytest.raises(OpError) as err:
        apply_batch(history, batch(*args, **kw))
    assert history.doc == before
    return err.value.code


@pytest.fixture
def history():
    return new_history(document("ui", [add("card", "Card"), add("a", "Text", "card", text="A"), add("b", "Button")]))


def test_batches_are_atomic_and_idempotent(history):
    rev = history.doc.rev
    with pytest.raises(OpError) as err:
        apply_batch(history, batch([SetProp(node_id="a", key="text", value="new"), DeleteNode(node_id="gone")], base_rev=rev))
    assert err.value.as_dict() == {"code": "NODE_NOT_FOUND", "op_index": 1, "message": 'There is no node "gone"'}
    assert history.doc.nodes["a"].props["text"] == "A"
    same = batch([SetProp(node_id="a", key="text", value="new")], base_rev=rev)
    assert apply_batch(history, same) is apply_batch(history, same)
    assert history.doc.rev == rev + 1


def test_conflicts(history):
    rev = history.doc.rev
    user = lambda *ops: apply_batch(history, batch(list(ops), base_rev=rev))
    user(SetProp(node_id="a", key="text", value="mine"))
    apply_batch(history, batch([SetProp(node_id="a", key="color", value="muted")], "agent", rev))  # another prop: fine
    apply_batch(history, batch([SetProp(node_id="b", key="label", value="Go")], "agent", rev))  # another node: fine
    assert refused(history, [SetProp(node_id="a", key="text", value="its")], "agent", rev) == "USER_CHANGED"
    assert refused(history, [DeleteNode(node_id="a")], "agent", rev) == "USER_CHANGED"
    assert refused(history, [DeleteNode(node_id="card")], "agent", rev) == "USER_CHANGED"  # the whole subtree counts
    assert refused(history, [MoveNode(node_id="a", new_parent_id="root")], "agent", rev) == "USER_CHANGED"
    user(SetProp(node_id="b", key="label", value="Stop"))  # the user may change what the agent changed
    user(DeleteNode(node_id="b"))
    assert refused(history, [SetProp(node_id="b", key="label", value="x")], "agent", rev) == "NODE_NOT_FOUND"
    assert refused(history, [MoveNode(node_id="card", new_parent_id="card")], base_rev=rev) == "CYCLE"


@pytest.mark.parametrize("op, code", [
    (DeleteNode(node_id="root"), "ROOT_IS_FIXED"),
    (MoveNode(node_id="root", new_parent_id="card"), "ROOT_IS_FIXED"),
    (add("a", "Text"), "DUPLICATE_ID"),
    (add("n", "Text", "a"), "NOT_A_CONTAINER"),
    (add("n", "Marquee"), "UNKNOWN_COMPONENT"),
    (SetProp(node_id="a", key="color", value="#ff0000"), "INVALID_VALUE"),
    (SetProp(node_id="card", key="padding", value="13px"), "INVALID_VALUE"),
    (SetProp(node_id="a", key="onClick", value="alert(1)"), "UNKNOWN_PROP"),
    (SetTheme(theme="ocean floor"), "UNKNOWN_THEME"),
])  # fmt: skip
def test_refused(history, op, code):
    assert refused(history, [op], base_rev=1) == code


@pytest.mark.parametrize("src", ["javascript:alert(1)", "http://a.b/c.png", 'https://a.b/"onerror=', "data:image/png;base64,AA"])
def test_only_https_pictures(src):
    history = new_history(document("ui", [add("i", "Image")]))
    assert refused(history, [SetProp(node_id="i", key="src", value=src)], base_rev=1) == "INVALID_VALUE"


def test_one_undo_takes_back_a_run_and_keeps_the_users_edit(history):
    before = content(history.doc)
    for n in range(3):
        apply_batch(history, batch([add(f"r{n}", "Text")], "agent", history.doc.rev, run_id="run"))
        if n == 1:
            apply_batch(history, batch([SetProp(node_id="b", key="label", value="Mine")], base_rev=history.doc.rev))
    past.undo(history)
    before["nodes"]["b"]["props"]["label"] = "Mine"
    assert content(history.doc) == before
    past.redo(history)
    assert {"r0", "r1", "r2"} <= history.doc.nodes.keys()


def test_undo_does_not_overwrite_later_edits(history):
    apply_batch(history, batch([SetProp(node_id="a", key="text", value="run")], "agent", history.doc.rev, run_id="run"))
    apply_batch(history, batch([SetProp(node_id="a", key="text", value="mine")], base_rev=history.doc.rev))
    apply_batch(history, batch([SetProp(node_id="b", key="size", value="lg")], "agent", history.doc.rev, run_id="run"))
    with pytest.raises(OpError) as err:
        past.undo(history)
    assert err.value.code == "UNDO_CONFLICT" and history.doc.nodes["a"].props["text"] == "mine"


def test_a_new_edit_clears_redo(history):
    apply_batch(history, batch([DeleteNode(node_id="card")], base_rev=1))
    past.undo(history)
    assert history.doc.nodes["card"].children == ["a"] and history.redo
    apply_batch(history, batch([DeleteNode(node_id="b")], base_rev=1))
    assert not history.redo


def test_history_survives_json(history):
    assert Document.model_validate_json(history.doc.model_dump_json()) == history.doc
