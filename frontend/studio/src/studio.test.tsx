import { renderToStaticMarkup } from "react-dom/server";
import { describe as group, expect, test } from "vitest";
import catalog from "../../../catalog/ui.json";
import { describe } from "./agent";
import type { Doc } from "./api";
import { KIT } from "./canvas/catalog";
import { dropTarget, nodeAt } from "./canvas/drop";
import { freehand } from "./canvas/PosterBoard";
import { Store } from "./store";

const doc = (rev = 1): Doc => ({
  id: "d", type: "ui", catalog_id: "talkboard.local/catalogs/ui/v1", theme: "light", rev,
  nodes: {
    root: { id: "root", component: "Column", props: {}, children: ["a", "card"] },
    a: { id: "a", component: "Text", props: { text: "A" }, children: [] },
    card: { id: "card", component: "Card", props: {}, children: ["b"] },
    b: { id: "b", component: "Text", props: {}, children: [] },
  },
});
const boxes = new Map([
  ["root", { left: 0, top: 0, right: 100, bottom: 200 }],
  ["a", { left: 10, top: 10, right: 90, bottom: 30 }],
  ["card", { left: 10, top: 40, right: 90, bottom: 120 }],
  ["b", { left: 20, top: 50, right: 80, bottom: 70 }],
]);

// The exporter leaves out props that have their default, so both sides must agree on the defaults.
test.each(Object.entries(catalog.components))("%s has the defaults of the catalog", (name, spec) => {
  const Kit = KIT[name];
  const all = Object.fromEntries(Object.entries(spec.props).filter(([, p]) => !("root" in p)).map(([k, p]) => [k, (p as { default: unknown }).default]));
  if (name === "Icon") delete all.color; // the default is the color of the text around it
  expect(renderToStaticMarkup(<Kit {...all} />)).toBe(renderToStaticMarkup(<Kit />));
});

group("dropping", () => {
  const drop = (x: number, y: number, dragged?: string) => {
    const t = dropTarget(doc(), catalog as any, boxes, x, y, dragged);
    return t && [t.parent, t.index];
  };
  test("before, between, into, after, outside", () => {
    expect(drop(50, 12)).toEqual(["root", 0]);
    expect(drop(50, 34)).toEqual(["root", 1]);
    expect(drop(50, 100)).toEqual(["card", 1]);
    expect(drop(50, 150)).toEqual(["root", 2]);
    expect(drop(300, 50)).toBeUndefined();
  });
  test("never into itself", () => expect(drop(50, 100, "card")).toEqual(["root", 1]));
  test("finds the innermost node", () => expect([nodeAt(doc(), boxes, 30, 60), nodeAt(doc(), boxes, 15, 100), nodeAt(doc(), boxes, 50, 180)]).toEqual(["b", "card", "root"]));
});

test("a revision counts once, and only if it is the next one", () => {
  const store = new Store(catalog as any, "d", { doc: doc(), view: {}, title: "", canUndo: false, canRedo: false });
  let asked = 0;
  store.reload = () => (asked++, Promise.resolve());
  const edit = (rev: number, text: string) => store.accept({ rev, view: {}, patch: [{ op: "replace", path: "/rev", value: rev }, { op: "add", path: "/nodes/a/props/text", value: text }] });
  edit(2, "B");
  edit(2, "again");
  expect([store.state.doc.rev, store.state.doc.nodes.a.props.text, asked]).toEqual([2, "B", 0]);
  edit(4, "gap");
  expect([store.state.doc.rev, asked]).toEqual([2, 1]);
});

test("a line drawn by hand keeps its place", () => {
  const made = freehand([[3.2, 12.1], [5, 14], [8.4, 16.9]], 1000, 1414, 24);
  expect(made).toMatchObject({ x: 3, y: 12, w: 6, h: 5 });
  const [w, h] = [(6 * 1000) / 24, (5 * 1414) / 24];
  const side = Math.min(w, h);
  const [mx, my] = made.path.match(/^M(\S+) ([^LQ]+)/)!.slice(1).map(Number);
  expect((3 * 1000) / 24 + (w - side) / 2 + (mx * side) / 100).toBeCloseTo((3.2 * 1000) / 24, 0);
  expect((12 * 1414) / 24 + (h - side) / 2 + (my * side) / 100).toBeCloseTo((12.1 * 1414) / 24, 0);
});

test("steps are described in words", () => {
  expect(describe([{ op: "AddNode", node: { component: "Button" } }, { op: "SetProp" }])).toBe("Added Button · Changed 1 setting");
  expect(describe("nonsense")).toBe("Changed the design");
});
